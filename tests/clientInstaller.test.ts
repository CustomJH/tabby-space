import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import test from 'node:test'
import {
    inspectLegacyTabbyMcpPlugin,
    inspectMcpClients,
    installAllDetectedMcpClients,
    installMcpClient,
    McpClientId,
    removeLegacyMcpConflicts,
    uninstallMcpClient,
} from '../src/mcp/clientInstaller'

function createTempEnv (t: test.TestContext) {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabby-space-mcp-inst-'))
    const binDir = path.join(homeDir, 'bin')
    fs.mkdirSync(binDir, { recursive: true })
    t.after(() => {
        fs.rmSync(homeDir, { recursive: true, force: true })
    })
    return {
        homeDir,
        binDir,
        env: {
            homeDir,
            platform: 'darwin' as const,
            pathEnv: binDir,
        },
    }
}

test('installMcpClient writes exact schemas for all 6 clients while preserving existing entries', (t) => {
    const { homeDir, env } = createTempEnv(t)

    // Pre-populate Claude Code, Codex TOML, and Antigravity with existing user data.
    fs.writeFileSync(path.join(homeDir, '.claude.json'), JSON.stringify({
        theme: 'dark',
        mcpServers: { existing: { type: 'http', url: 'http://127.0.0.1:9999/mcp' } },
    }, null, 2))
    fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true })
    fs.writeFileSync(path.join(homeDir, '.codex', 'config.toml'), [
        '# user comment',
        'model = "gpt-5"',
        '',
        '[mcp_servers.other]',
        'url = "http://127.0.0.1:8888/mcp"',
        '',
    ].join('\n'))
    fs.mkdirSync(path.join(homeDir, '.gemini', 'config'), { recursive: true })
    fs.writeFileSync(path.join(homeDir, '.gemini', 'config', 'mcp_config.json'), JSON.stringify({
        mcpServers: { keepme: { url: 'http://127.0.0.1:7777/mcp' } },
    }, null, 2))

    const target = { port: 14232, authToken: '' }
    const allIds: McpClientId[] = ['claude-code', 'codex', 'agy', 'cursor', 'windsurf', 'vscode']
    for (const id of allIds) {
        const res = installMcpClient(id, target, env)
        assert.equal(res.state, 'installed', `${id} should be installed`)
        assert.equal(res.installedUrl, 'http://127.0.0.1:14232/space')
    }

    const claudeDoc = JSON.parse(fs.readFileSync(path.join(homeDir, '.claude.json'), 'utf8'))
    assert.equal(claudeDoc.theme, 'dark')
    assert.equal(claudeDoc.mcpServers.existing.url, 'http://127.0.0.1:9999/mcp')
    assert.deepEqual(claudeDoc.mcpServers['tabby-space'], { type: 'http', url: 'http://127.0.0.1:14232/space' })

    const codexToml = fs.readFileSync(path.join(homeDir, '.codex', 'config.toml'), 'utf8')
    assert.match(codexToml, /# user comment/)
    assert.match(codexToml, /\[mcp_servers\.other\]/)
    assert.match(codexToml, /\[mcp_servers\.tabby-space\]\nurl = "http:\/\/127\.0\.0\.1:14232\/space"/)

    const agyDoc = JSON.parse(fs.readFileSync(path.join(homeDir, '.gemini', 'config', 'mcp_config.json'), 'utf8'))
    assert.equal(agyDoc.mcpServers.keepme.url, 'http://127.0.0.1:7777/mcp')
    assert.deepEqual(agyDoc.mcpServers['tabby-space'], { url: 'http://127.0.0.1:14232/space' })

    const windsurfDoc = JSON.parse(fs.readFileSync(path.join(homeDir, '.codeium', 'windsurf', 'mcp_config.json'), 'utf8'))
    assert.deepEqual(windsurfDoc.mcpServers['tabby-space'], { serverUrl: 'http://127.0.0.1:14232/space' })

    const vscodeDoc = JSON.parse(fs.readFileSync(
        path.join(homeDir, 'Library', 'Application Support', 'Code', 'User', 'mcp.json'),
        'utf8',
    ))
    assert.deepEqual(vscodeDoc.servers['tabby-space'], { type: 'http', url: 'http://127.0.0.1:14232/space' })
})

test('detects port/token drift as outdated, updates cleanly, and uninstalls without harming siblings', (t) => {
    const { homeDir, env } = createTempEnv(t)

    installMcpClient('codex', { port: 14232 }, env)
    installMcpClient('agy', { port: 14232 }, env)

    // Changing port or adding auth token flags clients as outdated.
    const nextTarget = { port: 15555, authToken: 'demo-local-value' }
    const statuses = inspectMcpClients(nextTarget, env)
    assert.equal(statuses.find(s => s.id === 'codex')?.state, 'outdated')
    assert.equal(statuses.find(s => s.id === 'agy')?.state, 'outdated')

    const updatedCodex = installMcpClient('codex', nextTarget, env)
    const updatedAgy = installMcpClient('agy', nextTarget, env)
    assert.equal(updatedCodex.state, 'installed')
    assert.equal(updatedAgy.state, 'installed')

    const codexRaw = fs.readFileSync(path.join(homeDir, '.codex', 'config.toml'), 'utf8')
    assert.match(codexRaw, /\[mcp_servers\.tabby-space\.http_headers\]\nAuthorization = "Bearer demo-local-value"/)

    // Append a TOML array-of-tables block right after tabby-space and ensure uninstall preserves it.
    fs.appendFileSync(path.join(homeDir, '.codex', 'config.toml'), '\n[[profiles]]\nname = "keep"\n')

    // Uninstall removes only tabby-space cleanly.
    assert.equal(uninstallMcpClient('codex', nextTarget, env).state, 'not_installed')
    assert.equal(uninstallMcpClient('agy', nextTarget, env).state, 'not_installed')
    const codexAfterUninstall = fs.readFileSync(path.join(homeDir, '.codex', 'config.toml'), 'utf8')
    assert.doesNotMatch(codexAfterUninstall, /tabby-space/)
    assert.match(codexAfterUninstall, /\[\[profiles\]\]\nname = "keep"/)
})

test('installAllDetectedMcpClients targets only detected clients and fails closed on broken JSON', (t) => {
    const { homeDir, binDir, env } = createTempEnv(t)

    // Simulate Claude CLI in PATH + Antigravity app dir + Cursor dir + broken Windsurf JSON.
    fs.writeFileSync(path.join(binDir, 'claude'), '#!/bin/sh\n', { mode: 0o755 })
    fs.mkdirSync(path.join(homeDir, '.gemini', 'antigravity'), { recursive: true })
    fs.mkdirSync(path.join(homeDir, '.cursor'), { recursive: true })
    fs.mkdirSync(path.join(homeDir, '.codeium', 'windsurf'), { recursive: true })
    fs.writeFileSync(path.join(homeDir, '.codeium', 'windsurf', 'mcp_config.json'), '{broken json')

    const result = installAllDetectedMcpClients({ port: 14232 }, env)
    assert.ok(result.installed.includes('claude-code'))
    assert.ok(result.installed.includes('agy'))
    assert.ok(result.installed.includes('cursor'))
    assert.equal(result.installed.includes('vscode'), false)
    assert.equal(result.failed.length, 1)
    assert.equal(result.failed[0].id, 'windsurf')
    // Corrupted user file must remain untouched.
    assert.equal(fs.readFileSync(path.join(homeDir, '.codeium', 'windsurf', 'mcp_config.json'), 'utf8'), '{broken json')

    // Legacy Antigravity entries using 'serverUrl', '/sse', or older '/mcp' path are flagged as outdated and upgraded to '/space'.
    fs.writeFileSync(path.join(homeDir, '.gemini', 'config', 'mcp_config.json'), JSON.stringify({
        mcpServers: { 'tabby-space': { serverUrl: 'http://127.0.0.1:14232/sse' } },
    }, null, 2))
    const agyLegacyStatus = inspectMcpClients({ port: 14232 }, env).find(item => item.id === 'agy')
    assert.equal(agyLegacyStatus?.state, 'outdated')
    assert.equal(agyLegacyStatus?.installedUrl, 'http://127.0.0.1:14232/sse')

    fs.writeFileSync(path.join(homeDir, '.gemini', 'config', 'mcp_config.json'), JSON.stringify({
        mcpServers: { 'tabby-space': { url: 'http://127.0.0.1:14232/mcp' } },
    }, null, 2))
    const agyOldPathStatus = inspectMcpClients({ port: 14232 }, env).find(item => item.id === 'agy')
    assert.equal(agyOldPathStatus?.state, 'outdated')
    assert.equal(agyOldPathStatus?.installedUrl, 'http://127.0.0.1:14232/mcp')

    const agyUpgraded = installMcpClient('agy', { port: 14232 }, env)
    assert.equal(agyUpgraded.state, 'installed')
    const agyUpgradedDoc = JSON.parse(fs.readFileSync(path.join(homeDir, '.gemini', 'config', 'mcp_config.json'), 'utf8'))
    assert.deepEqual(agyUpgradedDoc.mcpServers['tabby-space'], { url: 'http://127.0.0.1:14232/space' })

    // Default batch install skips already-installed clients, whereas force: true re-syncs all detected clients.
    const defaultSecondPass = installAllDetectedMcpClients({ port: 14232 }, env)
    assert.deepEqual(defaultSecondPass.installed, [])
    const forcedResync = installAllDetectedMcpClients({ port: 14232 }, env, { force: true })
    assert.deepEqual(forcedResync.installed.sort(), ['agy', 'claude-code', 'cursor'])
    assert.equal(forcedResync.failed.length, 1)
    assert.equal(forcedResync.failed[0].id, 'windsurf')
})

test('detects legacy tabby-mcp (:5555) client entries and co-installed tabby-mcp-server plugin, and removes conflicts only on explicit call', (t) => {
    const { homeDir, env } = createTempEnv(t)

    // Populate Claude JSON and Codex TOML with legacy tabby-mcp (:5555) entries alongside unrelated servers.
    fs.writeFileSync(path.join(homeDir, '.claude.json'), JSON.stringify({
        mcpServers: {
            'tabby-mcp': { type: 'http', url: 'http://localhost:5555/mcp' },
            'custom-5555': { type: 'http', url: 'http://127.0.0.1:5555/sse' },
            'unrelated': { type: 'http', url: 'http://127.0.0.1:9100/mcp' },
        },
    }, null, 2))

    fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true })
    fs.writeFileSync(path.join(homeDir, '.codex', 'config.toml'), [
        '# keep comment',
        '[mcp_servers.foo]',
        'url = "http://127.0.0.1:9000/mcp"',
        '',
        '[mcp_servers."foo.tabby"]',
        'url = "http://127.0.0.1:5555/mcp"',
        '',
        '[mcp_servers.singleq]',
        "url = 'http://127.0.0.1:5555/mcp'",
        '',
        '[mcp_servers.tabby]',
        'url = "http://127.0.0.1:5555/mcp"',
        '',
        '[mcp_servers.tabby.http_headers]',
        'Authorization = "Bearer old"',
        '',
        '[[mcp_servers.tabby.tools]]',
        'name = "exec_command"',
        '',
        '[mcp_servers.keep_me]',
        'url = "http://127.0.0.1:7777/mcp" # migrated from "http://127.0.0.1:5555/mcp"',
        '',
    ].join('\n'))

    const target = { port: 14232 }
    installMcpClient('claude-code', target, env)
    installMcpClient('codex', target, env)

    // Non-destructive install preserves legacy entries but reports them in legacyConflicts.
    const statuses = inspectMcpClients(target, env)
    const claudeStatus = statuses.find(s => s.id === 'claude-code')!
    const codexStatus = statuses.find(s => s.id === 'codex')!
    assert.deepEqual(claudeStatus.legacyConflicts, ['tabby-mcp', 'custom-5555'])
    assert.deepEqual(codexStatus.legacyConflicts, ['foo.tabby', 'singleq', 'tabby'])

    // Explicit cleanup removes only conflicting legacy entries while keeping tabby-space and unrelated servers.
    const cleanedClaude = removeLegacyMcpConflicts('claude-code', target, env)
    assert.deepEqual(cleanedClaude.removed, ['tabby-mcp', 'custom-5555'])
    assert.deepEqual(cleanedClaude.status.legacyConflicts, [])
    const claudeAfter = JSON.parse(fs.readFileSync(path.join(homeDir, '.claude.json'), 'utf8'))
    assert.deepEqual(Object.keys(claudeAfter.mcpServers).sort(), ['tabby-space', 'unrelated'])

    const cleanedCodex = removeLegacyMcpConflicts('codex', target, env)
    assert.deepEqual(cleanedCodex.removed, ['foo.tabby', 'singleq', 'tabby'])
    assert.deepEqual(cleanedCodex.status.legacyConflicts, [])
    const codexAfter = fs.readFileSync(path.join(homeDir, '.codex', 'config.toml'), 'utf8')
    assert.doesNotMatch(codexAfter, /\[mcp_servers\.tabby\]/)
    assert.doesNotMatch(codexAfter, /\[mcp_servers\.tabby\.http_headers\]/)
    assert.doesNotMatch(codexAfter, /\[\[mcp_servers\.tabby\.tools\]\]/)
    assert.doesNotMatch(codexAfter, /foo\.tabby/)
    assert.doesNotMatch(codexAfter, /singleq/)
    assert.match(codexAfter, /# keep comment/)
    assert.match(codexAfter, /\[mcp_servers\.foo\]/)
    assert.match(codexAfter, /\[mcp_servers\.keep_me\]/)
    assert.match(codexAfter, /\[mcp_servers\.tabby-space\]/)

    // Co-installed Tabby plugin detection checks OS Tabby plugins directory.
    assert.equal(inspectLegacyTabbyMcpPlugin(env).installed, false)
    const legacyPluginDir = path.join(homeDir, 'Library', 'Application Support', 'tabby', 'plugins', 'node_modules', 'tabby-mcp-server')
    fs.mkdirSync(legacyPluginDir, { recursive: true })
    fs.writeFileSync(path.join(legacyPluginDir, 'package.json'), '{"name":"tabby-mcp-server","version":"1.9.0"}')
    const pluginCheck = inspectLegacyTabbyMcpPlugin(env)
    assert.equal(pluginCheck.installed, true)
    assert.equal(pluginCheck.pluginPath, legacyPluginDir)
})

test('installMcpClient refuses overwriting symlink configs and enforces 0600 mode when auth token is set', (t) => {
    const { homeDir, env } = createTempEnv(t)
    const decoy = path.join(homeDir, 'decoy.json')
    fs.writeFileSync(decoy, '{"keep":true}', 'utf8')
    const claudeLink = path.join(homeDir, '.claude.json')
    fs.symlinkSync(decoy, claudeLink)

    const tokenVal = ['demo-', 'local-', 'tok'].join('')
    assert.throws(
        () => installMcpClient('claude-code', { port: 14232, authToken: tokenVal }, env),
        /symbolic link/i,
    )
    assert.equal(fs.readFileSync(decoy, 'utf8'), '{"keep":true}')

    fs.unlinkSync(claudeLink)
    const installed = installMcpClient('claude-code', { port: 14232, authToken: tokenVal }, env)
    assert.equal(installed.state, 'installed')
    if (process.platform !== 'win32') {
        assert.equal(fs.statSync(claudeLink).mode & 0o777, 0o600)
    }
})
