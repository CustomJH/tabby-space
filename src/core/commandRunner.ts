import { randomBytes } from 'crypto'
import { BufferReadResult, ExecCommandResult, SpaceError } from '../types'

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
    sendInput (data: string): void
    subscribeOutput (onData: (chunk: string) => void, onComplete?: () => void): () => void
}

export interface ExecCommandOptions {
    command: string
    timeoutMs?: number
    idleMs?: number
    maxChars?: number
    rawOutput?: boolean
    mode?: 'sentinel' | 'raw'
}

export interface WaitForOutputOptions {
    pattern?: string
    timeoutMs?: number
    idleMs?: number
    maxChars?: number
    rawOutput?: boolean
}

const DEFAULT_EXEC_TIMEOUT_MS = 30_000
const DEFAULT_RAW_IDLE_MS = 1_200
const DEFAULT_MAX_CHARS = 32_000
const MIN_BUFFER_CAP = 256 * 1024

export class CommandRunner {
    private activeExecByTab = new Set<string>()
    private abortCallbacksByTab = new Map<string, Set<(reason: string) => void>>()

    isRunning (tabId: string): boolean {
        return this.activeExecByTab.has(tabId)
    }

    cancelTab (tabId: string, reason = 'Terminal tab closed'): void {
        const callbacks = this.abortCallbacksByTab.get(tabId)
        if (!callbacks) {
            return
        }
        this.abortCallbacksByTab.delete(tabId)
        for (const cb of callbacks) {
            cb(reason)
        }
    }

    private registerAbort (tabId: string, cb: (reason: string) => void): () => void {
        let set = this.abortCallbacksByTab.get(tabId)
        if (!set) {
            set = new Set()
            this.abortCallbacksByTab.set(tabId, set)
        }
        set.add(cb)
        return () => {
            const current = this.abortCallbacksByTab.get(tabId)
            current?.delete(cb)
            if (current && current.size === 0) {
                this.abortCallbacksByTab.delete(tabId)
            }
        }
    }

    async execCommand (channel: TerminalIoChannel, options: ExecCommandOptions): Promise<ExecCommandResult> {
        const command = options.command.replace(/\r?\n$/, '')
        if (!command.trim()) {
            throw new SpaceError('INVALID_PARAMS', 'Command must not be empty')
        }
        if (this.activeExecByTab.has(channel.tabId)) {
            throw new SpaceError(
                'EXEC_BUSY',
                `Tab '${channel.tabId}' already has an active exec_command running. Wait or send Ctrl+C via send_input.`,
                { tabId: channel.tabId },
            )
        }

        const mode = options.mode ?? 'sentinel'
        const timeoutMs = clamp(options.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS, 500, 600_000)
        const maxChars = clamp(options.maxChars ?? DEFAULT_MAX_CHARS, 512, 200_000)
        const rawOutput = Boolean(options.rawOutput)

        this.activeExecByTab.add(channel.tabId)
        const startedAt = Date.now()

        try {
            if (mode === 'raw') {
                return await this.runRawMode(channel, command, timeoutMs, options.idleMs ?? DEFAULT_RAW_IDLE_MS, maxChars, rawOutput, startedAt)
            }
            return await this.runSentinelMode(channel, command, timeoutMs, maxChars, rawOutput, startedAt)
        } finally {
            this.activeExecByTab.delete(channel.tabId)
        }
    }

    async waitForOutput (channel: TerminalIoChannel, options: WaitForOutputOptions): Promise<{
        output: string
        matched: boolean
        timedOut: boolean
        truncated: boolean
        durationMs: number
    }> {
        const timeoutMs = clamp(options.timeoutMs ?? 10_000, 200, 300_000)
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

            const finish = (matched: boolean, timedOut: boolean): void => {
                if (settled) {
                    return
                }
                settled = true
                clearTimeout(hardTimer)
                if (idleTimer) {
                    clearTimeout(idleTimer)
                }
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
            const unregisterAbort = this.registerAbort(channel.tabId, () => finish(false, false))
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
        command: string,
        timeoutMs: number,
        maxChars: number,
        rawOutput: boolean,
        startedAt: number,
    ): Promise<ExecCommandResult> {
        const token = randomBytes(4).toString('hex')
        const beginTag = `__TS_B_${token}__`
        const endPrefix = `__TS_E_${token}:`
        // Leading space avoids polluting bash/zsh history when HISTCONTROL=ignorespace is set.
        // Wrapping inside { \n<command>\n } handles trailing `# comments` and `&` safely in POSIX shells.
        const wrapped = ` printf '\\n%s\\n' '${beginTag}'; {\n${command}\n}; __ts_ec=$?; printf '\\n%s%d__\\n' '${endPrefix}' "$__ts_ec"\r`
        const endRegex = new RegExp(`__TS_E_${token}:(\\d+)__`)
        const cap = Math.max(maxChars * 4, MIN_BUFFER_CAP)

        let rawBuffer = ''
        let plainBuffer = ''

        return new Promise<ExecCommandResult>((resolve) => {
            let settled = false
            const finish = (output: string, exitCode: number | null, timedOut: boolean): void => {
                if (settled) {
                    return
                }
                settled = true
                clearTimeout(timer)
                unregisterAbort()
                unsubscribe()
                const { text, truncated } = truncateTail(output, maxChars)
                resolve({ output: text, exitCode, timedOut, truncated, durationMs: Date.now() - startedAt, mode: 'sentinel' })
            }
            const finishPartial = (timedOut: boolean): void => {
                const source = rawOutput ? rawBuffer : plainBuffer
                finish(extractPartialSentinelOutput(source, beginTag, rawOutput), null, timedOut)
            }

            const timer = setTimeout(() => finishPartial(true), timeoutMs)
            const unregisterAbort = this.registerAbort(channel.tabId, () => finishPartial(false))
            const unsubscribe = channel.subscribeOutput((chunk) => {
                if (rawOutput) {
                    rawBuffer = appendBounded(rawBuffer, chunk, cap)
                }
                plainBuffer = appendBounded(plainBuffer, stripAnsi(chunk), cap)
                const matched = matchSentinelOutput(plainBuffer, rawBuffer, beginTag, endRegex, rawOutput)
                if (matched) {
                    finish(matched.body, matched.exitCode, false)
                }
            }, () => finishPartial(false))

            channel.sendInput(wrapped)
        })
    }

    private runRawMode (
        channel: TerminalIoChannel,
        command: string,
        timeoutMs: number,
        idleMs: number,
        maxChars: number,
        rawOutput: boolean,
        startedAt: number,
    ): Promise<ExecCommandResult> {
        const cap = Math.max(maxChars * 4, MIN_BUFFER_CAP)
        let buffer = ''
        const safeIdle = clamp(idleMs, 150, 30_000)

        return new Promise<ExecCommandResult>((resolve) => {
            let settled = false
            let idleTimer: ReturnType<typeof setTimeout> | null = null

            const finish = (timedOut: boolean): void => {
                if (settled) {
                    return
                }
                settled = true
                clearTimeout(hardTimer)
                if (idleTimer) {
                    clearTimeout(idleTimer)
                }
                unregisterAbort()
                unsubscribe()
                const formatted = rawOutput ? buffer : stripAnsi(buffer)
                const { text, truncated } = truncateTail(formatted, maxChars)
                resolve({
                    output: text,
                    exitCode: null,
                    timedOut,
                    truncated,
                    durationMs: Date.now() - startedAt,
                    mode: 'raw',
                })
            }

            const hardTimer = setTimeout(() => finish(true), timeoutMs)
            const unregisterAbort = this.registerAbort(channel.tabId, () => finish(false))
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

function findStandaloneMarker (plain: string, marker: string): number {
    // Matches the marker printed on its own line (ignoring echoed shell command lines).
    const re = new RegExp(`(?:^|\\n)${marker}(?:\\n|$)`)
    const m = re.exec(plain)
    if (!m) {
        return -1
    }
    return m.index + (m[0].startsWith('\n') ? 1 : 0)
}

function extractPartialSentinelOutput (buffer: string, beginTag: string, rawOutput: boolean): string {
    const text = rawOutput ? buffer : stripAnsi(buffer)
    const idx = findStandaloneMarker(text, beginTag)
    if (idx === -1) {
        return text.trim()
    }
    return text.slice(idx + beginTag.length).replace(/^\n/, '')
}

function extractRawSlice (rawBuffer: string, beginTag: string, endToken: string): string {
    const startRe = new RegExp(`(?:^|\\r?\\n)${beginTag}(?:\\r?\\n|$)`)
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
): { body: string, exitCode: number | null } | null {
    const beginIdx = findStandaloneMarker(plainBuffer, beginTag)
    if (beginIdx === -1) {
        return null
    }
    const afterBegin = plainBuffer.slice(beginIdx + beginTag.length)
    const endMatch = endRegex.exec(afterBegin)
    if (!endMatch) {
        return null
    }
    const exitCode = Number.parseInt(endMatch[1], 10)
    const body = rawOutput
        ? extractRawSlice(rawBuffer, beginTag, endMatch[0])
        : afterBegin.slice(0, endMatch.index).replace(/^\n/, '').replace(/\n$/, '')
    return { body, exitCode: Number.isNaN(exitCode) ? null : exitCode }
}

function clamp (value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) {
        return min
    }
    return Math.min(max, Math.max(min, Math.floor(value)))
}
