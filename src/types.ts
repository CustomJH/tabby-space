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
    | 'PROFILE_NOT_FOUND'
    | 'APPROVAL_DENIED'
    | 'APPROVAL_TIMEOUT'
    | 'EXEC_BUSY'
    | 'EXEC_TIMEOUT'
    | 'SFTP_UNAVAILABLE'
    | 'SFTP_FAILED'
    | 'INTERNAL_ERROR'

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

export interface TabbySpaceConfig {
    mcpEnabled: boolean
    mcpPort: number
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
    defaultUserSpaceId: string
    userSpaces: PersistedUserSpace[]
}

export const DEFAULT_USER_SPACE_ID = 'space-main'
export const DEFAULT_MCP_PORT = 14232
export const MIN_MCP_PORT = 1024
export const MAX_MCP_PORT = 65535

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
    mcpEnableLegacySse: true,
    mcpAuthToken: '',
    approvalMode: 'auto',
    approvalTimeoutSec: 120,
    railVisible: false,
    railPosition: 'left',
    promptOnSpaceCreate: false,
    persistSpacesOnExit: false,
    syncColorScheme: true,
    language: 'auto',
    customLocaleJson: '',
    autoTakeoverOnUserInput: true,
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
}

export interface ExecCommandResult {
    output: string
    exitCode: number | null
    timedOut: boolean
    truncated: boolean
    durationMs: number
    mode: 'sentinel' | 'raw'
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
