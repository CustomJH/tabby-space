import {
    ApprovalMode,
    BufferReadResult,
    ExecCommandResult,
    ProfileSummary,
    SftpEntry,
    SpaceError,
    SpaceRecord,
    TabSnapshot,
} from '../types'

export const SUPPORTED_PROTOCOL_VERSIONS = [
    '2025-06-18',
    '2025-03-26',
    '2024-11-05',
] as const

export interface JsonRpcRequest {
    jsonrpc: '2.0'
    id?: string | number | null
    method: string
    params?: Record<string, unknown>
}

export interface JsonRpcResponse {
    jsonrpc: '2.0'
    id: string | number | null
    result?: unknown
    error?: {
        code: number
        message: string
        data?: unknown
    }
}

export interface McpToolDefinition {
    name: string
    description: string
    inputSchema: Record<string, unknown>
}

export interface McpToolBackend {
    listSpaces (): Promise<{
        activeSpaceId: string
        globalApprovalMode: ApprovalMode
        spaces: Array<SpaceRecord & { tabCount: number, effectiveApprovalMode: ApprovalMode }>
    }>
    createOrOpenAgentSpace (params: {
        name?: string
        spaceId?: string
        color?: string
        approvalMode?: ApprovalMode
    }): Promise<{ space: SpaceRecord, created: boolean, tabs: TabSnapshot[] }>
    selectSpace (params: { spaceId: string }): Promise<{ activeSpaceId: string, space: SpaceRecord }>
    handOffSpace (params: { spaceId: string, reason: string }): Promise<{ space: SpaceRecord }>
    takeOverSpace (params: { spaceId: string }): Promise<{ space: SpaceRecord, tabs: TabSnapshot[] }>
    finishSpace (params: { spaceId: string, keep?: string[] }): Promise<{
        spaceId: string
        spaceClosed: boolean
        closedTabIds: string[]
        keptTabIds: string[]
        protectedUserTabIds: string[]
    }>

    listProfiles (params?: { query?: string, type?: string }): Promise<{ profiles: ProfileSummary[] }>
    listTabs (params?: { spaceId?: string, includeUserSpaces?: boolean }): Promise<{ tabs: TabSnapshot[] }>
    openTab (params: {
        spaceId: string
        profileId?: string
        profileName?: string
        label?: string
        waitReadyMs?: number
    }): Promise<{ tab: TabSnapshot }>
    adoptTab (params: { spaceId: string, tabId: string, label?: string }): Promise<{ tab: TabSnapshot }>
    releaseTab (params: { spaceId: string, tab: string }): Promise<{ tab: TabSnapshot }>
    closeTab (params: { spaceId: string, tab: string }): Promise<{ closed: boolean, tabId: string, label: string }>

    execCommand (params: {
        spaceId: string
        tab: string
        command: string
        mode?: 'sentinel' | 'raw'
        timeoutMs?: number
        idleMs?: number
        maxChars?: number
        rawOutput?: boolean
    }): Promise<ExecCommandResult>
    sendInput (params: {
        spaceId: string
        tab: string
        text?: string
        pressEnter?: boolean
        signal?: 'SIGINT' | 'EOF' | 'ESC'
    }): Promise<{ sent: boolean, bytes: number }>
    readBuffer (params: {
        spaceId: string
        tab: string
        tail?: number
        offset?: number
        limit?: number
    }): Promise<BufferReadResult>
    waitForOutput (params: {
        spaceId: string
        tab: string
        pattern?: string
        timeoutMs?: number
        idleMs?: number
        maxChars?: number
        rawOutput?: boolean
    }): Promise<{
        output: string
        matched: boolean
        timedOut: boolean
        truncated: boolean
        durationMs: number
    }>

    sftpList (params: { spaceId: string, tab: string, path: string }): Promise<{ path: string, entries: SftpEntry[] }>
    sftpStat (params: { spaceId: string, tab: string, path: string }): Promise<{ entry: SftpEntry }>
    sftpRead (params: {
        spaceId: string
        tab: string
        path: string
        encoding?: 'utf8' | 'base64'
        maxBytes?: number
    }): Promise<{ path: string, encoding: 'utf8' | 'base64', size: number, truncated: boolean, content: string }>
    sftpWrite (params: {
        spaceId: string
        tab: string
        path: string
        content: string
        encoding?: 'utf8' | 'base64'
    }): Promise<{ path: string, bytesWritten: number }>
}

export const MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
    {
        name: 'space_list',
        description: 'List all Tabby spaces (user spaces and agent spaces), their ownership state, live activity, approval mode, and tab counts.',
        inputSchema: {
            type: 'object',
            properties: {},
            additionalProperties: false,
        },
    },
    {
        name: 'space_create',
        description: 'Create a dedicated Agent Space for a goal, or resume an existing agent space by spaceId or name. Tabs opened in this space do not steal user focus.',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Short descriptive goal name for the agent space (required when creating a new space).' },
                spaceId: { type: 'string', description: 'Existing agent spaceId to resume.' },
                color: { type: 'string', description: 'Optional hex accent color (e.g. #a78bfa).' },
                approvalMode: { type: 'string', enum: ['auto', 'approve'], description: 'Optional per-space approval override.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'space_select',
        description: 'Switch the visible Tabby window to a specific spaceId. Avoid calling this during background agent work unless the user asked to see the space.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Target space ID.' },
            },
            required: ['spaceId'],
            additionalProperties: false,
        },
    },
    {
        name: 'space_hand_off',
        description: 'Delegate control of an Agent Space to the user for manual steps (SSH 2FA, password, sudo, interactive prompt). Stop operating until the user confirms and you call space_take_over.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                reason: { type: 'string', description: 'Clear instruction shown to the user inside Tabby.' },
            },
            required: ['spaceId', 'reason'],
            additionalProperties: false,
        },
    },
    {
        name: 'space_take_over',
        description: 'Resume or claim agent control of an Agent Space after a user hand-off or after a previous space_finish kept tabs.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
            },
            required: ['spaceId'],
            additionalProperties: false,
        },
    },
    {
        name: 'space_finish',
        description: 'Close an Agent Space and its agent-created tabs. Pass keep labels/IDs to leave selected tabs for the user. User-origin tabs are never closed.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID to finish.' },
                keep: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Optional list of tab labels (e.g. ["t1"]) or tabIds to keep open for the user.',
                },
            },
            required: ['spaceId'],
            additionalProperties: false,
        },
    },
    {
        name: 'profile_list',
        description: 'List saved Tabby local shell and SSH profiles (metadata only; passwords and private keys are never returned).',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Optional case-insensitive filter on name, host, or group.' },
                type: { type: 'string', description: 'Optional profile type filter (e.g. ssh, local).' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'tab_list',
        description: 'List tabs inside a specific spaceId, or across spaces when includeUserSpaces is true (read-only metadata for user spaces).',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Filter tabs to this space ID.' },
                includeUserSpaces: { type: 'boolean', description: 'Include read-only summary of user-space tabs (default false).' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'tab_open',
        description: 'Open a new local or saved SSH terminal tab inside an Agent Space without stealing focus from the user.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Target Agent Space ID.' },
                profileId: { type: 'string', description: 'Exact Tabby profile ID from profile_list.' },
                profileName: { type: 'string', description: 'Profile name (exact or substring match) when profileId is omitted.' },
                label: { type: 'string', description: 'Optional custom tab label (default auto-assigned t1, t2, ...).' },
                waitReadyMs: { type: 'number', description: 'Optional ms to wait for terminal session initialization (default 2500).' },
            },
            required: ['spaceId'],
            additionalProperties: false,
        },
    },
    {
        name: 'tab_adopt',
        description: 'Adopt an existing Tabby tab (such as a user-opened SSH session) into an Agent Space so the agent can operate on it.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Target Agent Space ID.' },
                tabId: { type: 'string', description: 'Tab ID obtained from tab_list(includeUserSpaces=true).' },
                label: { type: 'string', description: 'Optional label inside the agent space.' },
            },
            required: ['spaceId', 'tabId'],
            additionalProperties: false,
        },
    },
    {
        name: 'tab_release',
        description: 'Release an adopted tab from an Agent Space back to its original user space.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'tab_close',
        description: 'Close an agent-origin tab inside an Agent Space. Refuses to close user-origin tabs.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'exec_command',
        description: 'Execute a command inside an Agent Space terminal tab and wait for completion. Default mode="sentinel" captures exact exitCode on POSIX shells (sh/bash/zsh); use mode="raw" for fish, PowerShell, or non-POSIX devices.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                command: { type: 'string', description: 'Shell command to execute.' },
                mode: { type: 'string', enum: ['sentinel', 'raw'], description: 'Completion detection mode (default sentinel).' },
                timeoutMs: { type: 'number', description: 'Hard timeout in ms (default 30000).' },
                idleMs: { type: 'number', description: 'Idle wait in ms for raw mode (default 1200).' },
                maxChars: { type: 'number', description: 'Max returned characters (default 32000).' },
                rawOutput: { type: 'boolean', description: 'Keep raw ANSI escape codes (default false).' },
            },
            required: ['spaceId', 'tab', 'command'],
            additionalProperties: false,
        },
    },
    {
        name: 'send_input',
        description: 'Send raw text, Enter, or control signals (SIGINT/EOF/ESC) to an Agent Space terminal tab for interactive prompts or aborting commands.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                text: { type: 'string', description: 'Raw text to write to the terminal.' },
                pressEnter: { type: 'boolean', description: 'Append carriage return after text.' },
                signal: { type: 'string', enum: ['SIGINT', 'EOF', 'ESC'], description: 'Optional control character to send.' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'read_buffer',
        description: 'Read terminal scrollback/viewport lines from an Agent Space tab without running a command.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                tail: { type: 'number', description: 'Return the last N lines (default 120 when offset is omitted).' },
                offset: { type: 'number', description: '0-based starting line index for pagination.' },
                limit: { type: 'number', description: 'Max lines to return from offset (default 120).' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'wait_for_output',
        description: 'Wait for new output in an Agent Space terminal tab until a regex pattern matches or the stream becomes idle.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'Tab label (e.g. t1) or tabId.' },
                pattern: { type: 'string', description: 'Optional JavaScript regex pattern to match.' },
                timeoutMs: { type: 'number', description: 'Hard timeout in ms (default 10000).' },
                idleMs: { type: 'number', description: 'Idle completion window in ms when pattern is omitted (default 800).' },
                maxChars: { type: 'number', description: 'Max returned characters (default 32000).' },
                rawOutput: { type: 'boolean', description: 'Keep raw ANSI escape codes (default false).' },
            },
            required: ['spaceId', 'tab'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_list',
        description: 'List directory entries over SFTP using an active SSH tab inside an Agent Space.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                path: { type: 'string', description: 'Remote directory path (e.g. /etc/nginx).' },
            },
            required: ['spaceId', 'tab', 'path'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_stat',
        description: 'Inspect metadata (size, mode, directory/symlink flags, modified time) of a remote path via SFTP.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                path: { type: 'string', description: 'Remote path.' },
            },
            required: ['spaceId', 'tab', 'path'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_read',
        description: 'Read a remote file via SFTP on an active SSH tab inside an Agent Space.',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                path: { type: 'string', description: 'Remote file path.' },
                encoding: { type: 'string', enum: ['utf8', 'base64'], description: 'Output encoding (default utf8).' },
                maxBytes: { type: 'number', description: 'Maximum bytes to read (default 262144, max 4194304).' },
            },
            required: ['spaceId', 'tab', 'path'],
            additionalProperties: false,
        },
    },
    {
        name: 'sftp_write',
        description: 'Write a remote file via SFTP on an active SSH tab inside an Agent Space. Subject to the approval policy when approval mode is "approve".',
        inputSchema: {
            type: 'object',
            properties: {
                spaceId: { type: 'string', description: 'Agent space ID.' },
                tab: { type: 'string', description: 'SSH tab label or tabId.' },
                path: { type: 'string', description: 'Remote file path.' },
                content: { type: 'string', description: 'File contents encoded as utf8 or base64.' },
                encoding: { type: 'string', enum: ['utf8', 'base64'], description: 'Input encoding (default utf8).' },
            },
            required: ['spaceId', 'tab', 'path', 'content'],
            additionalProperties: false,
        },
    },
]

export class McpProtocolHandler {
    private readonly serverInfo = {
        name: 'tabby-space',
        version: '0.1.0',
    }

    constructor (private readonly backend: McpToolBackend) {}

    async handleRequest (message: unknown): Promise<JsonRpcResponse | null> {
        if (!message || typeof message !== 'object' || Array.isArray(message)) {
            return {
                jsonrpc: '2.0',
                id: null,
                error: { code: -32600, message: 'Invalid JSON-RPC request object' },
            }
        }

        const req = message as Partial<JsonRpcRequest>
        const hasId = req.id !== undefined
        const id = req.id ?? null

        if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
            return hasId
                ? { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid JSON-RPC 2.0 envelope' } }
                : null
        }

        // Notifications carry no `id` and expect no JSON-RPC response body.
        if (!hasId) {
            return null
        }

        if (req.params !== undefined && (typeof req.params !== 'object' || req.params === null || Array.isArray(req.params))) {
            return {
                jsonrpc: '2.0',
                id,
                error: { code: -32602, message: 'Invalid params: expected JSON object' },
            }
        }

        try {
            const result = await this.dispatchMethod(req.method, req.params ?? {})
            return { jsonrpc: '2.0', id, result }
        } catch (err) {
            if (err instanceof RpcProtocolError) {
                return {
                    jsonrpc: '2.0',
                    id,
                    error: { code: err.rpcCode, message: err.message, data: err.data },
                }
            }
            const msg = err instanceof Error ? err.message : String(err)
            return {
                jsonrpc: '2.0',
                id,
                error: { code: -32603, message: msg },
            }
        }
    }

    private async dispatchMethod (method: string, params: Record<string, unknown>): Promise<unknown> {
        switch (method) {
            case 'initialize': {
                const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
                const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
                    ? requested
                    : SUPPORTED_PROTOCOL_VERSIONS[0]
                return {
                    protocolVersion,
                    capabilities: {
                        tools: { listChanged: false },
                    },
                    serverInfo: this.serverInfo,
                    instructions: [
                        'tabby-space isolates AI terminal work into dedicated Agent Spaces separate from user spaces.',
                        'Workflow: call space_create -> tab_open (or tab_adopt with user consent) -> exec_command / sftp_* -> space_finish.',
                        'If manual input (2FA, password, sudo) is needed, call space_hand_off and stop until the user confirms, then call space_take_over.',
                    ].join(' '),
                }
            }
            case 'ping':
                return {}
            case 'tools/list':
                return { tools: MCP_TOOL_DEFINITIONS }
            case 'tools/call':
                return this.handleToolCall(params)
            case 'resources/list':
                return { resources: [] }
            case 'prompts/list':
                return { prompts: [] }
            default:
                throw new RpcProtocolError(-32601, `Method not found: ${method}`)
        }
    }

    private async handleToolCall (params: Record<string, unknown>): Promise<{
        content: Array<{ type: 'text', text: string }>
        structuredContent?: unknown
        isError?: boolean
    }> {
        const name = typeof params.name === 'string' ? params.name : ''
        const args = (params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments))
            ? params.arguments as Record<string, unknown>
            : {}

        if (!name) {
            throw new RpcProtocolError(-32602, 'tools/call requires a tool name')
        }

        try {
            const data = await this.invokeTool(name, args)
            return {
                content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                structuredContent: data,
            }
        } catch (err) {
            if (err instanceof RpcProtocolError) {
                throw err
            }
            const payload = err instanceof SpaceError
                ? err.toJSON()
                : { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) }
            return {
                content: [{ type: 'text', text: JSON.stringify({ error: payload }, null, 2) }],
                structuredContent: { error: payload },
                isError: true,
            }
        }
    }

    private async invokeTool (name: string, args: Record<string, unknown>): Promise<unknown> {
        switch (name) {
            case 'space_list':
                return this.backend.listSpaces()
            case 'space_create':
                return this.backend.createOrOpenAgentSpace({
                    name: optString(args, 'name'),
                    spaceId: optString(args, 'spaceId'),
                    color: optString(args, 'color'),
                    approvalMode: optApprovalMode(args, 'approvalMode'),
                })
            case 'space_select':
                return this.backend.selectSpace({ spaceId: reqString(args, 'spaceId') })
            case 'space_hand_off':
                return this.backend.handOffSpace({
                    spaceId: reqString(args, 'spaceId'),
                    reason: reqString(args, 'reason'),
                })
            case 'space_take_over':
                return this.backend.takeOverSpace({ spaceId: reqString(args, 'spaceId') })
            case 'space_finish':
                return this.backend.finishSpace({
                    spaceId: reqString(args, 'spaceId'),
                    keep: optStringArray(args, 'keep'),
                })
            case 'profile_list':
                return this.backend.listProfiles({
                    query: optString(args, 'query'),
                    type: optString(args, 'type'),
                })
            case 'tab_list':
                return this.backend.listTabs({
                    spaceId: optString(args, 'spaceId'),
                    includeUserSpaces: optBoolean(args, 'includeUserSpaces'),
                })
            case 'tab_open':
                return this.backend.openTab({
                    spaceId: reqString(args, 'spaceId'),
                    profileId: optString(args, 'profileId'),
                    profileName: optString(args, 'profileName'),
                    label: optString(args, 'label'),
                    waitReadyMs: optNumber(args, 'waitReadyMs'),
                })
            case 'tab_adopt':
                return this.backend.adoptTab({
                    spaceId: reqString(args, 'spaceId'),
                    tabId: reqString(args, 'tabId'),
                    label: optString(args, 'label'),
                })
            case 'tab_release':
                return this.backend.releaseTab({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                })
            case 'tab_close':
                return this.backend.closeTab({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                })
            case 'exec_command':
                return this.backend.execCommand({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    command: reqString(args, 'command'),
                    mode: optEnum(args, 'mode', ['sentinel', 'raw']),
                    timeoutMs: optNumber(args, 'timeoutMs'),
                    idleMs: optNumber(args, 'idleMs'),
                    maxChars: optNumber(args, 'maxChars'),
                    rawOutput: optBoolean(args, 'rawOutput'),
                })
            case 'send_input':
                return this.backend.sendInput({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    text: optString(args, 'text'),
                    pressEnter: optBoolean(args, 'pressEnter'),
                    signal: optEnum(args, 'signal', ['SIGINT', 'EOF', 'ESC']),
                })
            case 'read_buffer':
                return this.backend.readBuffer({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    tail: optNumber(args, 'tail'),
                    offset: optNumber(args, 'offset'),
                    limit: optNumber(args, 'limit'),
                })
            case 'wait_for_output':
                return this.backend.waitForOutput({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    pattern: optString(args, 'pattern'),
                    timeoutMs: optNumber(args, 'timeoutMs'),
                    idleMs: optNumber(args, 'idleMs'),
                    maxChars: optNumber(args, 'maxChars'),
                    rawOutput: optBoolean(args, 'rawOutput'),
                })
            case 'sftp_list':
                return this.backend.sftpList({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    path: reqString(args, 'path'),
                })
            case 'sftp_stat':
                return this.backend.sftpStat({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    path: reqString(args, 'path'),
                })
            case 'sftp_read':
                return this.backend.sftpRead({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    path: reqString(args, 'path'),
                    encoding: optEnum(args, 'encoding', ['utf8', 'base64']),
                    maxBytes: optNumber(args, 'maxBytes'),
                })
            case 'sftp_write':
                return this.backend.sftpWrite({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    path: reqString(args, 'path'),
                    content: reqString(args, 'content', true),
                    encoding: optEnum(args, 'encoding', ['utf8', 'base64']),
                })
            default:
                throw new RpcProtocolError(-32602, `Unknown tool: ${name}`, { tool: name })
        }
    }
}

class RpcProtocolError extends Error {
    constructor (readonly rpcCode: number, message: string, readonly data?: unknown) {
        super(message)
        this.name = 'RpcProtocolError'
    }
}

function reqString (args: Record<string, unknown>, key: string, allowEmpty = false): string {
    const val = args[key]
    if (typeof val !== 'string' || (!allowEmpty && !val.trim())) {
        throw new SpaceError('INVALID_PARAMS', `Parameter '${key}' must be a non-empty string`, { key })
    }
    return val
}

function optString (args: Record<string, unknown>, key: string): string | undefined {
    const val = args[key]
    if (val === undefined || val === null) {
        return undefined
    }
    if (typeof val !== 'string') {
        throw new SpaceError('INVALID_PARAMS', `Parameter '${key}' must be a string`, { key })
    }
    return val
}

function optNumber (args: Record<string, unknown>, key: string): number | undefined {
    const val = args[key]
    if (val === undefined || val === null) {
        return undefined
    }
    if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new SpaceError('INVALID_PARAMS', `Parameter '${key}' must be a finite number`, { key })
    }
    return val
}

function optBoolean (args: Record<string, unknown>, key: string): boolean | undefined {
    const val = args[key]
    if (val === undefined || val === null) {
        return undefined
    }
    if (typeof val !== 'boolean') {
        throw new SpaceError('INVALID_PARAMS', `Parameter '${key}' must be a boolean`, { key })
    }
    return val
}

function optStringArray (args: Record<string, unknown>, key: string): string[] | undefined {
    const val = args[key]
    if (val === undefined || val === null) {
        return undefined
    }
    if (!Array.isArray(val) || !val.every(item => typeof item === 'string')) {
        throw new SpaceError('INVALID_PARAMS', `Parameter '${key}' must be a string array`, { key })
    }
    return val
}

function optApprovalMode (args: Record<string, unknown>, key: string): ApprovalMode | undefined {
    return optEnum(args, key, ['auto', 'approve'])
}

function optEnum<T extends string> (args: Record<string, unknown>, key: string, allowed: readonly T[]): T | undefined {
    const val = args[key]
    if (val === undefined || val === null) {
        return undefined
    }
    if (typeof val !== 'string' || !allowed.includes(val as T)) {
        throw new SpaceError('INVALID_PARAMS', `Parameter '${key}' must be one of: ${allowed.join(', ')}`, { key, allowed })
    }
    return val as T
}
