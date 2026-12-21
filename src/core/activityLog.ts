import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
    ActivityActionKind,
    ActivityCategory,
    ActivityLogEntry,
    ActivityLogStats,
    ActivitySpaceSummary,
    ActivityStatus,
    DEFAULT_ACTIVITY_RETENTION_DAYS,
    InputSignal,
    parseRetentionDays,
} from '../types'

const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_MAX_ENTRIES = 5_000
const MAX_KEYCAP_TEXT_LEN = 28
const COMPACT_AFTER_APPENDS = 200
const ANSI_OSC_RE = /\u001B\][^\u0007\u001B\u009C]*(?:\u0007|\u001B\\|\u009C)/g
const ANSI_CSI_RE = /[\u001B\u009B][[()#;?]*(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]/g

function stripAnsiLocal (input: string): string {
    return input
        .replace(/\r\n/g, '\n')
        .replace(ANSI_OSC_RE, '')
        .replace(ANSI_CSI_RE, '')
        .replace(/\r/g, '')
}

export type ActivityLogDiagnosticCode = 'ACTIVITY_LOG_IO_ERROR' | 'ACTIVITY_LOG_PARSE_ERROR'

export interface ActivityLogStoreOptions {
    filePath?: string | null
    enabled?: boolean
    retentionDays?: number
    maxEntries?: number
    now?: () => number
    onDiagnostic?: (code: ActivityLogDiagnosticCode, detail: string) => void
}

export interface ActivityBeginInput {
    id?: string
    spaceId: string
    spaceName: string
    spaceColor: string
    tabId?: string | null
    tabLabel?: string | null
    paneIndex?: number | null
    target?: string | null
    category: ActivityCategory
    actionKind: ActivityActionKind
    tool: string
    summary: string
    command?: string | null
    inputKeycaps?: string[] | null
    path?: string | null
    bytes?: number | null
    lineRange?: string | null
    pattern?: string | null
    redacted?: boolean
}

export interface ActivityCompletePatch {
    summary?: string
    bytes?: number | null
    exitCode?: number | null
    lineRange?: string | null
    pattern?: string | null
    matched?: boolean | null
    outputPreview?: string | null
    status: Exclude<ActivityStatus, 'running'>
    errorCode?: string | null
    endedAt?: number
}

export interface ActivityInstantInput extends ActivityBeginInput {
    bytes?: number | null
    exitCode?: number | null
    lineRange?: string | null
    pattern?: string | null
    matched?: boolean | null
    outputPreview?: string | null
    status: Exclude<ActivityStatus, 'running'>
    errorCode?: string | null
    durationMs?: number
}

export interface ActivityQueryFilter {
    spaceId?: string | null
    categories?: readonly ActivityCategory[]
    includeReads?: boolean
    errorsOnly?: boolean
    search?: string
    limit?: number
}

export interface ActivityLogPathEnv {
    platform?: NodeJS.Platform
    homeDir?: string
    appData?: string
    xdgConfigHome?: string
}

/** Resolves the platform-native JSONL path for persisted agent activity logs. */
export function resolveActivityLogFilePath (env?: ActivityLogPathEnv): string {
    const platform = env?.platform ?? (typeof process !== 'undefined' ? process.platform : 'linux')
    const homeDir = env?.homeDir ?? os.homedir()
    if (platform === 'darwin') {
        return path.join(homeDir, 'Library', 'Application Support', 'tabby', 'tabby-space', 'activity-log.jsonl')
    }
    if (platform === 'win32') {
        const appData = env?.appData ?? process.env.APPDATA ?? path.join(homeDir, 'AppData', 'Roaming')
        return path.join(appData, 'tabby', 'tabby-space', 'activity-log.jsonl')
    }
    const xdg = env?.xdgConfigHome ?? process.env.XDG_CONFIG_HOME ?? path.join(homeDir, '.config')
    return path.join(xdg, 'tabby', 'tabby-space', 'activity-log.jsonl')
}

/** Converts terminal input payloads or abort signals into compact display keycaps. */
export function describeInputKeycaps (params: {
    text?: string
    pressEnter?: boolean
    signal?: InputSignal
    isAbort?: boolean
    redacted?: boolean
}): string[] {
    const caps: string[] = []
    if (params.isAbort || params.signal === 'SIGINT') {
        caps.push('Ctrl', 'C')
    } else if (params.signal === 'EOF') {
        caps.push('Ctrl', 'D')
    } else if (params.signal === 'ESC') {
        caps.push('Esc')
    } else if (params.signal === 'SIGTSTP') {
        caps.push('Ctrl', 'Z')
    }

    if (params.redacted) {
        caps.push('•••')
    } else if (params.text) {
        const escaped = params.text
            .replace(/\r/g, '\\r')
            .replace(/\n/g, '\\n')
            .replace(/\t/g, '\\t')
            .replace(/[\x00-\x1f\x7f]/g, ch => `\\x${ch.charCodeAt(0).toString(16).padStart(2, '0')}`)
        const clipped = escaped.length > MAX_KEYCAP_TEXT_LEN
            ? `${escaped.slice(0, MAX_KEYCAP_TEXT_LEN - 1)}…`
            : escaped
        caps.push(`"${clipped}"`)
    }

    if (params.pressEnter) {
        caps.push('↵ Enter')
    }
    return caps
}

const SECRET_KV_RE = /\b(password|passwd|passphrase|secret|token|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key)\s*([:=])\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi
const CLI_SECRET_FLAG_RE = /(--(?:password|passwd|passphrase|token|api-key|apikey|secret|auth-token|access-token|client-secret)\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/gi
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi
const URI_CRED_RE = /\b([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+):([^@\s/]+)@/gi
const PRIVATE_KEY_BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g
const KNOWN_TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g

/** Redacts common secrets, URI userinfo credentials, CLI flags, known tokens, and private keys before persistence. */
export function maskSensitiveText (input: string): string {
    return input
        .replace(PRIVATE_KEY_BLOCK_RE, '[REDACTED PRIVATE KEY]')
        .replace(URI_CRED_RE, '$1:[REDACTED]@')
        .replace(BEARER_RE, '$1[REDACTED]')
        .replace(CLI_SECRET_FLAG_RE, '$1[REDACTED]')
        .replace(SECRET_KV_RE, '$1$2[REDACTED]')
        .replace(KNOWN_TOKEN_RE, '[REDACTED]')
}

/** Strips ANSI sequences, masks common secret patterns, and trims output snippets so logs stay bounded and readable. */
export function sanitizeActivityPreview (raw: string | null | undefined, maxChars = 1200): string | null {
    if (!raw) {
        return null
    }
    const cleaned = maskSensitiveText(stripAnsiLocal(raw))
        .replace(/[ \t]+$/gm, '')
        .trim()
    if (!cleaned) {
        return null
    }
    if (cleaned.length <= maxChars) {
        return cleaned
    }
    return `${cleaned.slice(0, maxChars)}…`
}

/**
 * Tracks agent actions per space in memory and optionally persists them as JSONL
 * with automatic retention pruning (default 7 days).
 */
export class ActivityLogStore {
    private readonly filePath: string | null
    private readonly maxEntries: number
    private readonly now: () => number
    private readonly onDiagnostic?: (code: ActivityLogDiagnosticCode, detail: string) => void

    private enabled: boolean
    private retentionDays: number
    private entries: ActivityLogEntry[] = []
    private entryById = new Map<string, ActivityLogEntry>()
    private liveActiveBySpace = new Map<string, ActivityLogEntry>()
    private liveEntriesById = new Map<string, ActivityLogEntry>()
    private listeners = new Set<() => void>()
    private uncompactedAppends = 0
    private seq = 0

    constructor (options: ActivityLogStoreOptions = {}) {
        this.filePath = options.filePath === undefined ? null : options.filePath
        this.enabled = options.enabled ?? true
        this.retentionDays = parseRetentionDays(options.retentionDays) ?? DEFAULT_ACTIVITY_RETENTION_DAYS
        this.maxEntries = typeof options.maxEntries === 'number' && options.maxEntries > 0
            ? Math.floor(options.maxEntries)
            : DEFAULT_MAX_ENTRIES
        this.now = options.now ?? (() => Date.now())
        this.onDiagnostic = options.onDiagnostic

        if (this.filePath) {
            this.loadFromDisk()
        }
    }

    subscribe (listener: () => void): () => void {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    isEnabled (): boolean {
        return this.enabled
    }

    getRetentionDays (): number {
        return this.retentionDays
    }

    setPolicy (patch: { enabled?: boolean, retentionDays?: number }): void {
        let changed = false
        if (typeof patch.enabled === 'boolean' && patch.enabled !== this.enabled) {
            this.enabled = patch.enabled
            changed = true
        }
        if (patch.retentionDays !== undefined) {
            const parsed = parseRetentionDays(patch.retentionDays)
            if (parsed !== null && parsed !== this.retentionDays) {
                this.retentionDays = parsed
                changed = true
                const { removed } = this.pruneNow()
                if (removed === 0) {
                    this.emit()
                }
                return
            }
        }
        if (changed) {
            this.emit()
        }
    }

    begin (input: ActivityBeginInput): string {
        const startedAt = this.now()
        const id = input.id?.trim() || `act-${startedAt.toString(36)}-${++this.seq}`
        const entry: ActivityLogEntry = {
            id,
            spaceId: input.spaceId,
            spaceName: input.spaceName,
            spaceColor: input.spaceColor,
            tabId: input.tabId ?? null,
            tabLabel: input.tabLabel ?? null,
            paneIndex: input.paneIndex ?? null,
            target: input.target ?? null,
            category: input.category,
            actionKind: input.actionKind,
            tool: input.tool,
            summary: maskSensitiveText(input.summary),
            command: input.command ? maskSensitiveText(input.command) : null,
            inputKeycaps: input.inputKeycaps ? input.inputKeycaps.map(cap => maskSensitiveText(cap)) : null,
            path: input.path ?? null,
            bytes: input.bytes ?? null,
            exitCode: null,
            lineRange: input.lineRange ?? null,
            pattern: input.pattern ?? null,
            matched: null,
            outputPreview: null,
            status: 'running',
            errorCode: null,
            startedAt,
            endedAt: null,
            durationMs: null,
            ...(input.redacted ? { redacted: true } : {}),
        }

        // Keep active entries in memory even when logging is disabled so live HUD stays responsive.
        this.liveEntriesById.set(id, entry)
        this.liveActiveBySpace.set(entry.spaceId, entry)

        if (this.enabled) {
            this.insertOrReplace(entry)
            this.pruneExpiredInternal(startedAt)
            this.appendToDisk(entry)
        }
        this.emit()
        return id
    }

    complete (id: string, patch: ActivityCompletePatch): ActivityLogEntry | null {
        const live = this.liveEntriesById.get(id)
        const stored = this.entryById.get(id)
        const base = stored ?? live
        if (!base) {
            return null
        }

        const endedAt = patch.endedAt ?? this.now()
        const updated: ActivityLogEntry = {
            ...base,
            summary: patch.summary !== undefined ? maskSensitiveText(patch.summary) : base.summary,
            bytes: patch.bytes !== undefined ? patch.bytes : base.bytes,
            exitCode: patch.exitCode !== undefined ? patch.exitCode : base.exitCode,
            lineRange: patch.lineRange !== undefined ? patch.lineRange : base.lineRange,
            pattern: patch.pattern !== undefined ? patch.pattern : base.pattern,
            matched: patch.matched !== undefined ? patch.matched : base.matched,
            outputPreview: patch.outputPreview !== undefined
                ? (patch.outputPreview ? maskSensitiveText(patch.outputPreview) : null)
                : base.outputPreview,
            status: patch.status,
            errorCode: patch.errorCode !== undefined ? patch.errorCode : base.errorCode,
            endedAt,
            durationMs: Math.max(0, endedAt - base.startedAt),
        }

        this.liveEntriesById.delete(id)
        const currentLive = this.liveActiveBySpace.get(base.spaceId)
        if (currentLive?.id === id) {
            this.liveActiveBySpace.delete(base.spaceId)
            for (const candidate of this.liveEntriesById.values()) {
                if (candidate.spaceId === base.spaceId) {
                    this.liveActiveBySpace.set(base.spaceId, candidate)
                }
            }
        }

        if (stored || this.enabled) {
            this.insertOrReplace(updated)
            const removed = this.pruneExpiredInternal(endedAt)
            if (removed > 0) {
                this.compactToDisk()
            } else if (this.entryById.has(updated.id)) {
                this.appendToDisk(updated)
            }
        }
        this.emit()
        return cloneEntry(updated)
    }

    recordInstant (input: ActivityInstantInput): ActivityLogEntry | null {
        if (!this.enabled) {
            return null
        }
        const now = this.now()
        const durationMs = Math.max(0, input.durationMs ?? 0)
        const id = input.id?.trim() || `act-${now.toString(36)}-${++this.seq}`
        const entry: ActivityLogEntry = {
            id,
            spaceId: input.spaceId,
            spaceName: input.spaceName,
            spaceColor: input.spaceColor,
            tabId: input.tabId ?? null,
            tabLabel: input.tabLabel ?? null,
            paneIndex: input.paneIndex ?? null,
            target: input.target ?? null,
            category: input.category,
            actionKind: input.actionKind,
            tool: input.tool,
            summary: maskSensitiveText(input.summary),
            command: input.command ? maskSensitiveText(input.command) : null,
            inputKeycaps: input.inputKeycaps ? input.inputKeycaps.map(cap => maskSensitiveText(cap)) : null,
            path: input.path ?? null,
            bytes: input.bytes ?? null,
            exitCode: input.exitCode ?? null,
            lineRange: input.lineRange ?? null,
            pattern: input.pattern ?? null,
            matched: input.matched ?? null,
            outputPreview: input.outputPreview ? maskSensitiveText(input.outputPreview) : null,
            status: input.status,
            errorCode: input.errorCode ?? null,
            startedAt: now - durationMs,
            endedAt: now,
            durationMs,
            ...(input.redacted ? { redacted: true } : {}),
        }
        this.insertOrReplace(entry)
        const removed = this.pruneExpiredInternal(now)
        if (removed > 0) {
            this.compactToDisk()
        } else if (this.entryById.has(entry.id)) {
            this.appendToDisk(entry)
        }
        this.emit()
        return cloneEntry(entry)
    }

    pruneNow (referenceNow?: number): { removed: number } {
        const removed = this.pruneExpiredInternal(referenceNow ?? this.now())
        if (removed > 0) {
            this.compactToDisk()
            this.emit()
        }
        return { removed }
    }

    clearAll (): { removed: number } {
        const removed = this.entries.length
        this.entries = []
        this.entryById.clear()
        if (this.filePath) {
            try {
                this.assertSafeLogFilePath()
                if (fs.existsSync(this.filePath)) {
                    fs.writeFileSync(this.filePath, '', { encoding: 'utf8', mode: 0o600 })
                    if (process.platform !== 'win32') {
                        fs.chmodSync(this.filePath, 0o600)
                    }
                    this.uncompactedAppends = 0
                }
            } catch (err) {
                this.onDiagnostic?.('ACTIVITY_LOG_IO_ERROR', (err as Error).message)
            }
        }
        this.emit()
        return { removed }
    }

    getActiveForSpace (spaceId: string): ActivityLogEntry | null {
        const entry = this.liveActiveBySpace.get(spaceId)
        return entry ? cloneEntry(entry) : null
    }

    getLatestForSpace (spaceId: string): ActivityLogEntry | null {
        const active = this.liveActiveBySpace.get(spaceId)
        if (active) {
            return cloneEntry(active)
        }
        for (let i = this.entries.length - 1; i >= 0; i--) {
            if (this.entries[i].spaceId === spaceId) {
                return cloneEntry(this.entries[i])
            }
        }
        return null
    }

    getRecentForSpace (spaceId: string, limit = 2): ActivityLogEntry[] {
        const result: ActivityLogEntry[] = []
        for (let i = this.entries.length - 1; i >= 0 && result.length < limit; i--) {
            if (this.entries[i].spaceId === spaceId) {
                result.push(cloneEntry(this.entries[i]))
            }
        }
        return result
    }

    query (filter: ActivityQueryFilter = {}): ActivityLogEntry[] {
        const search = filter.search?.trim().toLowerCase() ?? ''
        const includeReads = filter.includeReads ?? true
        const limit = filter.limit && filter.limit > 0 ? Math.floor(filter.limit) : this.entries.length
        const allowedCategories = filter.categories && filter.categories.length > 0
            ? new Set(filter.categories)
            : null

        const out: ActivityLogEntry[] = []
        for (let i = this.entries.length - 1; i >= 0 && out.length < limit; i--) {
            const e = this.entries[i]
            if (filter.spaceId && e.spaceId !== filter.spaceId) {
                continue
            }
            if (allowedCategories && !allowedCategories.has(e.category)) {
                continue
            }
            if (!includeReads && isReadOnlyAction(e)) {
                continue
            }
            if (filter.errorsOnly && e.status !== 'error' && e.status !== 'timeout' && e.status !== 'denied') {
                continue
            }
            if (search) {
                const hay = [
                    e.spaceName,
                    e.tabLabel ?? '',
                    e.target ?? '',
                    e.tool,
                    e.summary,
                    e.command ?? '',
                    e.path ?? '',
                    e.errorCode ?? '',
                    e.pattern ?? '',
                ].join(' ').toLowerCase()
                if (!hay.includes(search)) {
                    continue
                }
            }
            out.push(cloneEntry(e))
        }
        return out
    }

    listSpaceSummaries (liveSpaceIds: ReadonlySet<string>): ActivitySpaceSummary[] {
        const map = new Map<string, ActivitySpaceSummary>()
        for (const e of this.entries) {
            const existing = map.get(e.spaceId)
            if (existing) {
                existing.count++
                if (e.startedAt >= existing.lastActivityAt) {
                    existing.lastActivityAt = e.startedAt
                    existing.spaceName = e.spaceName
                    existing.spaceColor = e.spaceColor
                }
            } else {
                map.set(e.spaceId, {
                    spaceId: e.spaceId,
                    spaceName: e.spaceName,
                    spaceColor: e.spaceColor,
                    isLive: liveSpaceIds.has(e.spaceId),
                    count: 1,
                    lastActivityAt: e.startedAt,
                })
            }
        }
        return Array.from(map.values()).sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    }

    countForSpace (spaceId: string): number {
        let count = 0
        for (const e of this.entries) {
            if (e.spaceId === spaceId) {
                count++
            }
        }
        return count
    }

    getTotalCount (): number {
        return this.entries.length
    }

    getStats (): ActivityLogStats {
        let fileSizeBytes = 0
        if (this.filePath) {
            try {
                if (fs.existsSync(this.filePath)) {
                    fileSizeBytes = fs.statSync(this.filePath).size
                }
            } catch {
                fileSizeBytes = 0
            }
        }
        const spaces = new Set(this.entries.map(e => e.spaceId))
        const oldestAt = this.entries.length > 0 ? this.entries[0].startedAt : null
        const newestAt = this.entries.length > 0 ? this.entries[this.entries.length - 1].startedAt : null
        return {
            filePath: this.filePath ?? '',
            enabled: this.enabled,
            retentionDays: this.retentionDays,
            totalEntries: this.entries.length,
            spaceCount: spaces.size,
            fileSizeBytes,
            oldestAt,
            newestAt,
        }
    }

    private insertOrReplace (entry: ActivityLogEntry): void {
        const existingIdx = this.entryById.has(entry.id)
            ? this.entries.findIndex(item => item.id === entry.id)
            : -1
        if (existingIdx >= 0) {
            this.entries[existingIdx] = entry
        } else {
            this.entries.push(entry)
        }
        this.entryById.set(entry.id, entry)
    }

    private pruneExpiredInternal (referenceNow: number): number {
        const cutoff = referenceNow - this.retentionDays * DAY_MS
        const before = this.entries.length
        const kept = this.entries.filter(e => e.startedAt >= cutoff)
        const capped = kept.length > this.maxEntries ? kept.slice(kept.length - this.maxEntries) : kept
        if (capped.length === before) {
            return 0
        }
        this.entries = capped
        this.entryById = new Map(capped.map(e => [e.id, e]))
        return before - capped.length
    }

    private assertSafeLogFilePath (): void {
        if (!this.filePath) {
            return
        }
        try {
            const st = fs.lstatSync(this.filePath)
            if (st.isSymbolicLink()) {
                throw new Error('Refusing to use symbolic link for activity log')
            }
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
                throw err
            }
        }
    }

    private ensureSafeLogDir (): void {
        if (!this.filePath) {
            return
        }
        const dir = path.dirname(this.filePath)
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
        if (process.platform !== 'win32') {
            fs.chmodSync(dir, 0o700)
        }
    }

    private loadFromDisk (): void {
        if (!this.filePath) {
            return
        }
        let raw = ''
        try {
            this.assertSafeLogFilePath()
            if (!fs.existsSync(this.filePath)) {
                return
            }
            raw = fs.readFileSync(this.filePath, 'utf8')
        } catch (err) {
            this.onDiagnostic?.('ACTIVITY_LOG_IO_ERROR', (err as Error).message)
            return
        }

        const merged = new Map<string, ActivityLogEntry>()
        let needsCompact = false
        for (const line of raw.split(/\r?\n/)) {
            const trimmed = line.trim()
            if (!trimmed) {
                continue
            }
            try {
                const parsed = JSON.parse(trimmed) as Partial<ActivityLogEntry>
                if (!parsed || typeof parsed.id !== 'string' || typeof parsed.spaceId !== 'string' || typeof parsed.startedAt !== 'number') {
                    needsCompact = true
                    this.onDiagnostic?.('ACTIVITY_LOG_PARSE_ERROR', 'Malformed activity log entry skipped')
                    continue
                }
                const entry = normalizeLoadedEntry(parsed)
                if (merged.has(entry.id)) {
                    needsCompact = true
                }
                merged.set(entry.id, entry)
            } catch (err) {
                needsCompact = true
                this.onDiagnostic?.('ACTIVITY_LOG_PARSE_ERROR', (err as Error).message)
            }
        }

        const sorted = Array.from(merged.values()).sort((a, b) => a.startedAt - b.startedAt)
        for (const entry of sorted) {
            if (entry.status === 'running') {
                entry.status = 'cancelled'
                entry.errorCode = 'PROCESS_EXITED'
                entry.endedAt = entry.startedAt
                entry.durationMs = 0
                needsCompact = true
            }
        }

        this.entries = sorted
        this.entryById = new Map(sorted.map(e => [e.id, e]))
        const removed = this.pruneExpiredInternal(this.now())
        if (needsCompact || removed > 0) {
            this.compactToDisk()
        }
    }

    private appendToDisk (entry: ActivityLogEntry): void {
        if (!this.filePath) {
            return
        }
        try {
            this.ensureSafeLogDir()
            this.assertSafeLogFilePath()
            fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 })
            if (process.platform !== 'win32') {
                fs.chmodSync(this.filePath, 0o600)
            }
            this.uncompactedAppends++
            if (this.uncompactedAppends >= COMPACT_AFTER_APPENDS) {
                this.compactToDisk()
            }
        } catch (err) {
            this.onDiagnostic?.('ACTIVITY_LOG_IO_ERROR', (err as Error).message)
        }
    }

    private compactToDisk (): void {
        if (!this.filePath) {
            return
        }
        try {
            this.ensureSafeLogDir()
            this.assertSafeLogFilePath()
            const payload = this.entries.map(e => JSON.stringify(e)).join('\n')
            const content = payload ? `${payload}\n` : ''
            const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
            fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
            fs.renameSync(tmp, this.filePath)
            if (process.platform !== 'win32') {
                fs.chmodSync(this.filePath, 0o600)
            }
            this.uncompactedAppends = 0
        } catch (err) {
            this.onDiagnostic?.('ACTIVITY_LOG_IO_ERROR', (err as Error).message)
        }
    }

    private emit (): void {
        for (const listener of this.listeners) {
            listener()
        }
    }
}

function isReadOnlyAction (entry: ActivityLogEntry): boolean {
    return entry.tool === 'read_buffer'
        || entry.tool === 'session_environment'
        || entry.tool === 'pane_list'
        || entry.tool === 'sftp_list'
        || entry.tool === 'sftp_stat'
        || entry.tool === 'sftp_read'
}

function normalizeLoadedEntry (parsed: Partial<ActivityLogEntry>): ActivityLogEntry {
    return {
        id: String(parsed.id),
        spaceId: String(parsed.spaceId),
        spaceName: typeof parsed.spaceName === 'string' ? parsed.spaceName : String(parsed.spaceId),
        spaceColor: typeof parsed.spaceColor === 'string' ? parsed.spaceColor : '#38bdf8',
        tabId: typeof parsed.tabId === 'string' ? parsed.tabId : null,
        tabLabel: typeof parsed.tabLabel === 'string' ? parsed.tabLabel : null,
        paneIndex: typeof parsed.paneIndex === 'number' ? parsed.paneIndex : null,
        target: typeof parsed.target === 'string' ? parsed.target : null,
        category: (parsed.category as ActivityCategory) ?? 'terminal',
        actionKind: (parsed.actionKind as ActivityActionKind) ?? 'exec',
        tool: typeof parsed.tool === 'string' ? parsed.tool : 'unknown',
        summary: typeof parsed.summary === 'string' ? parsed.summary : '',
        command: typeof parsed.command === 'string' ? parsed.command : null,
        inputKeycaps: Array.isArray(parsed.inputKeycaps) ? parsed.inputKeycaps.map(String) : null,
        path: typeof parsed.path === 'string' ? parsed.path : null,
        bytes: typeof parsed.bytes === 'number' ? parsed.bytes : null,
        exitCode: typeof parsed.exitCode === 'number' ? parsed.exitCode : null,
        lineRange: typeof parsed.lineRange === 'string' ? parsed.lineRange : null,
        pattern: typeof parsed.pattern === 'string' ? parsed.pattern : null,
        matched: typeof parsed.matched === 'boolean' ? parsed.matched : null,
        outputPreview: typeof parsed.outputPreview === 'string' ? parsed.outputPreview : null,
        status: (parsed.status as ActivityStatus) ?? 'ok',
        errorCode: typeof parsed.errorCode === 'string' ? parsed.errorCode : null,
        startedAt: Number(parsed.startedAt),
        endedAt: typeof parsed.endedAt === 'number' ? parsed.endedAt : null,
        durationMs: typeof parsed.durationMs === 'number' ? parsed.durationMs : null,
        ...(parsed.redacted ? { redacted: true } : {}),
    }
}

function cloneEntry (entry: ActivityLogEntry): ActivityLogEntry {
    return {
        ...entry,
        inputKeycaps: entry.inputKeycaps ? [...entry.inputKeycaps] : null,
    }
}
