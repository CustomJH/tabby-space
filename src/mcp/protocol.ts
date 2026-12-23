import {
    ApprovalMode,
    BufferReadResult,
    ExecCommandResult,
    ExecMode,
    ExecTimeoutAction,
    InputSignal,
    McpToolMode,
    PaneSnapshot,
    ProfileSummary,
    RunningCommandInfo,
    SessionEnvironmentInfo,
    SftpEntry,
    SftpTransferRecord,
    SftpTransferState,
    SpaceError,
    SpaceRecord,
    SplitPaneDirection,
    TabSnapshot,
} from '../types'
import {
    classifyToolCategory,
    MCP_ADAPTER_TOOL_DEFINITION,
    MCP_TOOL_CATEGORIES,
    MCP_TOOL_DEFINITIONS,
    McpToolDefinition,
    UNIFIED_ADAPTER_TOOL_NAME,
} from './toolDefinitions'

export {
    MCP_ADAPTER_TOOL_DEFINITION,
    MCP_TOOL_DEFINITIONS,
    McpToolDefinition,
    UNIFIED_ADAPTER_TOOL_NAME,
}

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
    quickConnect (params: {
        spaceId: string
        query: string
        label?: string
        waitReadyMs?: number
        signal?: AbortSignal
    }): Promise<{ tab: TabSnapshot }>

    listTabs (params?: { spaceId?: string, includeUserSpaces?: boolean }): Promise<{ tabs: TabSnapshot[] }>
    openTab (params: {
        spaceId: string
        profileId?: string
        profileName?: string
        label?: string
        waitReadyMs?: number
        signal?: AbortSignal
    }): Promise<{ tab: TabSnapshot }>
    adoptTab (params: { spaceId: string, tabId: string, label?: string }): Promise<{ tab: TabSnapshot }>
    releaseTab (params: { spaceId: string, tab: string }): Promise<{ tab: TabSnapshot }>
    closeTab (params: { spaceId: string, tab: string }): Promise<{ closed: boolean, tabId: string, label: string }>
    selectTab (params: { spaceId: string, tab: string, focusWindow?: boolean }): Promise<{ tab: TabSnapshot, windowFocused: boolean }>
    duplicateTab (params: { spaceId: string, tab: string, label?: string, waitReadyMs?: number }): Promise<{ tab: TabSnapshot }>
    renameTab (params: { spaceId: string, tab: string, title?: string, label?: string }): Promise<{ tab: TabSnapshot }>
    splitTab (params: {
        spaceId: string
        tab: string
        direction?: SplitPaneDirection
        paneIndex?: number
        waitReadyMs?: number
    }): Promise<{ tab: TabSnapshot, panes: PaneSnapshot[], newPaneIndex: number }>
    listPanes (params: { spaceId: string, tab: string }): Promise<{ tabId: string, label: string, panes: PaneSnapshot[] }>
    focusPane (params: { spaceId: string, tab: string, paneIndex: number }): Promise<{ tabId: string, label: string, focusedPaneIndex: number, panes: PaneSnapshot[] }>

    execCommand (params: {
        spaceId: string
        tab: string
        command: string
        mode?: ExecMode
        onTimeout?: ExecTimeoutAction
        background?: boolean
        paneIndex?: number
        timeoutMs?: number
        idleMs?: number
        maxChars?: number
        rawOutput?: boolean
        signal?: AbortSignal
    }): Promise<ExecCommandResult>
    sendInput (params: {
        spaceId: string
        tab: string
        text?: string
        pressEnter?: boolean
        signal?: InputSignal
        paneIndex?: number
    }): Promise<{ sent: boolean, bytes: number }>
    readBuffer (params: {
        spaceId: string
        tab: string
        tail?: number
        offset?: number
        limit?: number
        paneIndex?: number
    }): Promise<BufferReadResult>
    waitForOutput (params: {
        spaceId: string
        tab: string
        pattern?: string
        timeoutMs?: number
        idleMs?: number
        maxChars?: number
        rawOutput?: boolean
        paneIndex?: number
        signal?: AbortSignal
    }): Promise<{
        output: string
        matched: boolean
        timedOut: boolean
        truncated: boolean
        durationMs: number
    }>
    getCommandStatus (params: {
        spaceId: string
        tab?: string
        paneIndex?: number
    }): Promise<{ running: boolean, commands: RunningCommandInfo[] }>
    abortCommand (params: {
        spaceId: string
        tab: string
        paneIndex?: number
    }): Promise<{ aborted: boolean, wasRunning: boolean, signalSent: boolean, tabId: string, label: string, paneIndex: number }>
    reconnectSession (params: {
        spaceId: string
        tab: string
        paneIndex?: number
        waitReadyMs?: number
    }): Promise<{ reconnected: boolean, tab: TabSnapshot }>
    submitKeyboardInteractive (params: {
        spaceId: string
        tab: string
        responses?: string[]
        reject?: boolean
        paneIndex?: number
    }): Promise<{ submitted: boolean, rejected: boolean, responseCount: number }>
    getSessionEnvironment (params: {
        spaceId: string
        tab: string
        paneIndex?: number
    }): Promise<{ environment: SessionEnvironmentInfo }>

    sftpList (params: { spaceId: string, tab: string, path: string, paneIndex?: number }): Promise<{ path: string, entries: SftpEntry[] }>
    sftpStat (params: { spaceId: string, tab: string, path: string, paneIndex?: number }): Promise<{ entry: SftpEntry }>
    sftpRead (params: {
        spaceId: string
        tab: string
        path: string
        encoding?: 'utf8' | 'base64'
        maxBytes?: number
        paneIndex?: number
    }): Promise<{ path: string, encoding: 'utf8' | 'base64', size: number, truncated: boolean, content: string }>
    sftpWrite (params: {
        spaceId: string
        tab: string
        path: string
        content: string
        encoding?: 'utf8' | 'base64'
        paneIndex?: number
    }): Promise<{ path: string, bytesWritten: number }>
    sftpMkdir (params: { spaceId: string, tab: string, path: string, recursive?: boolean, paneIndex?: number }): Promise<{ path: string, created: string[] }>
    sftpDelete (params: { spaceId: string, tab: string, path: string, recursive?: boolean, paneIndex?: number }): Promise<{ path: string, deletedType: 'file' | 'directory', removedCount: number }>
    sftpRename (params: { spaceId: string, tab: string, sourcePath: string, destPath: string, paneIndex?: number }): Promise<{ sourcePath: string, destPath: string }>
    sftpChmod (params: { spaceId: string, tab: string, path: string, mode: string | number, paneIndex?: number }): Promise<{ path: string, mode: string }>
    sftpUpload (params: {
        spaceId: string
        tab: string
        localPath: string
        remotePath: string
        sync?: boolean
        maxBytes?: number
        paneIndex?: number
        signal?: AbortSignal
    }): Promise<{ transfer: SftpTransferRecord }>
    sftpDownload (params: {
        spaceId: string
        tab: string
        remotePath: string
        localPath: string
        sync?: boolean
        maxBytes?: number
        paneIndex?: number
        signal?: AbortSignal
    }): Promise<{ transfer: SftpTransferRecord }>
    sftpTransferStatus (params: { transferId: string }): Promise<{ transfer: SftpTransferRecord }>
    sftpTransferList (params?: { spaceId?: string, status?: SftpTransferState }): Promise<{ transfers: SftpTransferRecord[] }>
    sftpTransferCancel (params: { transferId: string }): Promise<{ transfer: SftpTransferRecord }>
}

const EXEC_MODES = ['sentinel', 'raw', 'powershell', 'cmd'] as const
const TIMEOUT_ACTIONS = ['keep', 'abort'] as const
const INPUT_SIGNALS = ['SIGINT', 'EOF', 'ESC', 'SIGTSTP'] as const
const SPLIT_DIRECTIONS = ['right', 'bottom', 'left', 'top'] as const
const TRANSFER_STATES = ['running', 'completed', 'failed', 'cancelled'] as const

export interface McpProtocolOptions {
    toolMode?: McpToolMode
}

export interface McpRequestContext {
    toolMode?: McpToolMode
    signal?: AbortSignal
}

export class McpProtocolHandler {
    private readonly serverInfo = {
        name: 'tabby-space',
        version: '0.3.5',
    }
    private toolMode: McpToolMode

    constructor (
        private readonly backend: McpToolBackend,
        options?: McpProtocolOptions,
    ) {
        this.toolMode = options?.toolMode === 'individual' ? 'individual' : 'adapter'
    }

    getToolMode (): McpToolMode {
        return this.toolMode
    }

    setToolMode (mode: McpToolMode): void {
        this.toolMode = mode === 'individual' ? 'individual' : 'adapter'
    }

    async handleRequest (message: unknown, context?: McpRequestContext): Promise<JsonRpcResponse | null> {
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
            const effectiveMode = context?.toolMode ?? this.toolMode
            const result = await this.dispatchMethod(req.method, req.params ?? {}, effectiveMode, context?.signal)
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

    private async dispatchMethod (
        method: string,
        params: Record<string, unknown>,
        toolMode: McpToolMode,
        signal?: AbortSignal,
    ): Promise<unknown> {
        switch (method) {
            case 'initialize': {
                const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
                const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
                    ? requested
                    : SUPPORTED_PROTOCOL_VERSIONS[0]
                const instructions = toolMode === 'adapter'
                    ? [
                        'tabby-space isolates AI terminal work into dedicated Agent Spaces separate from user spaces.',
                        'Call the single `tabby_space` adapter tool with `{ action, params }` (workflow: space_create -> tab_open or quick_connect -> exec_command / tab_split / sftp_* -> space_finish).',
                        'For commands taking longer than 55s (builds, training, servers), pass background=true to exec_command and monitor with wait_for_output or read_buffer.',
                        'Never call tab_adopt unless the user explicitly asked to share an open tab, and never call space_select or tab_select(focusWindow=true) unless the user asked to switch their visible Tabby window.',
                        'Call `{ action: "help", params: { action?: "<name>", category?: "space"|"profile"|"tab"|"terminal"|"sftp" } }` for full parameter schemas.',
                    ].join(' ')
                    : [
                        'tabby-space isolates AI terminal work into dedicated Agent Spaces separate from user spaces.',
                        'Workflow: call space_create -> tab_open or quick_connect -> exec_command / tab_split / sftp_* -> space_finish.',
                        'For commands taking longer than 55s (builds, training, servers), pass background=true to exec_command and monitor with wait_for_output or read_buffer.',
                        'Never call tab_adopt unless the user explicitly asked to share an open tab, and never call space_select or tab_select(focusWindow=true) unless the user asked to switch their visible Tabby window.',
                        'Use command_status and command_abort to monitor or stop commands, session_reconnect for dropped SSH tabs, ssh_keyboard_interactive for MFA prompts, and space_hand_off / space_take_over for manual user steps.',
                    ].join(' ')
                return {
                    protocolVersion,
                    capabilities: {
                        tools: { listChanged: true },
                    },
                    serverInfo: this.serverInfo,
                    instructions,
                }
            }
            case 'ping':
                return {}
            case 'tools/list':
                return {
                    tools: toolMode === 'adapter'
                        ? [MCP_ADAPTER_TOOL_DEFINITION]
                        : MCP_TOOL_DEFINITIONS,
                }
            case 'tools/call':
                return this.handleToolCall(params, signal)
            case 'resources/list':
                return { resources: [] }
            case 'prompts/list':
                return { prompts: [] }
            default:
                throw new RpcProtocolError(-32601, `Method not found: ${method}`)
        }
    }

    private async handleToolCall (params: Record<string, unknown>, signal?: AbortSignal): Promise<{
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
            const data = name === UNIFIED_ADAPTER_TOOL_NAME
                ? await this.invokeAdapterTool(args, signal)
                : await this.invokeTool(name, args, signal)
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

    private async invokeAdapterTool (args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
        const action = reqString(args, 'action').trim()
        const forwarded = extractAdapterParams(args)
        if (action === 'help') {
            return describeAdapterActions(forwarded)
        }
        if (action === UNIFIED_ADAPTER_TOOL_NAME) {
            throw new SpaceError('INVALID_PARAMS', `Nested '${UNIFIED_ADAPTER_TOOL_NAME}' action is not allowed`, { action })
        }
        try {
            return await this.invokeTool(action, forwarded, signal)
        } catch (err) {
            if (err instanceof RpcProtocolError && err.rpcCode === -32602) {
                throw new SpaceError(
                    'INVALID_PARAMS',
                    `Unknown ${UNIFIED_ADAPTER_TOOL_NAME} action '${action}'. Call action="help" to inspect valid actions.`,
                    { action },
                )
            }
            throw err
        }
    }

    private async invokeTool (name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
        if (name.startsWith('space_') || name === 'profile_list' || name === 'quick_connect') {
            return this.invokeSpaceOrProfileTool(name, args, signal)
        }
        if (name.startsWith('tab_') || name.startsWith('pane_')) {
            return this.invokeTabOrPaneTool(name, args, signal)
        }
        if (name.startsWith('sftp_transfer_') || name === 'sftp_upload' || name === 'sftp_download') {
            return this.invokeSftpTransferTool(name, args, signal)
        }
        if (name.startsWith('sftp_')) {
            return this.invokeSftpFileTool(name, args)
        }
        return this.invokeTerminalTool(name, args, signal)
    }

    private async invokeSpaceOrProfileTool (name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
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
            case 'quick_connect':
                return this.backend.quickConnect({
                    spaceId: reqString(args, 'spaceId'),
                    query: reqString(args, 'query'),
                    label: optString(args, 'label'),
                    waitReadyMs: optNumber(args, 'waitReadyMs'),
                    signal,
                })
            default:
                throw new RpcProtocolError(-32602, `Unknown tool: ${name}`, { tool: name })
        }
    }

    private async invokeTabOrPaneTool (name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
        switch (name) {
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
                    signal,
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
            case 'tab_select':
                return this.backend.selectTab({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    focusWindow: optBoolean(args, 'focusWindow'),
                })
            case 'tab_duplicate':
                return this.backend.duplicateTab({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    label: optString(args, 'label'),
                    waitReadyMs: optNumber(args, 'waitReadyMs'),
                })
            case 'tab_rename':
                return this.backend.renameTab({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    title: optString(args, 'title'),
                    label: optString(args, 'label'),
                })
            case 'tab_split':
                return this.backend.splitTab({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    direction: optEnum(args, 'direction', SPLIT_DIRECTIONS),
                    paneIndex: optNonNegInt(args, 'paneIndex'),
                    waitReadyMs: optNumber(args, 'waitReadyMs'),
                })
            case 'pane_list':
                return this.backend.listPanes({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                })
            case 'pane_focus':
                return this.backend.focusPane({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    paneIndex: reqNonNegInt(args, 'paneIndex'),
                })
            default:
                throw new RpcProtocolError(-32602, `Unknown tool: ${name}`, { tool: name })
        }
    }

    private async invokeTerminalTool (name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
        switch (name) {
            case 'exec_command':
                return this.backend.execCommand({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    command: reqString(args, 'command'),
                    mode: optEnum(args, 'mode', EXEC_MODES),
                    onTimeout: optEnum(args, 'onTimeout', TIMEOUT_ACTIONS),
                    background: optBoolean(args, 'background'),
                    paneIndex: optNonNegInt(args, 'paneIndex'),
                    timeoutMs: optNumber(args, 'timeoutMs'),
                    idleMs: optNumber(args, 'idleMs'),
                    maxChars: optNumber(args, 'maxChars'),
                    rawOutput: optBoolean(args, 'rawOutput'),
                    signal,
                })
            case 'send_input':
                return this.backend.sendInput({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    text: optString(args, 'text'),
                    pressEnter: optBoolean(args, 'pressEnter'),
                    signal: optEnum(args, 'signal', INPUT_SIGNALS),
                    paneIndex: optNonNegInt(args, 'paneIndex'),
                })
            case 'read_buffer':
                return this.backend.readBuffer({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    tail: optNumber(args, 'tail'),
                    offset: optNumber(args, 'offset'),
                    limit: optNumber(args, 'limit'),
                    paneIndex: optNonNegInt(args, 'paneIndex'),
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
                    paneIndex: optNonNegInt(args, 'paneIndex'),
                    signal,
                })
            case 'command_status':
                return this.backend.getCommandStatus({
                    spaceId: reqString(args, 'spaceId'),
                    tab: optString(args, 'tab'),
                    paneIndex: optNonNegInt(args, 'paneIndex'),
                })
            case 'command_abort':
                return this.backend.abortCommand({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    paneIndex: optNonNegInt(args, 'paneIndex'),
                })
            case 'session_reconnect':
                return this.backend.reconnectSession({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    paneIndex: optNonNegInt(args, 'paneIndex'),
                    waitReadyMs: optNumber(args, 'waitReadyMs'),
                })
            case 'ssh_keyboard_interactive':
                return this.backend.submitKeyboardInteractive({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    responses: optStringArray(args, 'responses'),
                    reject: optBoolean(args, 'reject'),
                    paneIndex: optNonNegInt(args, 'paneIndex'),
                })
            case 'session_environment':
                return this.backend.getSessionEnvironment({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    paneIndex: optNonNegInt(args, 'paneIndex'),
                })
            default:
                throw new RpcProtocolError(-32602, `Unknown tool: ${name}`, { tool: name })
        }
    }

    private async invokeSftpFileTool (name: string, args: Record<string, unknown>): Promise<unknown> {
        switch (name) {
            case 'sftp_list':
                return this.backend.sftpList({ ...sftpBase(args), path: reqString(args, 'path') })
            case 'sftp_stat':
                return this.backend.sftpStat({ ...sftpBase(args), path: reqString(args, 'path') })
            case 'sftp_read':
                return this.backend.sftpRead({
                    ...sftpBase(args),
                    path: reqString(args, 'path'),
                    encoding: optEnum(args, 'encoding', ['utf8', 'base64']),
                    maxBytes: optNumber(args, 'maxBytes'),
                })
            case 'sftp_write':
                return this.backend.sftpWrite({
                    ...sftpBase(args),
                    path: reqString(args, 'path'),
                    content: reqString(args, 'content', true),
                    encoding: optEnum(args, 'encoding', ['utf8', 'base64']),
                })
            case 'sftp_mkdir':
                return this.backend.sftpMkdir({ ...sftpBase(args), path: reqString(args, 'path'), recursive: optBoolean(args, 'recursive') })
            case 'sftp_delete':
                return this.backend.sftpDelete({ ...sftpBase(args), path: reqString(args, 'path'), recursive: optBoolean(args, 'recursive') })
            case 'sftp_rename':
                return this.backend.sftpRename({ ...sftpBase(args), sourcePath: reqString(args, 'sourcePath'), destPath: reqString(args, 'destPath') })
            case 'sftp_chmod':
                return this.backend.sftpChmod({ ...sftpBase(args), path: reqString(args, 'path'), mode: reqString(args, 'mode') })
            default:
                throw new RpcProtocolError(-32602, `Unknown tool: ${name}`, { tool: name })
        }
    }

    private async invokeSftpTransferTool (name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
        switch (name) {
            case 'sftp_upload':
                return this.backend.sftpUpload({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    localPath: reqString(args, 'localPath'),
                    remotePath: reqString(args, 'remotePath'),
                    sync: optBoolean(args, 'sync'),
                    maxBytes: optNumber(args, 'maxBytes'),
                    paneIndex: optNonNegInt(args, 'paneIndex'),
                    signal,
                })
            case 'sftp_download':
                return this.backend.sftpDownload({
                    spaceId: reqString(args, 'spaceId'),
                    tab: reqString(args, 'tab'),
                    remotePath: reqString(args, 'remotePath'),
                    localPath: reqString(args, 'localPath'),
                    sync: optBoolean(args, 'sync'),
                    maxBytes: optNumber(args, 'maxBytes'),
                    paneIndex: optNonNegInt(args, 'paneIndex'),
                    signal,
                })
            case 'sftp_transfer_status':
                return this.backend.sftpTransferStatus({ transferId: reqString(args, 'transferId') })
            case 'sftp_transfer_list':
                return this.backend.sftpTransferList({
                    spaceId: optString(args, 'spaceId'),
                    status: optEnum(args, 'status', TRANSFER_STATES),
                })
            case 'sftp_transfer_cancel':
                return this.backend.sftpTransferCancel({ transferId: reqString(args, 'transferId') })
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

function extractAdapterParams (args: Record<string, unknown>): Record<string, unknown> {
    const flat: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(args)) {
        if (key !== 'action' && key !== 'params') {
            flat[key] = value
        }
    }
    if (args.params !== undefined && args.params !== null) {
        if (typeof args.params !== 'object' || Array.isArray(args.params)) {
            throw new SpaceError('INVALID_PARAMS', "Parameter 'params' must be a JSON object", { key: 'params' })
        }
        return { ...flat, ...(args.params as Record<string, unknown>) }
    }
    return flat
}

function describeAdapterActions (params: Record<string, unknown>): unknown {
    const actionFilter = optString(params, 'action')?.trim()
    if (actionFilter) {
        const match = MCP_TOOL_DEFINITIONS.find(def => def.name === actionFilter)
        if (!match) {
            throw new SpaceError('INVALID_PARAMS', `Unknown action '${actionFilter}'`, { action: actionFilter })
        }
        return {
            tool: UNIFIED_ADAPTER_TOOL_NAME,
            action: match.name,
            category: classifyToolCategory(match.name),
            description: match.description,
            inputSchema: match.inputSchema,
        }
    }
    const categoryFilter = optEnum(params, 'category', MCP_TOOL_CATEGORIES)
    const filtered = categoryFilter
        ? MCP_TOOL_DEFINITIONS.filter(def => classifyToolCategory(def.name) === categoryFilter)
        : MCP_TOOL_DEFINITIONS
    return {
        tool: UNIFIED_ADAPTER_TOOL_NAME,
        category: categoryFilter ?? 'all',
        totalActions: filtered.length,
        actions: filtered.map(def => ({
            action: def.name,
            category: classifyToolCategory(def.name),
            description: def.description,
            inputSchema: def.inputSchema,
        })),
    }
}

function sftpBase (args: Record<string, unknown>): { spaceId: string, tab: string, paneIndex: number | undefined } {
    return {
        spaceId: reqString(args, 'spaceId'),
        tab: reqString(args, 'tab'),
        paneIndex: optNonNegInt(args, 'paneIndex'),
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

function reqNonNegInt (args: Record<string, unknown>, key: string): number {
    const val = args[key]
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0) {
        throw new SpaceError('INVALID_PARAMS', `Parameter '${key}' must be a non-negative integer`, { key })
    }
    return val
}

function optNonNegInt (args: Record<string, unknown>, key: string): number | undefined {
    const val = args[key]
    if (val === undefined || val === null) {
        return undefined
    }
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0) {
        throw new SpaceError('INVALID_PARAMS', `Parameter '${key}' must be a non-negative integer`, { key })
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
