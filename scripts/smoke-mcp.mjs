#!/usr/bin/env node
import assert from 'node:assert/strict'

function parseArgs (argv) {
    const opts = { port: 14232, token: '', keep: false }
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]
        if (arg === '--port' && argv[i + 1]) {
            opts.port = Number.parseInt(argv[++i], 10)
        } else if (arg === '--token' && argv[i + 1]) {
            opts.token = argv[++i]
        } else if (arg === '--keep') {
            opts.keep = true
        }
    }
    return opts
}

function createMcpClient (baseUrl, token) {
    let sessionId = ''
    let reqId = 0

    const baseHeaders = () => {
        const headers = {
            'Content-Type': 'application/json',
            'Accept': 'application/json, text/event-stream',
        }
        if (token) {
            headers.Authorization = `Bearer ${token}`
        }
        if (sessionId) {
            headers['Mcp-Session-Id'] = sessionId
        }
        return headers
    }

    const rpc = async (method, params = {}, isNotification = false) => {
        const body = isNotification
            ? { jsonrpc: '2.0', method, params }
            : { jsonrpc: '2.0', id: ++reqId, method, params }
        const res = await fetch(`${baseUrl}/space`, {
            method: 'POST',
            headers: baseHeaders(),
            body: JSON.stringify(body),
        })
        const nextSid = res.headers.get('mcp-session-id')
        if (nextSid) {
            sessionId = nextSid
        }
        if (isNotification) {
            assert.equal(res.status, 202, `Expected 202 for notification ${method}, got ${res.status}`)
            return null
        }
        if (res.status !== 200) {
            throw new Error(`Expected 200 for ${method}, got ${res.status}: ${await res.text()}`)
        }
        const json = await res.json()
        assert.equal(json.error, undefined, `JSON-RPC error on ${method}: ${JSON.stringify(json.error)}`)
        return json.result
    }

    const callTool = async (name, args = {}) => {
        const result = await rpc('tools/call', { name, arguments: args })
        return {
            isError: Boolean(result.isError),
            data: result.structuredContent ?? JSON.parse(result.content?.[0]?.text ?? '{}'),
        }
    }

    const closeSession = async () => {
        if (!sessionId) {
            return
        }
        await fetch(`${baseUrl}/space`, { method: 'DELETE', headers: baseHeaders() }).catch(() => null)
    }

    return { rpc, callTool, closeSession, getSessionId: () => sessionId }
}

async function checkHealth (baseUrl, token) {
    let res
    try {
        const headers = token ? { Authorization: `Bearer ${token}` } : {}
        res = await fetch(`${baseUrl}/health`, { headers })
    } catch (err) {
        console.error(`[FAIL] ${baseUrl}/health 연결 실패: Tabby가 tabby-space 플러그인과 함께 실행 중인지 확인하세요.`)
        console.error(`       상세: ${err.message}`)
        process.exit(1)
    }
    assert.equal(res.status, 200, `Expected 200 from /health, got ${res.status}`)
    const health = await res.json()
    assert.equal(health.ok, true)
    assert.equal(health.name, 'tabby-space')
    const detail = health.mcpUrl ? `${health.mcpUrl}, state=${health.state}` : `authRequired=${Boolean(health.authRequired)}`
    console.log(`[1/7] /health OK (${detail})`)
}

async function exerciseLiveSpace (client, keep) {
    const spacesRes = await client.callTool('space_list')
    assert.equal(spacesRes.isError, false)
    const profilesRes = await client.callTool('profile_list')
    assert.equal(profilesRes.isError, false)
    console.log(`[3/7] space_list=${spacesRes.data.spaces.length}개, profile_list=${profilesRes.data.profiles.length}개`)

    const created = await client.callTool('space_create', { name: 'Live Smoke Check' })
    assert.equal(created.isError, false, JSON.stringify(created.data))
    const spaceId = created.data.space.id
    console.log(`[4/7] space_create OK (spaceId=${spaceId})`)

    try {
        const opened = await client.callTool('tab_open', { spaceId, waitReadyMs: 3000 })
        assert.equal(opened.isError, false, JSON.stringify(opened.data))
        const tabLabel = opened.data.tab.label
        console.log(`[5/7] tab_open OK (tab=${tabLabel}, title=${opened.data.tab.title})`)

        const marker = 'TABBY_SPACE_LIVE_OK'
        const execRes = await client.callTool('exec_command', {
            spaceId,
            tab: tabLabel,
            command: `echo ${marker} && pwd`,
            timeoutMs: 15000,
        })
        assert.equal(execRes.isError, false, JSON.stringify(execRes.data))
        assert.equal(execRes.data.timedOut, false)
        assert.equal(execRes.data.exitCode, 0)
        assert.match(execRes.data.output, new RegExp(marker))
        console.log(`[6/7] exec_command OK (exitCode=0, output=${JSON.stringify(execRes.data.output.trim())})`)

        const handOff = await client.callTool('space_hand_off', { spaceId, reason: 'Smoke handoff check' })
        assert.equal(handOff.isError, false)
        const blocked = await client.callTool('exec_command', { spaceId, tab: tabLabel, command: 'echo blocked' })
        assert.equal(blocked.isError, true)
        assert.equal(blocked.data.error.code, 'SPACE_DELEGATED_TO_USER')
        const resumed = await client.callTool('space_take_over', { spaceId })
        assert.equal(resumed.isError, false)
        console.log('[7/7] hand_off -> 차단(SPACE_DELEGATED_TO_USER) -> take_over 검증 OK')
    } finally {
        if (!keep) {
            await client.callTool('space_finish', { spaceId, keep: [] })
            console.log(`[cleanup] space_finish 완료 (${spaceId} 정리)`)
        } else {
            console.log(`[keep] --keep 옵션으로 Agent Space(${spaceId})를 Tabby 화면에 유지했습니다.`)
        }
    }
}

async function main () {
    const opts = parseArgs(process.argv.slice(2))
    const baseUrl = `http://127.0.0.1:${opts.port}`
    await checkHealth(baseUrl, opts.token)

    const client = createMcpClient(baseUrl, opts.token)
    try {
        const init = await client.rpc('initialize', {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'tabby-space-smoke', version: '0.3.6' },
        })
        assert.equal(init.serverInfo.name, 'tabby-space')
        assert.ok(client.getSessionId(), 'Mcp-Session-Id header missing')
        await client.rpc('notifications/initialized', {}, true)

        const tools = await client.rpc('tools/list')
        assert.ok(Array.isArray(tools.tools) && tools.tools.length >= 1)
        const isAdapterMode = tools.tools.length === 1 && tools.tools[0].name === 'tabby_space'
        if (isAdapterMode) {
            const help = await client.callTool('tabby_space', { action: 'help', params: {} })
            assert.equal(help.isError, false)
            assert.ok(help.data.totalActions >= 41, `Expected >=41 adapter actions, got ${help.data.totalActions}`)
            console.log(`[2/7] MCP initialize & tools/list OK (session=${client.getSessionId()}, mode=adapter, actions=${help.data.totalActions})`)
        } else {
            assert.ok(tools.tools.length >= 41, `Expected >=41 individual tools, got ${tools.tools.length}`)
            console.log(`[2/7] MCP initialize & tools/list OK (session=${client.getSessionId()}, mode=individual, tools=${tools.tools.length})`)
        }

        await exerciseLiveSpace(client, opts.keep)
        console.log('ALL LIVE MCP CHECKS PASSED')
    } finally {
        await client.closeSession()
    }
}

main().catch((err) => {
    console.error('[FAIL]', err)
    process.exit(1)
})
