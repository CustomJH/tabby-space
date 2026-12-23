import { randomBytes } from 'crypto'
import {
    BufferReadResult,
    ExecCommandResult,
    ExecMode,
    ExecTimeoutAction,
    MAX_MCP_SAFE_WAIT_MS,
    RunningCommandInfo,
    SpaceError,
} from '../types'

// Strips ANSI CSI, OSC (BEL or ST terminated), DCS, and single-byte escape sequences.
const ANSI_OSC_RE = /\u001B\][^\u0007\u001B\u009C]*(?:\u0007|\u001B\\|\u009C)/g
const ANSI_CSI_RE = /[\u001B\u009B][[()#;?]*(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]/g

export function stripAnsi (input: string): string {
    return input
        .replace(/\r\n/g, '\n')
        .replace(ANSI_OSC_RE, '')
        .replace(ANSI_CSI_RE, '')
        .replace(/\r/g, '')
}

export interface TerminalIoChannel {
    tabId: string
    paneIndex?: number
    sendInput (data: string): void
    subscribeOutput (onData: (chunk: string) => void, onComplete?: () => void): () => void
}

export interface ExecCommandOptions {
    command: string
    timeoutMs?: number
    idleMs?: number
    maxChars?: number
    rawOutput?: boolean
    mode?: ExecMode
    onTimeout?: ExecTimeoutAction
    background?: boolean
    signal?: AbortSignal
}

export interface WaitForOutputOptions {
    pattern?: string
    timeoutMs?: number
    idleMs?: number
    maxChars?: number
    rawOutput?: boolean
    signal?: AbortSignal
}

export function clampExecTimeoutMs (timeoutMs?: number): number {
    return clamp(timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS, 500, MAX_MCP_SAFE_WAIT_MS)
}

export function clampWaitTimeoutMs (timeoutMs?: number): number {
    return clamp(timeoutMs ?? 10_000, 200, MAX_MCP_SAFE_WAIT_MS)
}

interface ActiveExecEntry {
    key: string
    tabId: string
    paneIndex: number
    command: string
    mode: ExecMode
    startedAt: number
}

const DEFAULT_EXEC_TIMEOUT_MS = 30_000
const DEFAULT_RAW_IDLE_MS = 1_200
const DEFAULT_MAX_CHARS = 32_000
const MIN_BUFFER_CAP = 256 * 1024

export class CommandRunner {
    private activeExecByKey = new Map<string, ActiveExecEntry>()
    private abortCallbacksByKey = new Map<string, Set<(reason: string) => void>>()

    isRunning (tabId: string, paneIndex?: number): boolean {
        if (paneIndex !== undefined) {
            return this.activeExecByKey.has(makeExecKey(tabId, paneIndex))
        }
        const prefix = `${tabId}:`
        for (const key of this.activeExecByKey.keys()) {
            if (key.startsWith(prefix)) {
                return true
            }
        }
        return false
    }

    getActiveCommand (tabId: string, paneIndex?: number): RunningCommandInfo | null {
        const now = Date.now()
        if (paneIndex !== undefined) {
            const entry = this.activeExecByKey.get(makeExecKey(tabId, paneIndex))
            return entry ? toRunningCommandInfo(entry, now) : null
        }
        const prefix = `${tabId}:`
        for (const entry of this.activeExecByKey.values()) {
            if (entry.key.startsWith(prefix)) {
                return toRunningCommandInfo(entry, now)
            }
        }
        return null
    }

    listActiveCommands (tabIdFilter?: ReadonlySet<string>): RunningCommandInfo[] {
        const now = Date.now()
        const list: RunningCommandInfo[] = []
        for (const entry of this.activeExecByKey.values()) {
            if (tabIdFilter && !tabIdFilter.has(entry.tabId)) {
                continue
            }
            list.push(toRunningCommandInfo(entry, now))
        }
        return list
    }

    cancelTab (tabId: string, reason = 'Terminal tab closed'): void {
        const prefix = `${tabId}:`
        for (const key of Array.from(this.abortCallbacksByKey.keys())) {
            if (key.startsWith(prefix)) {
                this.cancelKey(key, reason)
            }
        }
    }

    cancelPane (tabId: string, paneIndex: number, reason = 'Terminal session reconnected'): void {
        this.cancelKey(makeExecKey(tabId, normalizePaneIndex(paneIndex)), reason)
    }

    abortCommand (
        tabId: string,
        sendSigint: () => boolean,
        paneIndex = 0,
    ): { aborted: boolean, wasRunning: boolean, signalSent: boolean } {
        const key = makeExecKey(tabId, paneIndex)
        const wasRunning = this.activeExecByKey.has(key)
        const signalSent = sendSigint()
        this.cancelKey(key, 'Aborted by command_abort')
        return {
            aborted: signalSent || wasRunning,
            wasRunning,
            signalSent,
        }
    }

    private cancelKey (key: string, reason: string): void {
        const callbacks = this.abortCallbacksByKey.get(key)
        if (!callbacks) {
            return
        }
        this.abortCallbacksByKey.delete(key)
        for (const cb of callbacks) {
            cb(reason)
        }
    }

    private registerAbort (key: string, cb: (reason: string) => void): () => void {
        let set = this.abortCallbacksByKey.get(key)
        if (!set) {
            set = new Set()
            this.abortCallbacksByKey.set(key, set)
        }
        set.add(cb)
        return () => {
            const current = this.abortCallbacksByKey.get(key)
            current?.delete(cb)
            if (current && current.size === 0) {
                this.abortCallbacksByKey.delete(key)
            }
        }
    }

    async execCommand (channel: TerminalIoChannel, options: ExecCommandOptions): Promise<ExecCommandResult> {
        const command = options.command.replace(/\r?\n$/, '')
        if (!command.trim()) {
            throw new SpaceError('INVALID_PARAMS', 'Command must not be empty')
        }
        const paneIndex = normalizePaneIndex(channel.paneIndex)
        const key = makeExecKey(channel.tabId, paneIndex)
        if (this.activeExecByKey.has(key)) {
            throw new SpaceError(
                'EXEC_BUSY',
                `Tab '${channel.tabId}' pane ${paneIndex} already has an active exec_command running. Wait or call command_abort.`,
                { tabId: channel.tabId, paneIndex },
            )
        }

        if (options.signal?.aborted) {
            throw new SpaceError('INTERNAL_ERROR', 'MCP client disconnected')
        }
        const mode: ExecMode = options.mode ?? 'sentinel'
        const onTimeout: ExecTimeoutAction = options.onTimeout ?? 'keep'
        const background = Boolean(options.background)
        const clampedTimeout = clampExecTimeoutMs(options.timeoutMs)
        const timeoutMs = background ? Math.min(clampedTimeout, 10_000) : clampedTimeout
        const maxChars = clamp(options.maxChars ?? DEFAULT_MAX_CHARS, 512, 200_000)
        const rawOutput = Boolean(options.rawOutput)
        const startedAt = Date.now()

        if (background && mode === 'raw') {
            channel.sendInput(`${command}\r`)
            return {
                output: '',
                exitCode: null,
                timedOut: false,
                truncated: false,
                durationMs: Date.now() - startedAt,
                mode: 'raw',
                background: true,
                pid: null,
                stillRunning: true,
            }
        }

        this.activeExecByKey.set(key, {
            key,
            tabId: channel.tabId,
            paneIndex,
            command,
            mode,
            startedAt,
        })

        try {
            if (mode === 'raw') {
                return await this.runRawMode(
                    channel,
                    key,
                    command,
                    timeoutMs,
                    options.idleMs ?? DEFAULT_RAW_IDLE_MS,
                    maxChars,
                    rawOutput,
                    onTimeout,
                    startedAt,
                    options.signal,
                )
            }
            return await this.runSentinelMode(
                channel,
                key,
                command,
                mode,
                timeoutMs,
                maxChars,
                rawOutput,
                onTimeout,
                startedAt,
                background,
                options.signal,
            )
        } finally {
            this.activeExecByKey.delete(key)
        }
    }

    async waitForOutput (channel: TerminalIoChannel, options: WaitForOutputOptions): Promise<{
        output: string
        matched: boolean
        timedOut: boolean
        truncated: boolean
        durationMs: number
    }> {
        if (options.signal?.aborted) {
            throw new SpaceError('INTERNAL_ERROR', 'MCP client disconnected')
        }
        const key = makeExecKey(channel.tabId, normalizePaneIndex(channel.paneIndex))
        const timeoutMs = clampWaitTimeoutMs(options.timeoutMs)
        const idleMs = clamp(options.idleMs ?? 800, 100, 30_000)
        const maxChars = clamp(options.maxChars ?? DEFAULT_MAX_CHARS, 512, 200_000)
        const rawOutput = Boolean(options.rawOutput)
        const matcher = compilePattern(options.pattern)

        const startedAt = Date.now()
        const cap = Math.max(maxChars * 4, MIN_BUFFER_CAP)
        let collected = ''
        let plainCollected = ''

        return new Promise((resolve) => {
            let settled = false
            let idleTimer: ReturnType<typeof setTimeout> | null = null

            const onSignalAbort = (): void => finish(false, false)
            const finish = (matched: boolean, timedOut: boolean): void => {
                if (settled) {
                    return
                }
                settled = true
                clearTimeout(hardTimer)
                if (idleTimer) {
                    clearTimeout(idleTimer)
                }
                options.signal?.removeEventListener('abort', onSignalAbort)
                unregisterAbort()
                unsubscribe()
                const { text, truncated } = truncateTail(rawOutput ? collected : plainCollected, maxChars)
                resolve({ output: text, matched, timedOut, truncated, durationMs: Date.now() - startedAt })
            }

            const resetIdle = (): void => {
                if (idleTimer) {
                    clearTimeout(idleTimer)
                }
                if (!matcher) {
                    idleTimer = setTimeout(() => finish(false, false), idleMs)
                }
            }

            const hardTimer = setTimeout(() => finish(false, true), timeoutMs)
            const unregisterAbort = this.registerAbort(key, () => finish(false, false))
            options.signal?.addEventListener('abort', onSignalAbort, { once: true })
            const unsubscribe = channel.subscribeOutput((chunk) => {
                collected = appendBounded(collected, chunk, cap)
                plainCollected = appendBounded(plainCollected, stripAnsi(chunk), cap)
                if (matcher && matcher.test(plainCollected)) {
                    finish(true, false)
                } else if (!matcher) {
                    resetIdle()
                }
            }, () => finish(false, false))

            resetIdle()
        })
    }

    private runSentinelMode (
        channel: TerminalIoChannel,
        key: string,
        command: string,
        mode: Exclude<ExecMode, 'raw'>,
        timeoutMs: number,
        maxChars: number,
        rawOutput: boolean,
        onTimeout: ExecTimeoutAction,
        startedAt: number,
        background = false,
        signal?: AbortSignal,
    ): Promise<ExecCommandResult> {
        const token = randomBytes(4).toString('hex')
        const beginTag = `__TS_B_${token}__`
        const endPrefix = `__TS_E_${token}:`
        const wrapped = wrapSentinelCommand(mode, command, beginTag, endPrefix, background)
        const endRegex = new RegExp(`__TS_E_${token}:(-?\\d+)(?::(\\d+))?__`)
        const cap = Math.max(maxChars * 4, MIN_BUFFER_CAP)

        let rawBuffer = ''
        let plainBuffer = ''

        return new Promise<ExecCommandResult>((resolve) => {
            let settled = false
            const onSignalAbort = (): void => finishPartial(false)
            const finish = (
                output: string,
                exitCode: number | null,
                timedOut: boolean,
                abortedOnTimeout: boolean,
                pid: number | null = null,
            ): void => {
                if (settled) {
                    return
                }
                settled = true
                clearTimeout(timer)
                signal?.removeEventListener('abort', onSignalAbort)
                unregisterAbort()
                unsubscribe()
                const { text, truncated } = truncateTail(output, maxChars)
                const detached = timedOut && !abortedOnTimeout
                resolve({
                    output: text,
                    exitCode,
                    timedOut,
                    abortedOnTimeout,
                    truncated,
                    durationMs: Date.now() - startedAt,
                    mode,
                    ...(background ? { background: true, pid, stillRunning: true } : {}),
                    ...(detached ? {
                        stillRunning: true,
                        hint: 'Command is still running in this tab (detached before the 60s MCP client timeout). Use background=true for long jobs, poll output with wait_for_output or read_buffer, or stop with command_abort.',
                    } : {}),
                })
            }
            const finishPartial = (timedOut: boolean): void => {
                let aborted = false
                if (timedOut && onTimeout === 'abort') {
                    try {
                        channel.sendInput('\x03')
                        aborted = true
                    } catch {
                        aborted = false
                    }
                }
                const source = rawOutput ? rawBuffer : plainBuffer
                finish(extractPartialSentinelOutput(source, beginTag, rawOutput), null, timedOut, aborted)
            }

            const timer = setTimeout(() => finishPartial(true), timeoutMs)
            const unregisterAbort = this.registerAbort(key, () => finishPartial(false))
            signal?.addEventListener('abort', onSignalAbort, { once: true })
            const unsubscribe = channel.subscribeOutput((chunk) => {
                if (rawOutput) {
                    rawBuffer = appendBounded(rawBuffer, chunk, cap)
                }
                plainBuffer = appendBounded(plainBuffer, stripAnsi(chunk), cap)
                const matched = matchSentinelOutput(plainBuffer, rawBuffer, beginTag, endRegex, rawOutput)
                if (matched) {
                    finish(matched.body, matched.exitCode, false, false, matched.pid)
                }
            }, () => finishPartial(false))

            channel.sendInput(wrapped)
        })
    }

    private runRawMode (
        channel: TerminalIoChannel,
        key: string,
        command: string,
        timeoutMs: number,
        idleMs: number,
        maxChars: number,
        rawOutput: boolean,
        onTimeout: ExecTimeoutAction,
        startedAt: number,
        signal?: AbortSignal,
    ): Promise<ExecCommandResult> {
        const cap = Math.max(maxChars * 4, MIN_BUFFER_CAP)
        let buffer = ''
        const safeIdle = clamp(idleMs, 150, 30_000)

        return new Promise<ExecCommandResult>((resolve) => {
            let settled = false
            let idleTimer: ReturnType<typeof setTimeout> | null = null

            const onSignalAbort = (): void => finish(false)
            const finish = (timedOut: boolean): void => {
                if (settled) {
                    return
                }
                settled = true
                clearTimeout(hardTimer)
                if (idleTimer) {
                    clearTimeout(idleTimer)
                }
                signal?.removeEventListener('abort', onSignalAbort)
                unregisterAbort()
                unsubscribe()
                let aborted = false
                if (timedOut && onTimeout === 'abort') {
                    try {
                        channel.sendInput('\x03')
                        aborted = true
                    } catch {
                        aborted = false
                    }
                }
                const formatted = rawOutput ? buffer : stripAnsi(buffer)
                const { text, truncated } = truncateTail(formatted, maxChars)
                const detached = timedOut && !aborted
                resolve({
                    output: text,
                    exitCode: null,
                    timedOut,
                    abortedOnTimeout: aborted,
                    truncated,
                    durationMs: Date.now() - startedAt,
                    mode: 'raw',
                    ...(detached ? {
                        stillRunning: true,
                        hint: 'Command is still running in this tab (detached before the 60s MCP client timeout). Use background=true for long jobs, poll output with wait_for_output or read_buffer, or stop with command_abort.',
                    } : {}),
                })
            }

            const hardTimer = setTimeout(() => finish(true), timeoutMs)
            const unregisterAbort = this.registerAbort(key, () => finish(false))
            signal?.addEventListener('abort', onSignalAbort, { once: true })
            const unsubscribe = channel.subscribeOutput((chunk) => {
                buffer = appendBounded(buffer, chunk, cap)
                if (idleTimer) {
                    clearTimeout(idleTimer)
                }
                idleTimer = setTimeout(() => finish(false), safeIdle)
            }, () => finish(false))

            channel.sendInput(`${command}\r`)
            idleTimer = setTimeout(() => finish(false), Math.max(safeIdle, 1_500))
        })
    }
}

export function wrapSentinelCommand (
    mode: Exclude<ExecMode, 'raw'>,
    command: string,
    beginTag: string,
    endPrefix: string,
    background = false,
): string {
    if (mode === 'powershell') {
        if (background) {
            const b64 = Buffer.from(command, 'utf8').toString('base64')
            return `$global:LASTEXITCODE = $null; Write-Output ''; Write-Output '${beginTag}'; $__ts_job = Start-Job -ScriptBlock ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')))); $__ts_ec = if ($?) { 0 } else { 1 }; Write-Output ''; Write-Output ('${endPrefix}' + $__ts_ec + ':' + $__ts_job.Id + '__')\r`
        }
        const body = /[#\r\n]/.test(command)
            ? `Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(command, 'utf8').toString('base64')}')))`
            : command
        // Reset LASTEXITCODE before execution so stale native exit codes do not bleed into cmdlets.
        // String concatenation avoids echoing the completed end sentinel regex on the command line.
        return `$global:LASTEXITCODE = $null; Write-Output ''; Write-Output '${beginTag}'; ${body}; $__ts_ec = if ($null -ne $LASTEXITCODE) { [int]$LASTEXITCODE } elseif ($?) { 0 } else { 1 }; Write-Output ''; Write-Output ('${endPrefix}' + $__ts_ec + '__')\r`
    }
    if (mode === 'cmd') {
        if (background) {
            return `echo.&echo ${beginTag}&start "" /b cmd /c (${command})&call echo ${endPrefix}^%ERRORLEVEL^%__\r`
        }
        // No space before `&` avoids trailing spaces on beginTag; `^%ERRORLEVEL^%` defers expansion in interactive cmd.exe.
        return `echo.&echo ${beginTag}&(${command})&call echo ${endPrefix}^%ERRORLEVEL^%__\r`
    }
    if (background) {
        return ` printf '\\n%s\\n' '${beginTag}'; {\n${command}\n} </dev/null & __ts_bg=$!; printf '\\n%s0:%s__\\n' '${endPrefix}' "$__ts_bg"\r`
    }
    // Leading space avoids polluting bash/zsh history when HISTCONTROL=ignorespace is set.
    // Wrapping inside { \n<command>\n } handles trailing `# comments` and `&` safely in POSIX shells.
    return ` printf '\\n%s\\n' '${beginTag}'; {\n${command}\n}; __ts_ec=$?; printf '\\n%s%d__\\n' '${endPrefix}' "$__ts_ec"\r`
}

export function paginateLines (
    allLines: string[],
    options?: { tail?: number, offset?: number, limit?: number, alternateScreen?: boolean, cursorY?: number },
): BufferReadResult {
    const totalLines = allLines.length
    const limit = clamp(options?.limit ?? options?.tail ?? 120, 1, 2_000)
    let startLine: number
    let endLine: number

    if (options?.offset !== undefined) {
        startLine = clamp(options.offset, 0, totalLines)
        endLine = Math.min(totalLines, startLine + limit)
    } else {
        endLine = totalLines
        startLine = Math.max(0, totalLines - limit)
    }

    return {
        lines: allLines.slice(startLine, endLine),
        totalLines,
        startLine,
        endLine,
        hasMore: endLine < totalLines,
        alternateScreen: Boolean(options?.alternateScreen),
        cursorY: options?.cursorY ?? 0,
    }
}

function makeExecKey (tabId: string, paneIndex: number): string {
    return `${tabId}:${paneIndex}`
}

function normalizePaneIndex (paneIndex?: number): number {
    if (typeof paneIndex !== 'number' || !Number.isInteger(paneIndex) || paneIndex < 0) {
        return 0
    }
    return paneIndex
}

function toRunningCommandInfo (entry: ActiveExecEntry, now: number): RunningCommandInfo {
    return {
        key: entry.key,
        tabId: entry.tabId,
        paneIndex: entry.paneIndex,
        command: entry.command,
        mode: entry.mode,
        startedAt: entry.startedAt,
        elapsedMs: Math.max(0, now - entry.startedAt),
    }
}

function findStandaloneMarkerMatch (plain: string, marker: string): { start: number, end: number } | null {
    // Matches the marker printed on its own line (ignoring echoed shell command lines and trailing horizontal spaces).
    const re = new RegExp(`(?:^|\\n)${marker}[ \\t]*(?=\\n|$)`)
    const m = re.exec(plain)
    if (!m) {
        return null
    }
    const lead = m[0].startsWith('\n') ? 1 : 0
    return { start: m.index + lead, end: m.index + m[0].length }
}

function extractPartialSentinelOutput (buffer: string, beginTag: string, rawOutput: boolean): string {
    const text = rawOutput ? buffer : stripAnsi(buffer)
    const hit = findStandaloneMarkerMatch(text, beginTag)
    if (!hit) {
        return text.trim()
    }
    return text.slice(hit.end).replace(/^\n/, '')
}

function extractRawSlice (rawBuffer: string, beginTag: string, endToken: string): string {
    const ansiPrefix = '(?:[\\u001B\\u009B][[()#;?]*(?:\\d{1,4}(?:;\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~]|\\u001B\\][^\\u0007\\u001B\\u009C]*(?:\\u0007|\\u001B\\\\|\\u009C))*'
    const startRe = new RegExp(`(?:^|\\r?\\n)${ansiPrefix}${beginTag}[ \\t]*(?:\\r?\\n|$)`)
    const startMatch = startRe.exec(rawBuffer)
    const end = rawBuffer.lastIndexOf(endToken)
    if (!startMatch || end === -1) {
        return rawBuffer
    }
    const start = startMatch.index + startMatch[0].length
    if (end < start) {
        return rawBuffer
    }
    return rawBuffer.slice(start, end).replace(/\r?\n$/, '')
}

function truncateTail (text: string, maxChars: number): { text: string, truncated: boolean } {
    if (text.length <= maxChars) {
        return { text, truncated: false }
    }
    return {
        text: text.slice(text.length - maxChars),
        truncated: true,
    }
}

function appendBounded (buffer: string, chunk: string, maxCap: number): string {
    const combined = buffer + chunk
    if (combined.length <= maxCap) {
        return combined
    }
    return combined.slice(combined.length - maxCap)
}

function compilePattern (pattern?: string): RegExp | null {
    if (!pattern) {
        return null
    }
    try {
        return new RegExp(pattern, 'm')
    } catch (err) {
        throw new SpaceError('INVALID_PARAMS', `Invalid wait pattern regex: ${(err as Error).message}`)
    }
}

function matchSentinelOutput (
    plainBuffer: string,
    rawBuffer: string,
    beginTag: string,
    endRegex: RegExp,
    rawOutput: boolean,
): { body: string, exitCode: number | null, pid: number | null } | null {
    const hit = findStandaloneMarkerMatch(plainBuffer, beginTag)
    if (!hit) {
        return null
    }
    const afterBegin = plainBuffer.slice(hit.end)
    const endMatch = endRegex.exec(afterBegin)
    if (!endMatch) {
        return null
    }
    const exitCode = Number.parseInt(endMatch[1], 10)
    const pid = endMatch[2] ? Number.parseInt(endMatch[2], 10) : null
    const body = rawOutput
        ? extractRawSlice(rawBuffer, beginTag, endMatch[0])
        : afterBegin.slice(0, endMatch.index).replace(/^\n/, '').replace(/\n$/, '')
    return {
        body,
        exitCode: Number.isNaN(exitCode) ? null : exitCode,
        pid: pid !== null && Number.isNaN(pid) ? null : pid,
    }
}

function clamp (value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) {
        return min
    }
    return Math.min(max, Math.max(min, Math.floor(value)))
}
