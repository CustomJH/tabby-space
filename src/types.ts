export type SpaceKind = 'user' | 'agent'

export type SpaceOwnership = 'user' | 'agent' | 'agentDelegatedToUser'

export type ApprovalMode = 'auto' | 'approve'

export type TabOrigin = 'user' | 'agent'

export type SpaceErrorCode =
    | 'INVALID_PARAMS'
    | 'SPACE_NOT_FOUND'
    | 'SPACE_ALREADY_EXISTS'
    | 'SPACE_PROTECTED'
    | 'SPACE_USER_TAKEN_OVER'
    | 'SPACE_DELEGATED_TO_USER'
    | 'SPACE_NOT_AGENT'
    | 'TAB_NOT_FOUND'
    | 'TAB_PROTECTED_USER_ORIGIN'
    | 'TAB_NOT_TERMINAL'
    | 'TAB_NOT_SSH'
    | 'TAB_NOT_READY'
    | 'PANE_NOT_FOUND'
    | 'SESSION_CLOSED'
    | 'RECONNECT_UNSUPPORTED'
    | 'KI_PROMPT_NONE'
    | 'PROFILE_NOT_FOUND'
    | 'QUICK_CONNECT_FAILED'
    | 'APPROVAL_DENIED'
    | 'APPROVAL_TIMEOUT'
    | 'PERMISSION_DENIED'
    | 'EXEC_BUSY'
    | 'EXEC_TIMEOUT'
    | 'SFTP_UNAVAILABLE'
    | 'SFTP_FAILED'
    | 'TRANSFER_NOT_FOUND'
    | 'STATE_CHANGED'
    | 'INTERNAL_ERROR'

export type ExecMode = 'sentinel' | 'raw' | 'powershell' | 'cmd'
export type ExecTimeoutAction = 'keep' | 'abort'
export type InputSignal = 'SIGINT' | 'EOF' | 'ESC' | 'SIGTSTP'
export type SplitPaneDirection = 'right' | 'bottom' | 'left' | 'top'

export class SpaceError extends Error {
    readonly code: SpaceErrorCode
    readonly details?: Record<string, unknown>

    constructor (code: SpaceErrorCode, message: string, details?: Record<string, unknown>) {
        super(message)
        this.name = 'SpaceError'
        this.code = code
        this.details = details
    }

    toJSON (): { code: SpaceErrorCode, message: string, details?: Record<string, unknown> } {
        return this.details
            ? { code: this.code, message: this.message, details: this.details }
            : { code: this.code, message: this.message }
    }
}

export interface SpaceActivity {
    busy: boolean
    tool: string | null
    summary: string | null
    updatedAt: number
}

export interface PersistedUserSpace {
    id: string
    name: string
    color: string
    icon: string
}

export interface SpaceRecord {
    id: string
    name: string
    kind: SpaceKind
    color: string
    icon: string
    ownership: SpaceOwnership
    controlEpoch: number
    handOffReason: string | null
    approvalOverride: ApprovalMode | null
    activity: SpaceActivity
    createdAt: number
    lastActiveTabId: string | null
}

export interface SpaceTabRecord {
    tabId: string
    spaceId: string
    label: string
    origin: TabOrigin
    adoptedFromSpaceId: string | null
    createdAt: number
}

export type LanguageSetting = 'auto' | 'en' | 'ko'
export type McpToolMode = 'adapter' | 'individual'

export interface TabbySpaceConfig {
    mcpEnabled: boolean
    mcpPort: number
    mcpToolMode: McpToolMode
    mcpEnableLegacySse: boolean
    mcpAuthToken: string
    approvalMode: ApprovalMode
    approvalTimeoutSec: number
    railVisible: boolean
    railPosition: 'left' | 'right'
    promptOnSpaceCreate: boolean
    persistSpacesOnExit: boolean
    syncColorScheme: boolean
    language: LanguageSetting
    customLocaleJson: string
    autoTakeoverOnUserInput: boolean
    activityLogEnabled: boolean
    activityRetentionDays: number
    activityHudVisible: boolean
    defaultUserSpaceId: string
    userSpaces: PersistedUserSpace[]
}

export const DEFAULT_USER_SPACE_ID = 'space-main'
export const DEFAULT_MCP_PORT = 14232
export const MIN_MCP_PORT = 1024
export const MAX_MCP_PORT = 65535
export const MAX_MCP_SAFE_WAIT_MS = 55_000
export const DEFAULT_ACTIVITY_RETENTION_DAYS = 7
export const MIN_ACTIVITY_RETENTION_DAYS = 1
export const MAX_ACTIVITY_RETENTION_DAYS = 365

/** Parses a valid retention period in days (1..365); returns null if invalid. */
export function parseRetentionDays (value: unknown): number | null {
    if (typeof value === 'number') {
        return Number.isInteger(value) && value >= MIN_ACTIVITY_RETENTION_DAYS && value <= MAX_ACTIVITY_RETENTION_DAYS
            ? value
            : null
    }
    if (typeof value === 'string') {
        const trimmed = value.trim()
        if (!/^\d{1,3}$/.test(trimmed)) {
            return null
        }
        const parsed = Number(trimmed)
        return Number.isInteger(parsed) && parsed >= MIN_ACTIVITY_RETENTION_DAYS && parsed <= MAX_ACTIVITY_RETENTION_DAYS
            ? parsed
            : null
    }
    return null
}

export type ActivityCategory = 'terminal' | 'sftp' | 'tab' | 'space' | 'approval'

export type ActivityActionKind =
    | 'exec'
    | 'input'
    | 'signal'
    | 'read'
    | 'wait'
    | 'session'
    | 'sftp_transfer'
    | 'sftp_file'
    | 'tab'
    | 'space'
    | 'approval'

export type ActivityStatus = 'running' | 'ok' | 'error' | 'timeout' | 'denied' | 'cancelled'

export interface ActivityLogEntry {
    id: string
    spaceId: string
    spaceName: string
    spaceColor: string
    tabId: string | null
    tabLabel: string | null
    paneIndex: number | null
    target: string | null
    category: ActivityCategory
    actionKind: ActivityActionKind
    tool: string
    summary: string
    command: string | null
    inputKeycaps: string[] | null
    path: string | null
    bytes: number | null
    exitCode: number | null
    lineRange: string | null
    pattern: string | null
    matched: boolean | null
    outputPreview: string | null
    status: ActivityStatus
    errorCode: string | null
    startedAt: number
    endedAt: number | null
    durationMs: number | null
    redacted?: boolean
}

export interface ActivitySpaceSummary {
    spaceId: string
    spaceName: string
    spaceColor: string
    isLive: boolean
    count: number
    lastActivityAt: number
}

export interface ActivityLogStats {
    filePath: string
    enabled: boolean
    retentionDays: number
    totalEntries: number
    spaceCount: number
    fileSizeBytes: number
    oldestAt: number | null
    newestAt: number | null
}

/** Parses a valid TCP port (1024..65535) from number or numeric string; returns null if invalid. */
export function parseMcpPort (value: unknown): number | null {
    if (typeof value === 'number') {
        return Number.isInteger(value) && value >= MIN_MCP_PORT && value <= MAX_MCP_PORT ? value : null
    }
    if (typeof value === 'string') {
        const trimmed = value.trim()
        if (!/^\d{4,5}$/.test(trimmed)) {
            return null
        }
        const parsed = Number(trimmed)
        return Number.isInteger(parsed) && parsed >= MIN_MCP_PORT && parsed <= MAX_MCP_PORT ? parsed : null
    }
    return null
}

export const SPACE_COLOR_PALETTE: readonly string[] = [
    '#38bdf8', // sky
    '#a78bfa', // violet
    '#34d399', // emerald
    '#fbbf24', // amber
    '#fb7185', // rose
    '#60a5fa', // blue
    '#2dd4bf', // teal
    '#f97316', // orange
]

export const DEFAULT_TABBY_SPACE_CONFIG: TabbySpaceConfig = {
    mcpEnabled: true,
    mcpPort: DEFAULT_MCP_PORT,
    mcpToolMode: 'adapter',
    mcpEnableLegacySse: false,
    mcpAuthToken: '',
    approvalMode: 'auto',
    approvalTimeoutSec: 50,
    railVisible: false,
    railPosition: 'left',
    promptOnSpaceCreate: false,
    persistSpacesOnExit: false,
    syncColorScheme: true,
    language: 'auto',
    customLocaleJson: '',
    autoTakeoverOnUserInput: false,
    activityLogEnabled: true,
    activityRetentionDays: DEFAULT_ACTIVITY_RETENTION_DAYS,
    activityHudVisible: true,
    defaultUserSpaceId: DEFAULT_USER_SPACE_ID,
    userSpaces: [
        {
            id: DEFAULT_USER_SPACE_ID,
            name: 'Main',
            color: '#38bdf8',
            icon: 'M',
        },
    ],
}

export interface ApprovalRequestInfo {
    id: string
    spaceId: string
    spaceName: string
    tabLabel: string | null
    tool: string
    summary: string
    detail: string
    createdAt: number
    expiresAt: number
    mandatory?: boolean
}

export type ApprovalDecision = 'allow' | 'allow_space' | 'deny'

export interface ProfileSummary {
    id: string
    name: string
    type: string
    group: string | null
    description: string | null
    host?: string
    port?: number
    user?: string
}

export interface KeyboardInteractivePromptInfo {
    name: string
    instruction: string
    prompts: Array<{ prompt: string, echo: boolean }>
}

export interface PaneSnapshot {
    paneIndex: number
    title: string
    kind: 'local' | 'ssh' | 'terminal' | 'other'
    isFocused: boolean
    terminalReady: boolean
    isSessionClosed: boolean
    canReconnect: boolean
    hasSshSession: boolean
    commandRunning: boolean
}

export interface TabSnapshot {
    tabId: string
    label: string
    spaceId: string
    origin: TabOrigin
    adopted: boolean
    title: string
    kind: 'local' | 'ssh' | 'terminal' | 'other'
    isActive: boolean
    profileId: string | null
    profileName: string | null
    hasSshSession: boolean
    paneCount?: number
    focusedPaneIndex?: number
    terminalReady?: boolean
    isSessionClosed?: boolean
    canReconnect?: boolean
    reconnectOffered?: boolean
    keyboardInteractivePending?: boolean
    keyboardInteractivePrompts?: KeyboardInteractivePromptInfo | null
    commandRunning?: boolean
    sshHost?: string
    sshUser?: string
}

export interface ExecCommandResult {
    output: string
    exitCode: number | null
    timedOut: boolean
    abortedOnTimeout?: boolean
    truncated: boolean
    durationMs: number
    mode: ExecMode
    background?: boolean
    pid?: number | null
    stillRunning?: boolean
    hint?: string
}

export interface RunningCommandInfo {
    key: string
    tabId: string
    label?: string
    paneIndex: number
    command: string
    mode: ExecMode
    startedAt: number
    elapsedMs: number
}

export interface SessionEnvironmentInfo {
    tabId: string
    label: string
    paneIndex: number
    kind: TabSnapshot['kind']
    title: string
    profileId: string | null
    profileName: string | null
    profileType: string | null
    cwd: string | null
    processName: string | null
    cols: number | null
    rows: number | null
    alternateScreen: boolean
    terminalReady: boolean
    isSessionClosed: boolean
    canReconnect: boolean
    reconnectOffered: boolean
    sshConnected: boolean
    sshHost: string | null
    sshPort: number | null
    sshUser: string | null
    forwardedPorts: Array<{
        type: string
        host: string
        port: number
        targetAddress: string
        targetPort: number
        description: string
    }>
    keyboardInteractivePending: boolean
    keyboardInteractivePrompts: KeyboardInteractivePromptInfo | null
}

export type SftpTransferDirection = 'upload' | 'download'
export type SftpTransferState = 'running' | 'completed' | 'failed' | 'cancelled'

export interface SftpTransferRecord {
    transferId: string
    spaceId: string
    tabId: string
    label: string
    direction: SftpTransferDirection
    localPath: string
    remotePath: string
    state: SftpTransferState
    bytesTransferred: number
    totalBytes: number | null
    percent: number | null
    startedAt: number
    completedAt: number | null
    error: string | null
}

export interface BufferReadResult {
    lines: string[]
    totalLines: number
    startLine: number
    endLine: number
    hasMore: boolean
    alternateScreen: boolean
    cursorY: number
}

export interface SftpEntry {
    name: string
    fullPath: string
    isDirectory: boolean
    isSymlink: boolean
    size: number
    mode: number
    modified: string | null
}

export interface SpacePreviewTab {
    tabId: string
    label: string
    title: string
    kind: TabSnapshot['kind']
    isActive: boolean
}

export interface SpacePreviewData {
    tabs: SpacePreviewTab[]
    activeTabTitle: string | null
    terminalLines: string[]
    metaCaption: string
}
