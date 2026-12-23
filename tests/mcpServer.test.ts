import assert from 'node:assert/strict'
import * as http from 'node:http'
import test from 'node:test'
import { SpaceManager } from '../src/core/spaceManager'
import { isAllowedLoopbackHost, isAllowedLoopbackOrigin, McpHttpServer } from '../src/mcp/httpServer'
import { McpProtocolHandler, McpToolBackend } from '../src/mcp/protocol'
import {
    ExecMode,
    ExecTimeoutAction,
    InputSignal,
    PaneSnapshot,
    parseMcpPort,
    RunningCommandInfo,
    SessionEnvironmentInfo,
    SftpTransferRecord,
    SftpTransferState,
    SpaceError,
    SplitPaneDirection,
    TabSnapshot,
} from '../src/types'

class MockMcpBackend implements McpToolBackend {
    private readonly spaceManager = new SpaceManager()
    private readonly files = new Map<string, Buffer>([['/etc/demo.conf', Buffer.from('port=14232\n', 'utf8')]])
    private readonly dirs = new Set<string>(['/', '/etc'])
    private readonly titles = new Map<string, string>()
    private readonly paneCounts = new Map<string, number>()
    private readonly focusedPane = new Map<string, number>()
    private readonly transfers = new Map<string, SftpTransferRecord>()
    private openSeq = 0
    private transferSeq = 0

    private makePanes (tabId: string): PaneSnapshot[] {
        const count = this.paneCounts.get(tabId) ?? 1
        const focused = this.focusedPane.get(tabId) ?? 0
        return Array.from({ length: count }, (_, idx) => ({
            paneIndex: idx,
            title: `pane-${idx}`,
            kind: 'ssh' as const,
            isFocused: idx === focused,
            terminalReady: true,
            isSessionClosed: false,
            canReconnect: true,
            hasSshSession: true,
            commandRunning: false,
        }))
    }

    private makeSnapshot (tabId: string): TabSnapshot {
        const meta = this.spaceManager.getTab(tabId)!
        return {
            tabId: meta.tabId,
            label: meta.label,
            spaceId: meta.spaceId,
            origin: meta.origin,
            adopted: Boolean(meta.adoptedFromSpaceId),
            title: this.titles.get(tabId) ?? `ssh-${meta.label}`,
            kind: 'ssh',
            isActive: false,
            profileId: 'prof-ssh-1',
            profileName: 'prod-web',
            hasSshSession: true,
            paneCount: this.paneCounts.get(tabId) ?? 1,
            focusedPaneIndex: this.focusedPane.get(tabId) ?? 0,
            terminalReady: true,
            isSessionClosed: false,
            canReconnect: true,
            reconnectOffered: false,
            keyboardInteractivePending: false,
            keyboardInteractivePrompts: null,
            commandRunning: false,
        }
    }

    async listSpaces () {
        return {
            activeSpaceId: this.spaceManager.getActiveSpaceId(),
            globalApprovalMode: 'auto' as const,
            spaces: this.spaceManager.listSpaces().map(s => ({
                ...s,
                tabCount: this.spaceManager.getTabsInSpace(s.id).length,
                effectiveApprovalMode: s.approvalOverride ?? ('auto' as const),
            })),
        }
    }

    async createOrOpenAgentSpace (params: { name?: string, spaceId?: string, approvalMode?: 'auto' | 'approve' }) {
        if (params.spaceId) {
            const s = this.spaceManager.getSpace(params.spaceId)
            if (!s) {
                throw new SpaceError('SPACE_NOT_FOUND', 'not found')
            }
            return { space: s, created: false, tabs: this.spaceManager.getTabsInSpace(s.id).map(t => this.makeSnapshot(t.tabId)) }
        }
        const created = this.spaceManager.createAgentSpace(params.name ?? 'Goal', { approvalOverride: params.approvalMode ?? null })
        return { space: created, created: true, tabs: [] }
    }

    async selectSpace ({ spaceId }: { spaceId: string }) {
        const space = this.spaceManager.selectSpace(spaceId)
        return { activeSpaceId: space.id, space }
    }

    async handOffSpace ({ spaceId, reason }: { spaceId: string, reason: string }) {
        return { space: this.spaceManager.handOffToUser(spaceId, reason) }
    }

    async takeOverSpace ({ spaceId }: { spaceId: string }) {
        const space = this.spaceManager.claimOrTakeOverByAgent(spaceId)
        return { space, tabs: this.spaceManager.getTabsInSpace(space.id).map(t => this.makeSnapshot(t.tabId)) }
    }

    async finishSpace ({ spaceId, keep }: { spaceId: string, keep?: string[] }) {
        const plan = this.spaceManager.planFinishAgentSpace(spaceId, keep ?? [])
        for (const id of plan.closedTabIds) {
            this.spaceManager.unregisterTab(id)
        }
        return plan
    }

    async listProfiles () {
        return {
            profiles: [{ id: 'prof-ssh-1', name: 'prod-web', type: 'ssh', group: 'Prod', description: '10.0.0.10', host: '10.0.0.10', port: 22, user: 'ops' }],
        }
    }

    async quickConnect ({ spaceId, query, label }: { spaceId: string, query: string, label?: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        const tabId = `mock-tab-${++this.openSeq}`
        this.spaceManager.registerTab(tabId, { spaceId, origin: 'agent', label })
        this.titles.set(tabId, `qc:${query}`)
        return { tab: this.makeSnapshot(tabId) }
    }

    async listTabs ({ spaceId }: { spaceId?: string }) {
        const tabs = spaceId ? this.spaceManager.getTabsInSpace(spaceId) : []
        return { tabs: tabs.map(t => this.makeSnapshot(t.tabId)) }
    }

    async openTab ({ spaceId, label }: { spaceId: string, label?: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        const tabId = `mock-tab-${++this.openSeq}`
        this.spaceManager.registerTab(tabId, { spaceId, origin: 'agent', label })
        return { tab: this.makeSnapshot(tabId) }
    }

    async adoptTab ({ spaceId, tabId, label }: { spaceId: string, tabId: string, label?: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.adoptTabIntoAgentSpace(tabId, spaceId, label)
        return { tab: this.makeSnapshot(tabId) }
    }

    async releaseTab ({ spaceId, tab }: { spaceId: string, tab: string }) {
        const moved = this.spaceManager.releaseTabFromAgentSpace(spaceId, tab)
        return { tab: this.makeSnapshot(moved.tabId) }
    }

    async closeTab ({ spaceId, tab }: { spaceId: string, tab: string }) {
        const target = this.spaceManager.assertCanCloseTabByAgent(spaceId, tab)
        this.spaceManager.unregisterTab(target.tabId)
        return { closed: true, tabId: target.tabId, label: target.label }
    }

    async selectTab ({ spaceId, tab, focusWindow }: { spaceId: string, tab: string, focusWindow?: boolean }) {
        this.spaceManager.assertAgentControl(spaceId)
        const target = this.spaceManager.resolveTabInSpace(spaceId, tab)
        this.spaceManager.setLastActiveTab(spaceId, target.tabId)
        return { tab: this.makeSnapshot(target.tabId), windowFocused: Boolean(focusWindow) }
    }

    async duplicateTab ({ spaceId, tab, label }: { spaceId: string, tab: string, label?: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        const tabId = `mock-tab-${++this.openSeq}`
        this.spaceManager.registerTab(tabId, { spaceId, origin: 'agent', label })
        return { tab: this.makeSnapshot(tabId) }
    }

    async renameTab ({ spaceId, tab, title, label }: { spaceId: string, tab: string, title?: string, label?: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        let target = this.spaceManager.resolveTabInSpace(spaceId, tab)
        if (label !== undefined) {
            target = this.spaceManager.renameTabLabel(spaceId, target.tabId, label)
        }
        if (title !== undefined) {
            this.titles.set(target.tabId, title)
        }
        return { tab: this.makeSnapshot(target.tabId) }
    }

    async splitTab ({ spaceId, tab }: { spaceId: string, tab: string, direction?: SplitPaneDirection }) {
        this.spaceManager.assertAgentControl(spaceId)
        const target = this.spaceManager.resolveTabInSpace(spaceId, tab)
        const nextCount = (this.paneCounts.get(target.tabId) ?? 1) + 1
        this.paneCounts.set(target.tabId, nextCount)
        this.focusedPane.set(target.tabId, nextCount - 1)
        return { tab: this.makeSnapshot(target.tabId), panes: this.makePanes(target.tabId), newPaneIndex: nextCount - 1 }
    }

    async listPanes ({ spaceId, tab }: { spaceId: string, tab: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        const target = this.spaceManager.resolveTabInSpace(spaceId, tab)
        return { tabId: target.tabId, label: target.label, panes: this.makePanes(target.tabId) }
    }

    async focusPane ({ spaceId, tab, paneIndex }: { spaceId: string, tab: string, paneIndex: number }) {
        this.spaceManager.assertAgentControl(spaceId)
        const target = this.spaceManager.resolveTabInSpace(spaceId, tab)
        this.focusedPane.set(target.tabId, paneIndex)
        return { tabId: target.tabId, label: target.label, focusedPaneIndex: paneIndex, panes: this.makePanes(target.tabId) }
    }

    async execCommand ({ spaceId, tab, command, mode, onTimeout, paneIndex }: {
        spaceId: string
        tab: string
        command: string
        mode?: ExecMode
        onTimeout?: ExecTimeoutAction
        paneIndex?: number
    }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        const suffix = paneIndex !== undefined ? `@p${paneIndex}` : ''
        return {
            output: `ran:${command}${suffix}`,
            exitCode: 0,
            timedOut: false,
            abortedOnTimeout: onTimeout === 'abort' ? false : undefined,
            truncated: false,
            durationMs: 5,
            mode: mode ?? 'sentinel',
        }
    }

    async sendInput ({ spaceId, tab, text }: { spaceId: string, tab: string, text?: string, signal?: InputSignal }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        return { sent: true, bytes: (text ?? '').length }
    }

    async readBuffer ({ spaceId, tab }: { spaceId: string, tab: string }) {
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        return { lines: ['ok'], totalLines: 1, startLine: 0, endLine: 1, hasMore: false, alternateScreen: false, cursorY: 0 }
    }

    async waitForOutput ({ spaceId, tab }: { spaceId: string, tab: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        return { output: 'done', matched: true, timedOut: false, truncated: false, durationMs: 1 }
    }

    async getCommandStatus ({ spaceId, tab }: { spaceId: string, tab?: string }): Promise<{ running: boolean, commands: RunningCommandInfo[] }> {
        this.spaceManager.assertAgentControl(spaceId)
        if (tab) {
            this.spaceManager.resolveTabInSpace(spaceId, tab)
        }
        return { running: false, commands: [] }
    }

    async abortCommand ({ spaceId, tab, paneIndex = 0 }: { spaceId: string, tab: string, paneIndex?: number }) {
        this.spaceManager.assertAgentControl(spaceId)
        const target = this.spaceManager.resolveTabInSpace(spaceId, tab)
        return { aborted: true, wasRunning: false, signalSent: true, tabId: target.tabId, label: target.label, paneIndex }
    }

    async reconnectSession ({ spaceId, tab }: { spaceId: string, tab: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        const target = this.spaceManager.resolveTabInSpace(spaceId, tab)
        return { reconnected: true, tab: this.makeSnapshot(target.tabId) }
    }

    async submitKeyboardInteractive ({ spaceId, tab, responses, reject }: { spaceId: string, tab: string, responses?: string[], reject?: boolean }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        return { submitted: !reject, rejected: Boolean(reject), responseCount: reject ? 0 : (responses?.length ?? 0) }
    }

    async getSessionEnvironment ({ spaceId, tab, paneIndex = 0 }: { spaceId: string, tab: string, paneIndex?: number }): Promise<{ environment: SessionEnvironmentInfo }> {
        this.spaceManager.assertAgentControl(spaceId)
        const target = this.spaceManager.resolveTabInSpace(spaceId, tab)
        return {
            environment: {
                tabId: target.tabId,
                label: target.label,
                paneIndex,
                kind: 'ssh',
                title: `ssh-${target.label}`,
                profileId: 'prof-ssh-1',
                profileName: 'prod-web',
                profileType: 'ssh',
                cwd: '/srv/app',
                processName: 'zsh',
                cols: 120,
                rows: 40,
                alternateScreen: false,
                terminalReady: true,
                isSessionClosed: false,
                canReconnect: true,
                reconnectOffered: false,
                sshConnected: true,
                sshHost: '10.0.0.10',
                sshPort: 22,
                sshUser: 'ops',
                forwardedPorts: [],
                keyboardInteractivePending: false,
                keyboardInteractivePrompts: null,
            },
        }
    }

    async sftpList ({ spaceId, tab, path }: { spaceId: string, tab: string, path: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        return { path, entries: [] }
    }

    async sftpStat ({ spaceId, tab, path }: { spaceId: string, tab: string, path: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        return { entry: { name: 'demo.conf', fullPath: path, isDirectory: false, isSymlink: false, size: 11, mode: 0o644, modified: null } }
    }

    async sftpRead ({ spaceId, tab, path, encoding = 'utf8' }: { spaceId: string, tab: string, path: string, encoding?: 'utf8' | 'base64' }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        const content = this.files.get(path) ?? Buffer.alloc(0)
        return { path, encoding, size: content.length, truncated: false, content: content.toString(encoding) }
    }

    async sftpWrite ({ spaceId, tab, path, content, encoding = 'utf8' }: { spaceId: string, tab: string, path: string, content: string, encoding?: 'utf8' | 'base64' }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        const buf = Buffer.from(content, encoding)
        this.files.set(path, buf)
        return { path, bytesWritten: buf.length }
    }

    async sftpMkdir ({ spaceId, tab, path }: { spaceId: string, tab: string, path: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        this.dirs.add(path)
        return { path, created: [path] }
    }

    async sftpDelete ({ spaceId, tab, path }: { spaceId: string, tab: string, path: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        const wasDir = this.dirs.delete(path)
        this.files.delete(path)
        return { path, deletedType: wasDir ? 'directory' as const : 'file' as const, removedCount: 1 }
    }

    async sftpRename ({ spaceId, tab, sourcePath, destPath }: { spaceId: string, tab: string, sourcePath: string, destPath: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        const existing = this.files.get(sourcePath)
        if (existing) {
            this.files.delete(sourcePath)
            this.files.set(destPath, existing)
        }
        return { sourcePath, destPath }
    }

    async sftpChmod ({ spaceId, tab, path, mode }: { spaceId: string, tab: string, path: string, mode: string | number }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        return { path, mode: String(mode) }
    }

    async sftpUpload ({ spaceId, tab, localPath, remotePath, sync = true }: { spaceId: string, tab: string, localPath: string, remotePath: string, sync?: boolean }) {
        this.spaceManager.assertAgentControl(spaceId)
        const target = this.spaceManager.resolveTabInSpace(spaceId, tab)
        const record: SftpTransferRecord = {
            transferId: `xfer-${++this.transferSeq}`,
            spaceId,
            tabId: target.tabId,
            label: target.label,
            direction: 'upload',
            localPath,
            remotePath,
            state: sync ? 'completed' : 'running',
            bytesTransferred: sync ? 128 : 0,
            totalBytes: 128,
            percent: sync ? 100 : 0,
            startedAt: Date.now(),
            completedAt: sync ? Date.now() : null,
            error: null,
        }
        this.transfers.set(record.transferId, record)
        return { transfer: record }
    }

    async sftpDownload ({ spaceId, tab, remotePath, localPath, sync = true }: { spaceId: string, tab: string, remotePath: string, localPath: string, sync?: boolean }) {
        this.spaceManager.assertAgentControl(spaceId)
        const target = this.spaceManager.resolveTabInSpace(spaceId, tab)
        const record: SftpTransferRecord = {
            transferId: `xfer-${++this.transferSeq}`,
            spaceId,
            tabId: target.tabId,
            label: target.label,
            direction: 'download',
            localPath,
            remotePath,
            state: sync ? 'completed' : 'running',
            bytesTransferred: sync ? 64 : 0,
            totalBytes: 64,
            percent: sync ? 100 : 0,
            startedAt: Date.now(),
            completedAt: sync ? Date.now() : null,
            error: null,
        }
        this.transfers.set(record.transferId, record)
        return { transfer: record }
    }

    async sftpTransferStatus ({ transferId }: { transferId: string }) {
        const transfer = this.transfers.get(transferId)
        if (!transfer) {
            throw new SpaceError('TRANSFER_NOT_FOUND', 'missing')
        }
        return { transfer }
    }

    async sftpTransferList (params?: { spaceId?: string, status?: SftpTransferState }) {
        const list = Array.from(this.transfers.values()).filter(t => {
            if (params?.spaceId && t.spaceId !== params.spaceId) {
                return false
            }
            if (params?.status && t.state !== params.status) {
                return false
            }
            return true
        })
        return { transfers: list }
    }

    async sftpTransferCancel ({ transferId }: { transferId: string }) {
        const transfer = this.transfers.get(transferId)
        if (!transfer) {
            throw new SpaceError('TRANSFER_NOT_FOUND', 'missing')
        }
        transfer.state = 'cancelled'
        return { transfer }
    }
}

function createMockBackend (): McpToolBackend {
    return new MockMcpBackend()
}

async function rpcPost (url: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json, text/event-stream',
            ...headers,
        },
        body: JSON.stringify(body),
    })
}

test('McpHttpServer serves Streamable HTTP lifecycle, auth, Origin guard, and port collision detection', async (t) => {
    const protocol = new McpProtocolHandler(createMockBackend())
    const server = new McpHttpServer(protocol, {
        port: 0,
        enableLegacySse: true,
        authToken: 'secret-test-token',
    })
    const status = await server.start()
    t.after(async () => {
        await server.stop()
    })

    assert.equal(status.state, 'running')
    assert.ok(status.port > 0)
    const baseUrl = `http://127.0.0.1:${status.port}`
    const authHeaders = { Authorization: 'Bearer secret-test-token' }

    // 1) Unauthenticated /health hides internal telemetry when Bearer auth is enabled; authenticated /health returns full status.
    const healthRes = await fetch(`${baseUrl}/health`)
    assert.equal(healthRes.status, 200)
    const unauthHealth = await healthRes.json() as Record<string, unknown>
    assert.deepEqual(unauthHealth, { ok: true, name: 'tabby-space', authRequired: true })
    assert.equal('version' in unauthHealth, false)
    assert.equal('toolMode' in unauthHealth, false)
    assert.equal('recommendedEndpoint' in unauthHealth, false)
    assert.equal('mcpUrl' in unauthHealth, false)
    assert.equal('sseUrl' in unauthHealth, false)
    assert.equal('activeSessions' in unauthHealth, false)
    assert.equal('error' in unauthHealth, false)

    const authHealthRes = await fetch(`${baseUrl}/health`, { headers: authHeaders })
    assert.equal(authHealthRes.status, 200)
    const health = await authHealthRes.json() as {
        ok: boolean
        name: string
        authRequired: boolean
        version: string
        transport: string
        recommendedEndpoint: string
        toolMode: string
        activeSessions: number
    }
    assert.equal(health.ok, true)
    assert.equal(health.name, 'tabby-space')
    assert.equal(health.authRequired, true)
    assert.equal(health.version, '0.3.6')
    assert.equal(health.transport, 'streamable-http')
    assert.equal(health.recommendedEndpoint, `${baseUrl}/space`)
    assert.equal(health.toolMode, 'adapter')
    assert.equal(typeof health.activeSessions, 'number')

    // 1b) Strict Accept: text/event-stream POST /space client receives SSE-framed Streamable HTTP response
    const ssePostRes = await fetch(`${baseUrl}/space`, {
        method: 'POST',
        headers: {
            ...authHeaders,
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'ping' }),
    })
    assert.equal(ssePostRes.status, 200)
    assert.match(ssePostRes.headers.get('content-type') ?? '', /text\/event-stream/)
    const ssePostText = await ssePostRes.text()
    assert.match(ssePostText, /event: message\ndata: \{"jsonrpc":"2\.0","id":99,"result":\{\}\}/)

    // 1c) Backwards-compatible /mcp alias continues serving Streamable HTTP clients seamlessly
    const legacyAliasRes = await rpcPost(`${baseUrl}/mcp`, { jsonrpc: '2.0', id: 98, method: 'ping' }, authHeaders)
    assert.equal(legacyAliasRes.status, 200)
    assert.deepEqual(await legacyAliasRes.json(), { jsonrpc: '2.0', id: 98, result: {} })

    // 2) DNS-rebinding Origin guard rejects non-loopback Origin
    const evilRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 1, method: 'ping' }, {
        ...authHeaders,
        Origin: 'https://evil.example',
    })
    assert.equal(evilRes.status, 403)

    // 3) Missing or wrong Bearer token rejected with 401
    const unauthRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 1, method: 'ping' })
    assert.equal(unauthRes.status, 401)

    // 4) Streamable HTTP initialize + session header + notification 202
    const initRes = await rpcPost(`${baseUrl}/space`, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
    }, authHeaders)
    assert.equal(initRes.status, 200)
    const sessionId = initRes.headers.get('mcp-session-id')
    assert.ok(sessionId)
    const initJson = await initRes.json() as { result: { serverInfo: { name: string, version: string } } }
    assert.equal(initJson.result.serverInfo.name, 'tabby-space')
    assert.equal(initJson.result.serverInfo.version, '0.3.6')

    const notifyRes = await rpcPost(`${baseUrl}/space`, {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
    }, { ...authHeaders, 'Mcp-Session-Id': sessionId })
    assert.equal(notifyRes.status, 202)

    // 5) Full tool workflow: space_create -> tab_open -> exec_command -> hand_off -> blocked -> take_over -> sftp -> finish
    const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
        const res = await rpcPost(`${baseUrl}/space`, {
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name, arguments: args },
        }, { ...authHeaders, 'Mcp-Session-Id': sessionId })
        assert.equal(res.status, 200)
        return (await res.json()) as { result: { isError?: boolean, structuredContent: any } }
    }

    // Default adapter mode exposes 1 unified tool (`tabby_space`); ?tools=individual exposes all 41 tools.
    const listAdapterRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, authHeaders)
    const adapterToolsJson = await listAdapterRes.json() as { result: { tools: Array<{ name: string, description: string }> } }
    assert.equal(adapterToolsJson.result.tools.length, 1)
    assert.equal(adapterToolsJson.result.tools[0].name, 'tabby_space')
    assert.match(adapterToolsJson.result.tools[0].description, /Never call tab_adopt unless the user explicitly asked/i)
    assert.match(adapterToolsJson.result.tools[0].description, /Never call space_select/i)

    const listIndividualRes = await rpcPost(`${baseUrl}/space?tools=individual`, { jsonrpc: '2.0', id: 201, method: 'tools/list' }, authHeaders)
    const toolsJson = await listIndividualRes.json() as { result: { tools: Array<{ name: string }> } }
    assert.equal(toolsJson.result.tools.length, 41)
    assert.equal(new Set(toolsJson.result.tools.map(tool => tool.name)).size, 41)

    // Invoke via single unified `tabby_space` adapter (both nested params and flat arguments) + `help`.
    const adapterHelp = await callTool(202, 'tabby_space', { action: 'help', params: { action: 'exec_command' } })
    assert.equal(adapterHelp.result.isError, undefined)
    assert.equal(adapterHelp.result.structuredContent.action, 'exec_command')
    assert.equal(adapterHelp.result.structuredContent.category, 'terminal')

    const adapterCreated = await callTool(203, 'tabby_space', { action: 'space_create', params: {}, name: 'Adapter Space' })
    assert.equal(adapterCreated.result.isError, undefined)
    const adapterSpaceId = adapterCreated.result.structuredContent.space.id as string

    const adapterFlat = await callTool(204, 'tabby_space', { action: 'space_finish', spaceId: adapterSpaceId, keep: [] })
    assert.equal(adapterFlat.result.isError, undefined)
    assert.equal(adapterFlat.result.structuredContent.spaceClosed, true)

    // Streamable HTTP session initialized with ?tools=individual pins individual mode on subsequent calls.
    const indInitRes = await rpcPost(`${baseUrl}/space?tools=individual`, {
        jsonrpc: '2.0',
        id: 205,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {} },
    }, authHeaders)
    const indSid = indInitRes.headers.get('mcp-session-id')!
    const indInitJson = await indInitRes.json() as { result: { instructions: string } }
    assert.match(indInitJson.result.instructions, /Workflow: call space_create/)
    const pinnedListRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 206, method: 'tools/list' }, {
        ...authHeaders,
        'Mcp-Session-Id': indSid,
    })
    assert.equal(((await pinnedListRes.json()) as { result: { tools: unknown[] } }).result.tools.length, 41)
    await fetch(`${baseUrl}/space`, { method: 'DELETE', headers: { ...authHeaders, 'Mcp-Session-Id': indSid } })

    // Direct individual tool calls remain 100% backwards compatible in adapter mode.
    const created = await callTool(3, 'space_create', { name: 'Nginx Audit' })
    assert.equal(created.result.isError, undefined)
    const spaceId = created.result.structuredContent.space.id as string

    const opened = await callTool(4, 'tab_open', { spaceId, profileName: 'prod-web' })
    const tabLabel = opened.result.structuredContent.tab.label as string
    assert.equal(tabLabel, 't1')

    const execOk = await callTool(5, 'exec_command', { spaceId, tab: tabLabel, command: 'nginx -t' })
    assert.equal(execOk.result.structuredContent.output, 'ran:nginx -t')

    await callTool(6, 'space_hand_off', { spaceId, reason: 'Please enter 2FA' })
    const execBlocked = await callTool(7, 'exec_command', { spaceId, tab: tabLabel, command: 'ls' })
    assert.equal(execBlocked.result.isError, true)
    assert.equal(execBlocked.result.structuredContent.error.code, 'SPACE_DELEGATED_TO_USER')

    await callTool(8, 'space_take_over', { spaceId })
    const sftpRead = await callTool(9, 'sftp_read', { spaceId, tab: tabLabel, path: '/etc/demo.conf' })
    assert.equal(sftpRead.result.structuredContent.content, 'port=14232\n')

    const sftpWrite = await callTool(10, 'sftp_write', { spaceId, tab: tabLabel, path: '/etc/new.conf', content: 'ok=1\n' })
    assert.equal(sftpWrite.result.structuredContent.bytesWritten, 5)

    const finished = await callTool(11, 'space_finish', { spaceId, keep: [] })
    assert.equal(finished.result.structuredContent.spaceClosed, true)

    // 6) DELETE /space tears down session cleanly
    const delRes = await fetch(`${baseUrl}/space`, {
        method: 'DELETE',
        headers: { ...authHeaders, 'Mcp-Session-Id': sessionId },
    })
    assert.equal(delRes.status, 204)

    // 7) Second server binding the exact same port reports port_in_use gracefully
    const duplicate = new McpHttpServer(protocol, { port: status.port, enableLegacySse: false })
    const dupStatus = await duplicate.start()
    assert.equal(dupStatus.state, 'port_in_use')
})

test('McpHttpServer supports legacy /sse + /messages transport', async (t) => {
    const protocol = new McpProtocolHandler(createMockBackend())
    const server = new McpHttpServer(protocol, { port: 0, enableLegacySse: true })
    const status = await server.start()
    t.after(async () => {
        await server.stop()
    })

    const baseUrl = `http://127.0.0.1:${status.port}`
    const controller = new AbortController()
    const sseRes = await fetch(`${baseUrl}/sse?tools=individual`, { signal: controller.signal })
    assert.equal(sseRes.status, 200)
    const reader = sseRes.body!.getReader()
    const decoder = new TextDecoder()

    const first = await reader.read()
    const firstChunk = decoder.decode(first.value)
    const endpointMatch = /data: (\/messages\?sessionId=[^\n]+)/.exec(firstChunk)
    assert.ok(endpointMatch, `Expected endpoint event, got: ${firstChunk}`)

    const msgRes = await fetch(`${baseUrl}${endpointMatch[1]}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list' }),
    })
    assert.equal(msgRes.status, 202)

    const second = await reader.read()
    const secondChunk = decoder.decode(second.value)
    assert.match(secondChunk, /event: message/)
    assert.match(secondChunk, /"id":99/)
    assert.match(secondChunk, /"sftp_transfer_cancel"/)

    server.notifyToolsListChanged()
    const third = await reader.read()
    const thirdChunk = decoder.decode(third.value)
    assert.match(thirdChunk, /notifications\/tools\/list_changed/)

    controller.abort()
    await reader.cancel().catch(() => null)
    // Notifying after the SSE client disconnects must never throw.
    assert.doesNotThrow(() => server.notifyToolsListChanged())
})

test('McpHttpServer blocks Origin:null, text/plain CSRF, forged Host, terminated sessions, and bad JSON-RPC', async (t) => {
    assert.equal(isAllowedLoopbackOrigin('null'), false)
    assert.equal(isAllowedLoopbackOrigin(''), false)
    assert.equal(isAllowedLoopbackOrigin('http://attacker@127.0.0.1:14232'), false)
    assert.equal(isAllowedLoopbackOrigin('http://127.0.0.1:14232'), true)
    assert.equal(isAllowedLoopbackHost(undefined, 14232), false)
    assert.equal(isAllowedLoopbackHost('', 14232), false)
    assert.equal(isAllowedLoopbackHost('evil.example:14232', 14232), false)
    assert.equal(isAllowedLoopbackHost('127.0.0.1:80', 14232), false)
    assert.equal(isAllowedLoopbackHost('[::1]:80', 14232), false)
    assert.equal(isAllowedLoopbackHost('attacker.example@127.0.0.1:14232', 14232), false)
    assert.equal(isAllowedLoopbackHost('127.0.0.1:14232/path', 14232), false)
    assert.equal(isAllowedLoopbackHost('127.0.0.1:14232', 14232), true)

    const protocol = new McpProtocolHandler(createMockBackend())
    const server = new McpHttpServer(protocol, { port: 0, enableLegacySse: false })
    const status = await server.start()
    t.after(async () => {
        await server.stop()
    })
    const baseUrl = `http://127.0.0.1:${status.port}`

    // Security headers on JSON responses
    const healthRes = await fetch(`${baseUrl}/health`)
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(healthRes.headers.get('cache-control'), 'no-store')

    // Duplicate Host headers must be rejected with 403
    const dupHostStatus = await new Promise<number>((resolve, reject) => {
        const net = require('node:net') as typeof import('node:net')
        const socket = net.connect(status.port, '127.0.0.1', () => {
            socket.write(`GET /health HTTP/1.1\r\nHost: 127.0.0.1:${status.port}\r\nHost: evil.example:${status.port}\r\nConnection: close\r\n\r\n`)
        })
        let buf = ''
        socket.on('data', chunk => { buf += chunk.toString('utf8') })
        socket.on('end', () => {
            const match = /^HTTP\/1\.\d (\d+)/.exec(buf)
            resolve(match ? Number(match[1]) : 0)
        })
        socket.on('error', reject)
    })
    assert.equal(dupHostStatus, 403)

    // Origin: null (e.g. sandboxed iframe CSRF) must be rejected with 403
    const nullOriginRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'null' })
    assert.equal(nullOriginRes.status, 403)

    // Non-JSON Content-Type (simple CORS POST) must be rejected with 415
    const textPlainRes = await fetch(`${baseUrl}/space`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    })
    assert.equal(textPlainRes.status, 415)

    // DNS-rebinding forged Host header must be rejected with 403
    const forgedHostStatus = await new Promise<number>((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port: status.port,
            path: '/health',
            method: 'GET',
            headers: { Host: `rebind.example:${status.port}` },
        }, res => {
            res.resume()
            resolve(res.statusCode ?? 0)
        })
        req.on('error', reject)
        req.end()
    })
    assert.equal(forgedHostStatus, 403)

    // Terminated session cannot be reused after DELETE /space
    const initRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 2, method: 'initialize', params: {} })
    const sid = initRes.headers.get('mcp-session-id')!
    assert.equal((await fetch(`${baseUrl}/space`, { method: 'DELETE', headers: { 'Mcp-Session-Id': sid } })).status, 204)
    const afterDel = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 3, method: 'ping' }, { 'Mcp-Session-Id': sid })
    assert.equal(afterDel.status, 404)

    // Empty batch -> 400 -32600; unknown tool -> -32602; non-object params -> -32602
    assert.equal((await rpcPost(`${baseUrl}/space`, [])).status, 400)
    const unknownTool = await (await rpcPost(`${baseUrl}/space`, {
        jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'no_such_tool', arguments: {} },
    })).json() as { error: { code: number } }
    assert.equal(unknownTool.error.code, -32602)

    const unknownSftpTool = await (await rpcPost(`${baseUrl}/space`, {
        jsonrpc: '2.0', id: 401, method: 'tools/call', params: { name: 'sftp_nonexistent', arguments: {} },
    })).json() as { error: { code: number } }
    assert.equal(unknownSftpTool.error.code, -32602)

    const badParams = await (await rpcPost(`${baseUrl}/space`, {
        jsonrpc: '2.0', id: 5, method: 'ping', params: ['invalid'],
    })).json() as { error: { code: number } }
    assert.equal(badParams.error.code, -32602)
})

test('parseMcpPort validates numbers/strings and McpHttpServer restarts cleanly on a new port', async (t) => {
    assert.equal(parseMcpPort(14232), 14232)
    assert.equal(parseMcpPort('15232'), 15232)
    assert.equal(parseMcpPort(' 65535 '), 65535)
    assert.equal(parseMcpPort(1023), null)
    assert.equal(parseMcpPort('70000'), null)
    assert.equal(parseMcpPort('14232.5'), null)
    assert.equal(parseMcpPort('abc'), null)
    assert.equal(parseMcpPort(''), null)

    const protocol = new McpProtocolHandler(createMockBackend())
    const server = new McpHttpServer(protocol, { port: 0, enableLegacySse: false })
    const first = await server.start()
    t.after(async () => {
        await server.stop()
    })
    assert.equal(first.state, 'running')
    assert.ok(first.port > 0)

    const second = await server.start({ port: 0 })
    assert.equal(second.state, 'running')
    assert.ok(second.port > 0)
    assert.equal(second.mcpUrl, `http://127.0.0.1:${second.port}/space`)

    const healthRes = await fetch(`http://127.0.0.1:${second.port}/health`)
    assert.equal(healthRes.status, 200)
    const body = await healthRes.json() as { ok: boolean, port: number, sseUrl: string | null }
    assert.equal(body.ok, true)
    assert.equal(body.port, second.port)
    assert.equal(body.sseUrl, null)

    const disabledSseRes = await fetch(`http://127.0.0.1:${second.port}/sse`)
    assert.equal(disabledSseRes.status, 404)
    const disabledSseBody = await disabledSseRes.json() as { error: string }
    assert.match(disabledSseBody.error, /Streamable HTTP \(Recommended\): http:\/\/127\.0\.0\.1:\d+\/space/)
})

test('McpProtocolHandler dispatches all expanded 21 tools with parameter validation', async () => {
    const protocol = new McpProtocolHandler(createMockBackend())
    let seq = 1
    const call = async (name: string, args: Record<string, unknown>) => {
        const res = await protocol.handleRequest({
            jsonrpc: '2.0',
            id: seq++,
            method: 'tools/call',
            params: { name, arguments: args },
        })
        assert.ok(res && 'result' in res)
        return res.result as { isError?: boolean, structuredContent: any }
    }

    const spaceId = (await call('space_create', { name: 'Parity Suite' })).structuredContent.space.id as string
    const qc = await call('quick_connect', { spaceId, query: 'ops@10.0.0.10:22', label: 'bastion' })
    assert.equal(qc.structuredContent.tab.label, 'bastion')
    assert.equal(qc.structuredContent.tab.title, 'qc:ops@10.0.0.10:22')

    const dup = await call('tab_duplicate', { spaceId, tab: 'bastion', label: 'worker' })
    assert.equal(dup.structuredContent.tab.label, 'worker')

    const renamed = await call('tab_rename', { spaceId, tab: 'worker', title: 'Worker Node', label: 'w1' })
    assert.equal(renamed.structuredContent.tab.label, 'w1')
    assert.equal(renamed.structuredContent.tab.title, 'Worker Node')

    const selected = await call('tab_select', { spaceId, tab: 'w1', focusWindow: true })
    assert.equal(selected.structuredContent.windowFocused, true)

    const split = await call('tab_split', { spaceId, tab: 'w1', direction: 'bottom' })
    assert.equal(split.structuredContent.newPaneIndex, 1)
    assert.equal(split.structuredContent.panes.length, 2)

    const panes = await call('pane_list', { spaceId, tab: 'w1' })
    assert.equal(panes.structuredContent.panes.length, 2)

    const focused = await call('pane_focus', { spaceId, tab: 'w1', paneIndex: 0 })
    assert.equal(focused.structuredContent.focusedPaneIndex, 0)

    const execPane = await call('exec_command', { spaceId, tab: 'w1', command: 'uname', mode: 'powershell', onTimeout: 'abort', paneIndex: 1 })
    assert.equal(execPane.structuredContent.output, 'ran:uname@p1')
    assert.equal(execPane.structuredContent.mode, 'powershell')

    const cmdStatus = await call('command_status', { spaceId })
    assert.equal(cmdStatus.structuredContent.running, false)

    const aborted = await call('command_abort', { spaceId, tab: 'w1', paneIndex: 1 })
    assert.equal(aborted.structuredContent.signalSent, true)

    const reconnected = await call('session_reconnect', { spaceId, tab: 'w1' })
    assert.equal(reconnected.structuredContent.reconnected, true)

    const ki = await call('ssh_keyboard_interactive', { spaceId, tab: 'w1', responses: ['123456'] })
    assert.equal(ki.structuredContent.submitted, true)
    assert.equal(ki.structuredContent.responseCount, 1)

    const env = await call('session_environment', { spaceId, tab: 'w1' })
    assert.equal(env.structuredContent.environment.cwd, '/srv/app')
    assert.equal(env.structuredContent.environment.sshHost, '10.0.0.10')

    assert.equal((await call('sftp_mkdir', { spaceId, tab: 'w1', path: '/srv/releases', recursive: true })).structuredContent.path, '/srv/releases')
    assert.equal((await call('sftp_rename', { spaceId, tab: 'w1', sourcePath: '/etc/demo.conf', destPath: '/etc/demo.bak' })).structuredContent.destPath, '/etc/demo.bak')
    assert.equal((await call('sftp_chmod', { spaceId, tab: 'w1', path: '/etc/demo.bak', mode: '0640' })).structuredContent.mode, '0640')
    assert.equal((await call('sftp_delete', { spaceId, tab: 'w1', path: '/srv/releases', recursive: true })).structuredContent.deletedType, 'directory')

    const up = await call('sftp_upload', { spaceId, tab: 'w1', localPath: '/tmp/a', remotePath: '/srv/a', sync: true })
    assert.equal(up.structuredContent.transfer.state, 'completed')

    const dl = await call('sftp_download', { spaceId, tab: 'w1', remotePath: '/srv/a', localPath: '/tmp/b', sync: false })
    const dlId = dl.structuredContent.transfer.transferId as string
    assert.equal((await call('sftp_transfer_status', { transferId: dlId })).structuredContent.transfer.state, 'running')
    assert.equal((await call('sftp_transfer_list', { spaceId })).structuredContent.transfers.length, 2)
    assert.equal((await call('sftp_transfer_cancel', { transferId: dlId })).structuredContent.transfer.state, 'cancelled')

    // Invalid paneIndex and numeric chmod mode must be rejected with INVALID_PARAMS.
    const badPane = await call('pane_focus', { spaceId, tab: 'w1', paneIndex: -1 })
    assert.equal(badPane.isError, true)
    assert.equal(badPane.structuredContent.error.code, 'INVALID_PARAMS')

    const badMode = await call('sftp_chmod', { spaceId, tab: 'w1', path: '/etc/demo.bak', mode: 755 })
    assert.equal(badMode.isError, true)
    assert.equal(badMode.structuredContent.error.code, 'INVALID_PARAMS')

    // Unified adapter tool supports help category filtering, action dispatch, and strict error validation.
    const helpSftp = await call('tabby_space', { action: 'help', params: { category: 'sftp' } })
    assert.equal(helpSftp.structuredContent.totalActions, 13)

    const adapterExec = await call('tabby_space', {
        action: 'exec_command',
        command: 'ignored',
        params: { spaceId, tab: 'w1', command: 'uptime' },
    })
    assert.equal(adapterExec.structuredContent.output, 'ran:uptime')

    const unknownAction = await call('tabby_space', { action: 'no_such_action', params: {} })
    assert.equal(unknownAction.isError, true)
    assert.equal(unknownAction.structuredContent.error.code, 'INVALID_PARAMS')

    const nestedAdapter = await call('tabby_space', { action: 'tabby_space', params: {} })
    assert.equal(nestedAdapter.isError, true)
    assert.equal(nestedAdapter.structuredContent.error.code, 'INVALID_PARAMS')

    const badParamsType = await call('tabby_space', { action: 'space_list', params: ['bad'] as unknown as Record<string, unknown> })
    assert.equal(badParamsType.isError, true)
    assert.equal(badParamsType.structuredContent.error.code, 'INVALID_PARAMS')

    // Switching toolMode updates tools/list immediately.
    protocol.setToolMode('individual')
    const indList = await protocol.handleRequest({ jsonrpc: '2.0', id: seq++, method: 'tools/list' })
    assert.equal(((indList?.result as { tools: unknown[] }).tools).length, 41)
    protocol.setToolMode('adapter')
    const adList = await protocol.handleRequest({ jsonrpc: '2.0', id: seq++, method: 'tools/list' })
    assert.equal(((adList?.result as { tools: unknown[] }).tools).length, 1)
})

test('McpHttpServer caps GET /space SSE sessions at 256 and preserves recently active POST-only sessions under LRU eviction', async (t) => {
    const protocol = new McpProtocolHandler(createMockBackend())
    const server = new McpHttpServer(protocol, { port: 0, enableLegacySse: false })
    const status = await server.start()
    t.after(async () => {
        await server.stop()
    })

    // 1) Active POST-only session refreshed before 257th initialize survives eviction.
    const post = (sid?: string) => new Promise<{ status: number, sid?: string }>((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port: status.port,
            path: '/space',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(sid ? { 'Mcp-Session-Id': sid } : {}),
            },
        }, (res) => {
            res.resume()
            res.on('end', () => resolve({
                status: res.statusCode ?? 0,
                sid: typeof res.headers['mcp-session-id'] === 'string' ? res.headers['mcp-session-id'] : undefined,
            }))
        })
        req.on('error', reject)
        req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: sid ? 'tools/list' : 'initialize' }))
    })

    const first = await post()
    assert.equal(first.status, 200)
    assert.ok(first.sid)
    const second = await post()
    for (let i = 2; i < 256; i++) {
        await post()
    }
    assert.equal((await post(first.sid)).status, 200)
    assert.equal((await post()).status, 200)
    // Recently used first session stays alive while untouched second session is evicted.
    assert.equal((await post(first.sid)).status, 200)
    assert.equal((await post(second.sid)).status, 404)

    // 2) GET /space streams never push activeSessions past 256.
    const streams: http.ClientRequest[] = []
    t.after(() => {
        for (const r of streams) {
            r.destroy()
        }
    })
    for (let i = 0; i < 260; i++) {
        await new Promise<void>((resolve) => {
            const req = http.get({
                host: '127.0.0.1',
                port: status.port,
                path: '/space',
                headers: { Accept: 'text/event-stream' },
            }, (res) => {
                if (res.statusCode === 200) {
                    res.once('data', () => resolve())
                } else {
                    res.resume()
                    res.on('end', () => resolve())
                }
            })
            req.on('error', () => resolve())
            streams.push(req)
        })
    }
    assert.ok(server.getStatus().activeSessions <= 256, `activeSessions=${server.getStatus().activeSessions}`)
})

test('McpHttpServer aborts request signal on premature client disconnect and forwards exec_command background', async (t) => {
    const base = createMockBackend()
    let seenBg: boolean | undefined
    let normalSignalAbortedDuringExec: boolean | undefined
    let disconnectObserved = false
    let markStarted!: () => void
    const startedPromise = new Promise<void>((resolve) => {
        markStarted = resolve
    })
    let markAborted!: () => void
    const abortedPromise = new Promise<void>((resolve) => {
        markAborted = resolve
    })

    const backend: McpToolBackend = {
        ...base,
        listSpaces: base.listSpaces.bind(base),
        createOrOpenAgentSpace: base.createOrOpenAgentSpace.bind(base),
        selectSpace: base.selectSpace.bind(base),
        handOffSpace: base.handOffSpace.bind(base),
        takeOverSpace: base.takeOverSpace.bind(base),
        finishSpace: base.finishSpace.bind(base),
        listProfiles: base.listProfiles.bind(base),
        quickConnect: base.quickConnect.bind(base),
        listTabs: base.listTabs.bind(base),
        openTab: base.openTab.bind(base),
        adoptTab: base.adoptTab.bind(base),
        releaseTab: base.releaseTab.bind(base),
        closeTab: base.closeTab.bind(base),
        selectTab: base.selectTab.bind(base),
        duplicateTab: base.duplicateTab.bind(base),
        renameTab: base.renameTab.bind(base),
        splitTab: base.splitTab.bind(base),
        listPanes: base.listPanes.bind(base),
        focusPane: base.focusPane.bind(base),
        sendInput: base.sendInput.bind(base),
        readBuffer: base.readBuffer.bind(base),
        waitForOutput: base.waitForOutput.bind(base),
        getCommandStatus: base.getCommandStatus.bind(base),
        abortCommand: base.abortCommand.bind(base),
        reconnectSession: base.reconnectSession.bind(base),
        submitKeyboardInteractive: base.submitKeyboardInteractive.bind(base),
        getSessionEnvironment: base.getSessionEnvironment.bind(base),
        sftpList: base.sftpList.bind(base),
        sftpStat: base.sftpStat.bind(base),
        sftpRead: base.sftpRead.bind(base),
        sftpWrite: base.sftpWrite.bind(base),
        sftpMkdir: base.sftpMkdir.bind(base),
        sftpDelete: base.sftpDelete.bind(base),
        sftpRename: base.sftpRename.bind(base),
        sftpChmod: base.sftpChmod.bind(base),
        sftpUpload: base.sftpUpload.bind(base),
        sftpDownload: base.sftpDownload.bind(base),
        sftpTransferStatus: base.sftpTransferStatus.bind(base),
        sftpTransferList: base.sftpTransferList.bind(base),
        sftpTransferCancel: base.sftpTransferCancel.bind(base),
        execCommand: async (params: {
            spaceId: string
            tab: string
            command: string
            background?: boolean
            signal?: AbortSignal
        }) => {
            if (params.command === 'hang-until-disconnect') {
                markStarted()
                await new Promise<void>((resolve) => {
                    if (params.signal?.aborted) {
                        disconnectObserved = true
                        markAborted()
                        resolve()
                        return
                    }
                    const timer = setTimeout(resolve, 2_000)
                    params.signal?.addEventListener('abort', () => {
                        clearTimeout(timer)
                        disconnectObserved = true
                        markAborted()
                        resolve()
                    }, { once: true })
                })
                return { output: '', exitCode: null, timedOut: false, truncated: false, durationMs: 1, mode: 'sentinel' }
            }
            seenBg = params.background
            await new Promise(r => setTimeout(r, 20))
            normalSignalAbortedDuringExec = params.signal?.aborted
            return { output: 'bg-ok', exitCode: 0, timedOut: false, truncated: false, durationMs: 2, mode: 'sentinel', background: true, pid: 1234, stillRunning: true }
        },
    }

    const protocol = new McpProtocolHandler(backend)
    const server = new McpHttpServer(protocol, { port: 0, enableLegacySse: false })
    const status = await server.start()
    t.after(async () => {
        await server.stop()
    })

    // 1) Normal POST keeps signal alive across readJsonBody() and forwards background=true.
    const normalRes = await fetch(`http://127.0.0.1:${status.port}/space`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'tabby_space', arguments: { action: 'exec_command', params: { spaceId: 'agent-1', tab: 't1', command: 'sleep 5', background: true } } },
        }),
    })
    assert.equal(normalRes.status, 200)
    assert.equal(seenBg, true)
    assert.equal(normalSignalAbortedDuringExec, false)

    // 2) Prematurely destroying the client request aborts the server-side signal.
    const clientReq = http.request({
        host: '127.0.0.1',
        port: status.port,
        path: '/space',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
    })
    clientReq.on('error', () => {})
    clientReq.end(JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'tabby_space', arguments: { action: 'exec_command', params: { spaceId: 'agent-1', tab: 't1', command: 'hang-until-disconnect' } } },
    }))
    await startedPromise
    clientReq.destroy()
    await Promise.race([
        abortedPromise,
        new Promise(r => setTimeout(r, 800)),
    ])
    assert.equal(disconnectObserved, true)
})

test('McpHttpServer defends against goroutine bursts, JSON-RPC batch amplification, SSE stream exhaustion, and auth floods', async (t) => {
    const base = createMockBackend()
    let releaseSlow!: () => void
    let slowGate = new Promise<void>((resolve) => {
        releaseSlow = resolve
    })
    const backend: McpToolBackend = {
        ...base,
        listSpaces: base.listSpaces.bind(base),
        createOrOpenAgentSpace: base.createOrOpenAgentSpace.bind(base),
        selectSpace: base.selectSpace.bind(base),
        handOffSpace: base.handOffSpace.bind(base),
        takeOverSpace: base.takeOverSpace.bind(base),
        finishSpace: base.finishSpace.bind(base),
        listProfiles: base.listProfiles.bind(base),
        quickConnect: base.quickConnect.bind(base),
        listTabs: base.listTabs.bind(base),
        openTab: base.openTab.bind(base),
        adoptTab: base.adoptTab.bind(base),
        releaseTab: base.releaseTab.bind(base),
        closeTab: base.closeTab.bind(base),
        selectTab: base.selectTab.bind(base),
        duplicateTab: base.duplicateTab.bind(base),
        renameTab: base.renameTab.bind(base),
        splitTab: base.splitTab.bind(base),
        listPanes: base.listPanes.bind(base),
        focusPane: base.focusPane.bind(base),
        sendInput: base.sendInput.bind(base),
        readBuffer: base.readBuffer.bind(base),
        waitForOutput: base.waitForOutput.bind(base),
        getCommandStatus: base.getCommandStatus.bind(base),
        abortCommand: base.abortCommand.bind(base),
        reconnectSession: base.reconnectSession.bind(base),
        submitKeyboardInteractive: base.submitKeyboardInteractive.bind(base),
        getSessionEnvironment: base.getSessionEnvironment.bind(base),
        sftpList: base.sftpList.bind(base),
        sftpStat: base.sftpStat.bind(base),
        sftpRead: base.sftpRead.bind(base),
        sftpWrite: base.sftpWrite.bind(base),
        sftpMkdir: base.sftpMkdir.bind(base),
        sftpDelete: base.sftpDelete.bind(base),
        sftpRename: base.sftpRename.bind(base),
        sftpChmod: base.sftpChmod.bind(base),
        sftpUpload: base.sftpUpload.bind(base),
        sftpDownload: base.sftpDownload.bind(base),
        sftpTransferStatus: base.sftpTransferStatus.bind(base),
        sftpTransferList: base.sftpTransferList.bind(base),
        sftpTransferCancel: base.sftpTransferCancel.bind(base),
        execCommand: async (params) => {
            if (params.command === 'slow') {
                await new Promise(r => setTimeout(r, 40))
            } else if (params.command === 'hold') {
                await slowGate
            }
            return { output: 'ok', exitCode: 0, timedOut: false, truncated: false, durationMs: 1, mode: 'sentinel' }
        },
    }

    const protocol = new McpProtocolHandler(backend)
    const server = new McpHttpServer(protocol, {
        port: 0,
        enableLegacySse: true,
        authToken: 'real-secret',
        maxConcurrentRequests: 4,
        maxAuthFailures: 5,
        authWindowMs: 5_000,
    })
    const status = await server.start()
    t.after(async () => {
        releaseSlow()
        await server.stop()
    })
    const baseUrl = `http://127.0.0.1:${status.port}`
    const authHeaders = { Authorization: 'Bearer real-secret' }

    // 1) Oversized JSON-RPC batch (33 > 32) rejected on POST /space and POST /messages.
    const oversizedBatch = Array.from({ length: 33 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'ping' }))
    const oversizedRes = await rpcPost(`${baseUrl}/space`, oversizedBatch, authHeaders)
    assert.equal(oversizedRes.status, 400)
    assert.equal(((await oversizedRes.json()) as { error: { code: number } }).error.code, -32600)

    const legacyCtrl = new AbortController()
    t.after(() => legacyCtrl.abort())
    const legacySseRes = await fetch(`${baseUrl}/sse`, { headers: authHeaders, signal: legacyCtrl.signal })
    assert.equal(legacySseRes.status, 200)
    const legacyReader = legacySseRes.body!.getReader()
    const firstLegacy = new TextDecoder().decode((await legacyReader.read()).value)
    const msgEndpoint = /data: (\/messages\?sessionId=[^\n]+)/.exec(firstLegacy)?.[1]
    assert.ok(msgEndpoint)
    const legacyOversized = await rpcPost(`${baseUrl}${msgEndpoint}`, oversizedBatch, authHeaders)
    assert.equal(legacyOversized.status, 400)
    legacyCtrl.abort()
    await legacyReader.cancel().catch(() => null)

    // 2) Goroutine-style burst flood returns 429 with Retry-After once 4 slots are saturated, then recovers.
    const slowCall = (id: number) => rpcPost(`${baseUrl}/space`, {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name: 'exec_command', arguments: { spaceId: 'agent-1', tab: 't1', command: 'slow' } },
    }, authHeaders)
    const burst = await Promise.all(Array.from({ length: 10 }, (_, i) => slowCall(i + 1)))
    const okCount = burst.filter(r => r.status === 200).length
    const throttled = burst.filter(r => r.status === 429)
    assert.equal(okCount, 4)
    assert.equal(throttled.length, 6)
    assert.ok(throttled[0].headers.get('retry-after'))
    const throttleJson = await throttled[0].json() as { error: { code: number } }
    assert.equal(throttleJson.error.code, -32000)

    // Slot accounting recovers cleanly after burst finishes.
    const recoveryRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 99, method: 'ping' }, authHeaders)
    assert.equal(recoveryRes.status, 200)

    // 3) Batch slot accounting: batch of 4 occupies all 4 slots so a concurrent POST receives 429.
    const batchOf4 = Array.from({ length: 4 }, (_, i) => ({
        jsonrpc: '2.0',
        id: 200 + i,
        method: 'tools/call',
        params: { name: 'exec_command', arguments: { spaceId: 'agent-1', tab: 't1', command: 'hold' } },
    }))
    const batchPromise = rpcPost(`${baseUrl}/space`, batchOf4, authHeaders)
    await new Promise(r => setTimeout(r, 25))
    const duringBatch = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 205, method: 'ping' }, authHeaders)
    assert.equal(duringBatch.status, 429)
    releaseSlow()
    assert.equal((await batchPromise).status, 200)

    // Batch larger than maxConcurrentRequests (5 > 4) returns 429.
    const batchOf5 = Array.from({ length: 5 }, (_, i) => ({ jsonrpc: '2.0', id: 300 + i, method: 'ping' }))
    assert.equal((await rpcPost(`${baseUrl}/space`, batchOf5, authHeaders)).status, 429)

    // 4) Per-session SSE stream cap: 5th concurrent GET /space on same Mcp-Session-Id returns 429.
    const initRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 400, method: 'initialize' }, authHeaders)
    const sid = initRes.headers.get('mcp-session-id')!
    const sseControllers: AbortController[] = []
    t.after(() => {
        for (const c of sseControllers) {
            c.abort()
        }
    })
    for (let i = 0; i < 4; i++) {
        const ac = new AbortController()
        sseControllers.push(ac)
        const sRes = await fetch(`${baseUrl}/space`, {
            headers: { ...authHeaders, Accept: 'text/event-stream', 'Mcp-Session-Id': sid },
            signal: ac.signal,
        })
        assert.equal(sRes.status, 200)
    }
    const fifthStream = await fetch(`${baseUrl}/space`, {
        headers: { ...authHeaders, Accept: 'text/event-stream', 'Mcp-Session-Id': sid },
    })
    assert.equal(fifthStream.status, 429)
    for (const c of sseControllers) {
        c.abort()
    }

    // 5) Auth failure flood returns 429 after 5 bad attempts while valid Bearer token still succeeds with 200.
    for (let i = 0; i < 5; i++) {
        const badRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 500 + i, method: 'ping' }, {
            Authorization: 'Bearer wrong-token',
        })
        assert.equal(badRes.status, 401)
    }
    const lockedBadRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 506, method: 'ping' }, {
        Authorization: 'Bearer wrong-token',
    })
    assert.equal(lockedBadRes.status, 429)
    assert.ok(lockedBadRes.headers.get('retry-after'))

    const validDuringFlood = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 507, method: 'ping' }, authHeaders)
    assert.equal(validDuringFlood.status, 200)
})

test('McpHttpServer times out slowloris incomplete POST bodies and bounds auth failure timestamps', async (t) => {
    const net = require('node:net') as typeof import('node:net')
    const protocol = new McpProtocolHandler(createMockBackend())
    const server = new McpHttpServer(protocol, {
        port: 0,
        enableLegacySse: false,
        authToken: 'real-secret',
        maxConcurrentRequests: 2,
        bodyTimeoutMs: 120,
        maxAuthFailures: 5,
        authWindowMs: 5_000,
    })
    const status = await server.start()
    t.after(async () => {
        await server.stop()
    })
    const baseUrl = `http://127.0.0.1:${status.port}`
    const authHeaders = { Authorization: 'Bearer real-secret' }

    // 1) Two incomplete POST bodies time out with HTTP 408 and release inFlightSlots.
    const slowSockets = [0, 1].map(() => new Promise<number>((resolve, reject) => {
        let done = false
        const socket = net.connect(status.port, '127.0.0.1', () => {
            socket.write(
                `POST /space HTTP/1.1\r\n`
                + `Host: 127.0.0.1:${status.port}\r\n`
                + `Authorization: Bearer real-secret\r\n`
                + `Content-Type: application/json\r\n`
                + `Content-Length: 100\r\n`
                + `\r\n{`,
            )
        })
        const safety = setTimeout(() => {
            if (!done) {
                done = true
                socket.destroy()
                resolve(0)
            }
        }, 2_000)
        let buf = ''
        socket.on('data', chunk => { buf += chunk.toString('utf8') })
        socket.on('end', () => {
            clearTimeout(safety)
            if (!done) {
                done = true
                const match = /^HTTP\/1\.\d (\d+)/.exec(buf)
                resolve(match ? Number(match[1]) : 0)
            }
        })
        socket.on('error', (err) => {
            clearTimeout(safety)
            if (!done) {
                done = true
                reject(err)
            }
        })
    }))

    const statuses = await Promise.all(slowSockets)
    assert.deepEqual(statuses, [408, 408])

    // Slots must be fully released immediately after body timeout.
    const afterTimeout = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 1, method: 'ping' }, authHeaders)
    assert.equal(afterTimeout.status, 200)

    // 2) Sustained failed-auth flood stays at 429 and never locks out valid Bearer token.
    for (let i = 0; i < 40; i++) {
        const badRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 10 + i, method: 'ping' }, {
            Authorization: 'Bearer invalid-token',
        })
        assert.equal(badRes.status, i < 5 ? 401 : 429)
    }
    const validRes = await rpcPost(`${baseUrl}/space`, { jsonrpc: '2.0', id: 99, method: 'ping' }, authHeaders)
    assert.equal(validRes.status, 200)
})
