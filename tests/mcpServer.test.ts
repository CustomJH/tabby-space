import assert from 'node:assert/strict'
import * as http from 'node:http'
import test from 'node:test'
import { SpaceManager } from '../src/core/spaceManager'
import { isAllowedLoopbackHost, isAllowedLoopbackOrigin, McpHttpServer } from '../src/mcp/httpServer'
import { McpProtocolHandler, McpToolBackend } from '../src/mcp/protocol'
import { parseMcpPort, SpaceError, TabSnapshot } from '../src/types'

class MockMcpBackend implements McpToolBackend {
    private readonly spaceManager = new SpaceManager()
    private readonly files = new Map<string, Buffer>([['/etc/demo.conf', Buffer.from('port=14232\n', 'utf8')]])
    private openSeq = 0

    private makeSnapshot (tabId: string): TabSnapshot {
        const meta = this.spaceManager.getTab(tabId)!
        return {
            tabId: meta.tabId,
            label: meta.label,
            spaceId: meta.spaceId,
            origin: meta.origin,
            adopted: Boolean(meta.adoptedFromSpaceId),
            title: `ssh-${meta.label}`,
            kind: 'ssh',
            isActive: false,
            profileId: 'prof-ssh-1',
            profileName: 'prod-web',
            hasSshSession: true,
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

    async execCommand ({ spaceId, tab, command }: { spaceId: string, tab: string, command: string }) {
        this.spaceManager.assertAgentControl(spaceId)
        this.spaceManager.resolveTabInSpace(spaceId, tab)
        return { output: `ran:${command}`, exitCode: 0, timedOut: false, truncated: false, durationMs: 5, mode: 'sentinel' as const }
    }

    async sendInput ({ spaceId, tab, text }: { spaceId: string, tab: string, text?: string }) {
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

    // 1) Health check works without auth
    const healthRes = await fetch(`${baseUrl}/health`)
    assert.equal(healthRes.status, 200)
    const health = await healthRes.json() as { ok: boolean, name: string }
    assert.equal(health.ok, true)
    assert.equal(health.name, 'tabby-space')

    // 2) DNS-rebinding Origin guard rejects non-loopback Origin
    const evilRes = await rpcPost(`${baseUrl}/mcp`, { jsonrpc: '2.0', id: 1, method: 'ping' }, {
        ...authHeaders,
        Origin: 'https://evil.example',
    })
    assert.equal(evilRes.status, 403)

    // 3) Missing or wrong Bearer token rejected with 401
    const unauthRes = await rpcPost(`${baseUrl}/mcp`, { jsonrpc: '2.0', id: 1, method: 'ping' })
    assert.equal(unauthRes.status, 401)

    // 4) Streamable HTTP initialize + session header + notification 202
    const initRes = await rpcPost(`${baseUrl}/mcp`, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
    }, authHeaders)
    assert.equal(initRes.status, 200)
    const sessionId = initRes.headers.get('mcp-session-id')
    assert.ok(sessionId)
    const initJson = await initRes.json() as { result: { serverInfo: { name: string } } }
    assert.equal(initJson.result.serverInfo.name, 'tabby-space')

    const notifyRes = await rpcPost(`${baseUrl}/mcp`, {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
    }, { ...authHeaders, 'Mcp-Session-Id': sessionId })
    assert.equal(notifyRes.status, 202)

    // 5) Full tool workflow: space_create -> tab_open -> exec_command -> hand_off -> blocked -> take_over -> sftp -> finish
    const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
        const res = await rpcPost(`${baseUrl}/mcp`, {
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name, arguments: args },
        }, { ...authHeaders, 'Mcp-Session-Id': sessionId })
        assert.equal(res.status, 200)
        return (await res.json()) as { result: { isError?: boolean, structuredContent: any } }
    }

    const listToolsRes = await rpcPost(`${baseUrl}/mcp`, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, authHeaders)
    const toolsJson = await listToolsRes.json() as { result: { tools: Array<{ name: string }> } }
    assert.equal(toolsJson.result.tools.length, 20)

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

    // 6) DELETE /mcp tears down session cleanly
    const delRes = await fetch(`${baseUrl}/mcp`, {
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
    const sseRes = await fetch(`${baseUrl}/sse`, { signal: controller.signal })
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
        body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'ping' }),
    })
    assert.equal(msgRes.status, 202)

    const second = await reader.read()
    const secondChunk = decoder.decode(second.value)
    assert.match(secondChunk, /event: message/)
    assert.match(secondChunk, /"id":99/)

    controller.abort()
    await reader.cancel().catch(() => null)
})

test('McpHttpServer blocks Origin:null, text/plain CSRF, forged Host, terminated sessions, and bad JSON-RPC', async (t) => {
    assert.equal(isAllowedLoopbackOrigin('null'), false)
    assert.equal(isAllowedLoopbackOrigin('http://127.0.0.1:14232'), true)
    assert.equal(isAllowedLoopbackHost('evil.example:14232', 14232), false)
    assert.equal(isAllowedLoopbackHost('127.0.0.1:14232', 14232), true)

    const protocol = new McpProtocolHandler(createMockBackend())
    const server = new McpHttpServer(protocol, { port: 0, enableLegacySse: false })
    const status = await server.start()
    t.after(async () => {
        await server.stop()
    })
    const baseUrl = `http://127.0.0.1:${status.port}`

    // Origin: null (e.g. sandboxed iframe CSRF) must be rejected with 403
    const nullOriginRes = await rpcPost(`${baseUrl}/mcp`, { jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'null' })
    assert.equal(nullOriginRes.status, 403)

    // Non-JSON Content-Type (simple CORS POST) must be rejected with 415
    const textPlainRes = await fetch(`${baseUrl}/mcp`, {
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

    // Terminated session cannot be reused after DELETE /mcp
    const initRes = await rpcPost(`${baseUrl}/mcp`, { jsonrpc: '2.0', id: 2, method: 'initialize', params: {} })
    const sid = initRes.headers.get('mcp-session-id')!
    assert.equal((await fetch(`${baseUrl}/mcp`, { method: 'DELETE', headers: { 'Mcp-Session-Id': sid } })).status, 204)
    const afterDel = await rpcPost(`${baseUrl}/mcp`, { jsonrpc: '2.0', id: 3, method: 'ping' }, { 'Mcp-Session-Id': sid })
    assert.equal(afterDel.status, 404)

    // Empty batch -> 400 -32600; unknown tool -> -32602; non-object params -> -32602
    assert.equal((await rpcPost(`${baseUrl}/mcp`, [])).status, 400)
    const unknownTool = await (await rpcPost(`${baseUrl}/mcp`, {
        jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'no_such_tool', arguments: {} },
    })).json() as { error: { code: number } }
    assert.equal(unknownTool.error.code, -32602)

    const badParams = await (await rpcPost(`${baseUrl}/mcp`, {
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
    assert.equal(second.mcpUrl, `http://127.0.0.1:${second.port}/mcp`)

    const healthRes = await fetch(`http://127.0.0.1:${second.port}/health`)
    assert.equal(healthRes.status, 200)
    const body = await healthRes.json() as { ok: boolean, port: number }
    assert.equal(body.ok, true)
    assert.equal(body.port, second.port)
})
