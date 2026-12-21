import { randomUUID } from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { DEFAULT_MCP_PORT, parseMcpPort } from '../types'

export type McpClientId =
    | 'claude-code'
    | 'codex'
    | 'agy'
    | 'cursor'
    | 'windsurf'
    | 'vscode'

export type McpInstallState = 'installed' | 'outdated' | 'not_installed' | 'error'

export interface McpTargetConfig {
    port: number
    authToken?: string
}

export interface McpInstallerEnv {
    homeDir?: string
    platform?: NodeJS.Platform
    appDataDir?: string
    pathEnv?: string
}

export interface McpClientStatus {
    id: McpClientId
    name: string
    configPath: string
    displayPath: string
    detected: boolean
    state: McpInstallState
    installedUrl: string | null
    legacyConflicts: string[]
    error: string | null
}

export interface LegacyPluginConflictStatus {
    installed: boolean
    pluginPath: string | null
}

export interface McpInstallBatchResult {
    installed: McpClientId[]
    failed: Array<{ id: McpClientId, error: string }>
}

interface ClientSpec {
    id: McpClientId
    name: string
    format: 'json' | 'toml'
    rootKey?: 'mcpServers' | 'servers'
    urlField?: 'url' | 'serverUrl'
    includeTypeHttp?: boolean
    cliNames?: string[]
    resolvePaths (env: ResolvedEnv): { configPath: string, displayPath: string, detectDirs: string[] }
}

interface ResolvedEnv {
    homeDir: string
    platform: NodeJS.Platform
    appDataDir: string
    searchPath: string
}

export const MCP_SERVER_NAME = 'tabby-space'

const CLIENT_SPECS: readonly ClientSpec[] = [
    {
        id: 'claude-code',
        name: 'Claude Code',
        format: 'json',
        rootKey: 'mcpServers',
        urlField: 'url',
        includeTypeHttp: true,
        cliNames: ['claude'],
        resolvePaths: (env) => ({
            configPath: path.join(env.homeDir, '.claude.json'),
            displayPath: '~/.claude.json',
            detectDirs: [path.join(env.homeDir, '.claude')],
        }),
    },
    {
        id: 'codex',
        name: 'Codex CLI',
        format: 'toml',
        cliNames: ['codex'],
        resolvePaths: (env) => ({
            configPath: path.join(env.homeDir, '.codex', 'config.toml'),
            displayPath: '~/.codex/config.toml',
            detectDirs: [path.join(env.homeDir, '.codex')],
        }),
    },
    {
        id: 'agy',
        name: 'Antigravity (agy)',
        format: 'json',
        rootKey: 'mcpServers',
        urlField: 'url',
        cliNames: ['agy'],
        resolvePaths: (env) => ({
            configPath: path.join(env.homeDir, '.gemini', 'config', 'mcp_config.json'),
            displayPath: '~/.gemini/config/mcp_config.json',
            detectDirs: [
                path.join(env.homeDir, '.gemini', 'config'),
                path.join(env.homeDir, '.gemini', 'antigravity'),
                path.join(env.homeDir, '.gemini', 'antigravity-cli'),
            ],
        }),
    },
    {
        id: 'cursor',
        name: 'Cursor',
        format: 'json',
        rootKey: 'mcpServers',
        urlField: 'url',
        cliNames: ['cursor'],
        resolvePaths: (env) => ({
            configPath: path.join(env.homeDir, '.cursor', 'mcp.json'),
            displayPath: '~/.cursor/mcp.json',
            detectDirs: [path.join(env.homeDir, '.cursor')],
        }),
    },
    {
        id: 'windsurf',
        name: 'Windsurf',
        format: 'json',
        rootKey: 'mcpServers',
        urlField: 'serverUrl',
        cliNames: ['windsurf'],
        resolvePaths: (env) => ({
            configPath: path.join(env.homeDir, '.codeium', 'windsurf', 'mcp_config.json'),
            displayPath: '~/.codeium/windsurf/mcp_config.json',
            detectDirs: [path.join(env.homeDir, '.codeium', 'windsurf')],
        }),
    },
    {
        id: 'vscode',
        name: 'VS Code',
        format: 'json',
        rootKey: 'servers',
        urlField: 'url',
        includeTypeHttp: true,
        cliNames: ['code'],
        resolvePaths: (env) => resolveVsCodePaths(env),
    },
]

function resolveVsCodePaths (env: ResolvedEnv): { configPath: string, displayPath: string, detectDirs: string[] } {
    if (env.platform === 'darwin') {
        const dir = path.join(env.homeDir, 'Library', 'Application Support', 'Code', 'User')
        return {
            configPath: path.join(dir, 'mcp.json'),
            displayPath: '~/Library/Application Support/Code/User/mcp.json',
            detectDirs: [dir],
        }
    }
    if (env.platform === 'win32') {
        const dir = path.join(env.appDataDir, 'Code', 'User')
        return {
            configPath: path.join(dir, 'mcp.json'),
            displayPath: '%APPDATA%/Code/User/mcp.json',
            detectDirs: [dir],
        }
    }
    const dir = path.join(env.homeDir, '.config', 'Code', 'User')
    return {
        configPath: path.join(dir, 'mcp.json'),
        displayPath: '~/.config/Code/User/mcp.json',
        detectDirs: [dir],
    }
}

function resolveEnv (env?: McpInstallerEnv): ResolvedEnv {
    const homeDir = env?.homeDir ?? os.homedir()
    const platform = env?.platform ?? process.platform
    const appDataDir = env?.appDataDir ?? process.env.APPDATA ?? path.join(homeDir, 'AppData', 'Roaming')
    const basePath = env?.pathEnv ?? process.env.PATH ?? ''
    const extraDirs = platform === 'win32'
        ? []
        : ['/opt/homebrew/bin', '/usr/local/bin', path.join(homeDir, '.local', 'bin')]
    const searchPath = [basePath, ...extraDirs].filter(Boolean).join(path.delimiter)
    return { homeDir, platform, appDataDir, searchPath }
}

function buildTargetUrl (target: McpTargetConfig): string {
    const port = parseMcpPort(target.port) ?? DEFAULT_MCP_PORT
    return `http://127.0.0.1:${port}/space`
}

function normalizeToken (target: McpTargetConfig): string {
    return (target.authToken ?? '').trim()
}

function findSpec (clientId: McpClientId): ClientSpec {
    const spec = CLIENT_SPECS.find(item => item.id === clientId)
    if (!spec) {
        throw new Error(`Unknown MCP client: ${clientId}`)
    }
    return spec
}

function isRegularFile (filePath: string): boolean {
    try {
        return fs.statSync(filePath).isFile()
    } catch {
        return false
    }
}

function hasExecutableInDir (dir: string, names: string[], exts: string[]): boolean {
    for (const name of names) {
        if (exts.some(ext => isRegularFile(path.join(dir, name + ext)))) {
            return true
        }
    }
    return false
}

function hasExecutable (names: string[] | undefined, env: ResolvedEnv): boolean {
    if (!names || names.length === 0) {
        return false
    }
    const dirs = env.searchPath.split(path.delimiter).filter(Boolean)
    const exts = env.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
    return dirs.some(dir => hasExecutableInDir(dir, names, exts))
}

function detectClient (spec: ClientSpec, configPath: string, detectDirs: string[], env: ResolvedEnv): boolean {
    if (fs.existsSync(configPath)) {
        return true
    }
    if (detectDirs.some(dir => fs.existsSync(dir))) {
        return true
    }
    return hasExecutable(spec.cliNames, env)
}

function readJsonObject (filePath: string): Record<string, unknown> {
    if (!fs.existsSync(filePath)) {
        return {}
    }
    const raw = fs.readFileSync(filePath, 'utf8').trim()
    if (!raw) {
        return {}
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`Expected JSON object in ${filePath}`)
    }
    return parsed as Record<string, unknown>
}

function writeFileAtomic (filePath: string, content: string, sensitive: boolean): void {
    try {
        const targetStat = fs.lstatSync(filePath)
        if (targetStat.isSymbolicLink()) {
            throw new Error(`Refusing to overwrite symbolic link config: ${filePath}`)
        }
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw err
        }
    }
    const dir = path.dirname(filePath)
    fs.mkdirSync(dir, { recursive: true, ...(sensitive ? { mode: 0o700 } : {}) })
    let mode = sensitive ? 0o600 : 0o644
    try {
        const existing = fs.lstatSync(filePath)
        mode = sensitive ? 0o600 : (existing.mode & 0o777)
    } catch {
        // New file uses default permissions.
    }
    const tmp = path.join(dir, `.tabby-space-${randomUUID()}.tmp`)
    try {
        fs.writeFileSync(tmp, content, { encoding: 'utf8', mode, flag: 'wx' })
        if (sensitive && process.platform !== 'win32') {
            fs.chmodSync(tmp, 0o600)
        }
        fs.renameSync(tmp, filePath)
    } catch (err) {
        try {
            fs.rmSync(tmp, { force: true })
        } catch {
            // Best-effort temp cleanup.
        }
        throw err
    }
}

function buildJsonEntry (spec: ClientSpec, url: string, token: string): Record<string, unknown> {
    const entry: Record<string, unknown> = {}
    if (spec.includeTypeHttp) {
        entry.type = 'http'
    }
    entry[spec.urlField ?? 'url'] = url
    if (token) {
        entry.headers = { Authorization: `Bearer ${token}` }
    }
    return entry
}

function inspectJsonClient (
    spec: ClientSpec,
    configPath: string,
    targetUrl: string,
    token: string,
): { state: McpInstallState, installedUrl: string | null, legacyConflicts: string[], error: string | null } {
    if (!fs.existsSync(configPath)) {
        return { state: 'not_installed', installedUrl: null, legacyConflicts: [], error: null }
    }
    try {
        const doc = readJsonObject(configPath)
        const rootKey = spec.rootKey ?? 'mcpServers'
        const section = doc[rootKey]
        if (!section || typeof section !== 'object' || Array.isArray(section)) {
            return { state: 'not_installed', installedUrl: null, legacyConflicts: [], error: null }
        }
        const sectionMap = section as Record<string, unknown>
        const legacyConflicts = detectLegacyJsonConflicts(sectionMap)
        const entry = sectionMap[MCP_SERVER_NAME]
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            return { state: 'not_installed', installedUrl: null, legacyConflicts, error: null }
        }
        const rec = entry as Record<string, unknown>
        const urlKey = spec.urlField ?? 'url'
        const hasCanonicalUrl = typeof rec[urlKey] === 'string'
        const installedUrl = hasCanonicalUrl
            ? rec[urlKey] as string
            : typeof rec.url === 'string'
                ? rec.url as string
                : typeof rec.serverUrl === 'string'
                    ? rec.serverUrl as string
                    : null
        const headers = rec.headers && typeof rec.headers === 'object' && !Array.isArray(rec.headers)
            ? rec.headers as Record<string, unknown>
            : null
        const installedAuth = typeof headers?.Authorization === 'string' ? headers.Authorization : ''
        const expectedAuth = token ? `Bearer ${token}` : ''
        const typeOk = !spec.includeTypeHttp || rec.type === 'http'
        const noLegacyTransportField = rec.transport === undefined || rec.transport === 'http' || rec.transport === 'streamable-http'
        const matches = hasCanonicalUrl && installedUrl === targetUrl && installedAuth === expectedAuth && typeOk && noLegacyTransportField
        return { state: matches ? 'installed' : 'outdated', installedUrl, legacyConflicts, error: null }
    } catch (err) {
        return { state: 'error', installedUrl: null, legacyConflicts: [], error: (err as Error).message }
    }
}

const LEGACY_TABBY_MCP_NAMES = new Set(['tabby', 'tabby-mcp', 'tabby_mcp', 'tabby-mcp-server'])
const LEGACY_PORT_5555_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):5555(?:\/|$)/i

function isLegacyTabbyMcpUrlOrArg (val: unknown): boolean {
    if (typeof val !== 'string') {
        return false
    }
    const trimmed = val.trim()
    return LEGACY_PORT_5555_RE.test(trimmed) || trimmed.toLowerCase().includes('tabby-mcp-server')
}

function isLegacyTabbyMcpJsonEntry (key: string, value: unknown): boolean {
    if (key === MCP_SERVER_NAME) {
        return false
    }
    if (LEGACY_TABBY_MCP_NAMES.has(key.trim().toLowerCase())) {
        return true
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }
    const rec = value as Record<string, unknown>
    if (isLegacyTabbyMcpUrlOrArg(rec.url) || isLegacyTabbyMcpUrlOrArg(rec.serverUrl) || isLegacyTabbyMcpUrlOrArg(rec.command)) {
        return true
    }
    if (Array.isArray(rec.args) && rec.args.some(item => isLegacyTabbyMcpUrlOrArg(item))) {
        return true
    }
    return false
}

function detectLegacyJsonConflicts (section: Record<string, unknown>): string[] {
    const conflicts: string[] = []
    for (const [key, value] of Object.entries(section)) {
        if (isLegacyTabbyMcpJsonEntry(key, value)) {
            conflicts.push(key)
        }
    }
    return conflicts
}

const TOML_TABLE_RE = /^\s*(?:\[\[([^\]]+)\]\]|\[([^\]]+)\])\s*(?:#.*)?$/

function isTabbySpaceTomlHeader (header: string): boolean {
    const clean = header.trim().replace(/["']/g, '')
    return clean === `mcp_servers.${MCP_SERVER_NAME}` || clean.startsWith(`mcp_servers.${MCP_SERVER_NAME}.`)
}

function escapeTomlString (value: string): string {
    return value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\r/g, '\\r')
        .replace(/\n/g, '\\n')
}

function unescapeTomlString (raw: string): string {
    return raw.replace(/\\"/g, '"').replace(/\\\\/g, '\\')
}

function renderCodexTomlBlock (url: string, token: string): string {
    const lines = [
        `[mcp_servers.${MCP_SERVER_NAME}]`,
        `url = "${escapeTomlString(url)}"`,
    ]
    if (token) {
        lines.push('')
        lines.push(`[mcp_servers.${MCP_SERVER_NAME}.http_headers]`)
        lines.push(`Authorization = "Bearer ${escapeTomlString(token)}"`)
    }
    return lines.join('\n')
}

export function stripCodexTomlSection (content: string): { text: string, found: boolean, url: string | null, auth: string } {
    const lines = content.split(/\r?\n/)
    const kept: string[] = []
    let inTarget = false
    let inHeaders = false
    let found = false
    let url: string | null = null
    let auth = ''

    for (const line of lines) {
        const tableMatch = TOML_TABLE_RE.exec(line)
        if (tableMatch) {
            const isArrayTable = Boolean(tableMatch[1])
            const header = (tableMatch[1] ?? tableMatch[2]).trim()
            if (!isArrayTable && isTabbySpaceTomlHeader(header)) {
                inTarget = true
                inHeaders = header.replace(/["']/g, '').endsWith('.http_headers')
                found = true
                continue
            }
            inTarget = false
            inHeaders = false
        }
        if (inTarget) {
            if (!inHeaders) {
                const urlMatch = /^\s*url\s*=\s*"((?:\\.|[^"\\])*)"/.exec(line)
                if (urlMatch) {
                    url = unescapeTomlString(urlMatch[1])
                }
            } else {
                const authMatch = /^\s*"?Authorization"?\s*=\s*"((?:\\.|[^"\\])*)"/.exec(line)
                if (authMatch) {
                    auth = unescapeTomlString(authMatch[1])
                }
            }
            continue
        }
        kept.push(line)
    }

    const trimmed = kept.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()
    return { text: trimmed ? `${trimmed}\n` : '', found, url, auth }
}

function extractTomlMcpServerKey (header: string): { key: string, isSubtable: boolean } | null {
    const prefixMatch = /^(?:mcp_servers|"mcp_servers"|'mcp_servers')\s*\.\s*/.exec(header.trim())
    if (!prefixMatch) {
        return null
    }
    const rest = header.trim().slice(prefixMatch[0].length)
    if (!rest) {
        return null
    }
    if (rest.startsWith('"')) {
        let i = 1
        while (i < rest.length) {
            if (rest[i] === '\\') {
                i += 2
                continue
            }
            if (rest[i] === '"') {
                const key = unescapeTomlString(rest.slice(1, i))
                const after = rest.slice(i + 1).trim()
                if (!key || (after && !after.startsWith('.'))) {
                    return null
                }
                return { key, isSubtable: after.startsWith('.') }
            }
            i++
        }
        return null
    }
    if (rest.startsWith("'")) {
        const closeIdx = rest.indexOf("'", 1)
        if (closeIdx === -1) {
            return null
        }
        const key = rest.slice(1, closeIdx)
        const after = rest.slice(closeIdx + 1).trim()
        if (!key || (after && !after.startsWith('.'))) {
            return null
        }
        return { key, isSubtable: after.startsWith('.') }
    }
    const bareMatch = /^([^.\s"']+)(.*)$/.exec(rest)
    if (!bareMatch) {
        return null
    }
    const key = bareMatch[1]
    const after = bareMatch[2].trim()
    if (after && !after.startsWith('.')) {
        return null
    }
    return { key, isSubtable: after.startsWith('.') }
}

function extractTomlStringValues (line: string): string[] {
    const values: string[] = []
    let i = 0
    while (i < line.length) {
        const ch = line[i]
        if (ch === '#') {
            break
        }
        if (ch === '"') {
            let j = i + 1
            while (j < line.length) {
                if (line[j] === '\\') {
                    j += 2
                    continue
                }
                if (line[j] === '"') {
                    values.push(unescapeTomlString(line.slice(i + 1, j)))
                    j++
                    break
                }
                j++
            }
            i = j
            continue
        }
        if (ch === "'") {
            const closeIdx = line.indexOf("'", i + 1)
            if (closeIdx === -1) {
                break
            }
            values.push(line.slice(i + 1, closeIdx))
            i = closeIdx + 1
            continue
        }
        i++
    }
    return values
}

function detectLegacyCodexConflicts (content: string): string[] {
    const conflicts = new Set<string>()
    let activeServer: string | null = null

    for (const line of content.split(/\r?\n/)) {
        const tableMatch = TOML_TABLE_RE.exec(line)
        if (tableMatch) {
            const header = (tableMatch[1] ?? tableMatch[2]).trim()
            const parsed = extractTomlMcpServerKey(header)
            activeServer = parsed ? parsed.key : null
            if (activeServer && activeServer !== MCP_SERVER_NAME && LEGACY_TABBY_MCP_NAMES.has(activeServer.toLowerCase())) {
                conflicts.add(activeServer)
            }
            continue
        }
        if (activeServer && activeServer !== MCP_SERVER_NAME) {
            for (const strVal of extractTomlStringValues(line)) {
                if (isLegacyTabbyMcpUrlOrArg(strVal)) {
                    conflicts.add(activeServer)
                }
            }
        }
    }
    return Array.from(conflicts)
}

function stripNamedCodexServers (content: string, serverKeys: ReadonlySet<string>): string {
    const lines = content.split(/\r?\n/)
    const kept: string[] = []
    let skipSection = false

    for (const line of lines) {
        const tableMatch = TOML_TABLE_RE.exec(line)
        if (tableMatch) {
            const header = (tableMatch[1] ?? tableMatch[2]).trim()
            const parsed = extractTomlMcpServerKey(header)
            skipSection = Boolean(parsed && serverKeys.has(parsed.key))
            if (skipSection) {
                continue
            }
        }
        if (!skipSection) {
            kept.push(line)
        }
    }
    const trimmed = kept.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()
    return trimmed ? `${trimmed}\n` : ''
}

function inspectTomlClient (
    configPath: string,
    targetUrl: string,
    token: string,
): { state: McpInstallState, installedUrl: string | null, legacyConflicts: string[], error: string | null } {
    if (!fs.existsSync(configPath)) {
        return { state: 'not_installed', installedUrl: null, legacyConflicts: [], error: null }
    }
    try {
        const raw = fs.readFileSync(configPath, 'utf8')
        const legacyConflicts = detectLegacyCodexConflicts(raw)
        const parsed = stripCodexTomlSection(raw)
        if (!parsed.found) {
            return { state: 'not_installed', installedUrl: null, legacyConflicts, error: null }
        }
        const expectedAuth = token ? `Bearer ${token}` : ''
        const matches = parsed.url === targetUrl && parsed.auth === expectedAuth
        return { state: matches ? 'installed' : 'outdated', installedUrl: parsed.url, legacyConflicts, error: null }
    } catch (err) {
        return { state: 'error', installedUrl: null, legacyConflicts: [], error: (err as Error).message }
    }
}

export function inspectMcpClients (target: McpTargetConfig, env?: McpInstallerEnv): McpClientStatus[] {
    const resolved = resolveEnv(env)
    const targetUrl = buildTargetUrl(target)
    const token = normalizeToken(target)

    const statuses = CLIENT_SPECS.map((spec): McpClientStatus => {
        const { configPath, displayPath, detectDirs } = spec.resolvePaths(resolved)
        const detected = detectClient(spec, configPath, detectDirs, resolved)
        const inspection = spec.format === 'toml'
            ? inspectTomlClient(configPath, targetUrl, token)
            : inspectJsonClient(spec, configPath, targetUrl, token)
        return {
            id: spec.id,
            name: spec.name,
            configPath,
            displayPath,
            detected: detected || inspection.state === 'installed' || inspection.state === 'outdated' || inspection.legacyConflicts.length > 0,
            state: inspection.state,
            installedUrl: inspection.installedUrl,
            legacyConflicts: inspection.legacyConflicts,
            error: inspection.error,
        }
    })

    // Show detected or already-configured clients first, preserving canonical order inside each group.
    return statuses.sort((a, b) => Number(b.detected) - Number(a.detected))
}

export function installMcpClient (
    clientId: McpClientId,
    target: McpTargetConfig,
    env?: McpInstallerEnv,
): McpClientStatus {
    const resolved = resolveEnv(env)
    const spec = findSpec(clientId)
    const { configPath } = spec.resolvePaths(resolved)
    const targetUrl = buildTargetUrl(target)
    const token = normalizeToken(target)

    if (spec.format === 'toml') {
        const existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : ''
        const stripped = stripCodexTomlSection(existing).text
        const block = renderCodexTomlBlock(targetUrl, token)
        const next = stripped ? `${stripped}\n${block}\n` : `${block}\n`
        writeFileAtomic(configPath, next, Boolean(token))
    } else {
        const doc = readJsonObject(configPath)
        const rootKey = spec.rootKey ?? 'mcpServers'
        const rawSection = doc[rootKey]
        if (rawSection !== undefined && (!rawSection || typeof rawSection !== 'object' || Array.isArray(rawSection))) {
            throw new Error(`Expected '${rootKey}' object in ${configPath}`)
        }
        const section: Record<string, unknown> = rawSection ? { ...(rawSection as Record<string, unknown>) } : {}
        section[MCP_SERVER_NAME] = buildJsonEntry(spec, targetUrl, token)
        doc[rootKey] = section
        writeFileAtomic(configPath, `${JSON.stringify(doc, null, 2)}\n`, Boolean(token))
    }

    return inspectMcpClients(target, env).find(item => item.id === clientId)!
}

export function uninstallMcpClient (
    clientId: McpClientId,
    target: McpTargetConfig,
    env?: McpInstallerEnv,
): McpClientStatus {
    const resolved = resolveEnv(env)
    const spec = findSpec(clientId)
    const { configPath } = spec.resolvePaths(resolved)

    if (fs.existsSync(configPath)) {
        if (spec.format === 'toml') {
            const existing = fs.readFileSync(configPath, 'utf8')
            const stripped = stripCodexTomlSection(existing)
            if (stripped.found) {
                writeFileAtomic(configPath, stripped.text, false)
            }
        } else {
            const doc = readJsonObject(configPath)
            const rootKey = spec.rootKey ?? 'mcpServers'
            const rawSection = doc[rootKey]
            if (rawSection && typeof rawSection === 'object' && !Array.isArray(rawSection)) {
                const section = { ...(rawSection as Record<string, unknown>) }
                if (Object.prototype.hasOwnProperty.call(section, MCP_SERVER_NAME)) {
                    delete section[MCP_SERVER_NAME]
                    doc[rootKey] = section
                    writeFileAtomic(configPath, `${JSON.stringify(doc, null, 2)}\n`, false)
                }
            }
        }
    }

    return inspectMcpClients(target, env).find(item => item.id === clientId)!
}

export interface McpInstallBatchOptions {
    /** Re-write and re-sync already-installed detected clients as well. */
    force?: boolean
}

export function installAllDetectedMcpClients (
    target: McpTargetConfig,
    env?: McpInstallerEnv,
    options?: McpInstallBatchOptions,
): McpInstallBatchResult {
    const statuses = inspectMcpClients(target, env)
    const targets = statuses.filter(item => item.detected && (options?.force || item.state !== 'installed'))
    const installed: McpClientId[] = []
    const failed: Array<{ id: McpClientId, error: string }> = []

    for (const client of targets) {
        try {
            installMcpClient(client.id, target, env)
            installed.push(client.id)
        } catch (err) {
            failed.push({ id: client.id, error: (err as Error).message })
        }
    }
    return { installed, failed }
}

export function removeLegacyMcpConflicts (
    clientId: McpClientId,
    target: McpTargetConfig,
    env?: McpInstallerEnv,
): { removed: string[], status: McpClientStatus } {
    const resolved = resolveEnv(env)
    const spec = findSpec(clientId)
    const { configPath } = spec.resolvePaths(resolved)
    const removed: string[] = []

    if (fs.existsSync(configPath)) {
        if (spec.format === 'toml') {
            const existing = fs.readFileSync(configPath, 'utf8')
            const conflicts = detectLegacyCodexConflicts(existing)
            if (conflicts.length > 0) {
                const next = stripNamedCodexServers(existing, new Set(conflicts))
                writeFileAtomic(configPath, next, false)
                removed.push(...conflicts)
            }
        } else {
            const doc = readJsonObject(configPath)
            const rootKey = spec.rootKey ?? 'mcpServers'
            const rawSection = doc[rootKey]
            if (rawSection && typeof rawSection === 'object' && !Array.isArray(rawSection)) {
                const section = { ...(rawSection as Record<string, unknown>) }
                const conflicts = detectLegacyJsonConflicts(section)
                if (conflicts.length > 0) {
                    for (const key of conflicts) {
                        delete section[key]
                    }
                    doc[rootKey] = section
                    writeFileAtomic(configPath, `${JSON.stringify(doc, null, 2)}\n`, false)
                    removed.push(...conflicts)
                }
            }
        }
    }

    const status = inspectMcpClients(target, env).find(item => item.id === clientId)!
    return { removed, status }
}

function resolveTabbyPluginsDir (env: ResolvedEnv): string {
    if (env.platform === 'darwin') {
        return path.join(env.homeDir, 'Library', 'Application Support', 'tabby', 'plugins')
    }
    if (env.platform === 'win32') {
        return path.join(env.appDataDir, 'tabby', 'plugins')
    }
    return path.join(env.homeDir, '.config', 'tabby', 'plugins')
}

export function inspectLegacyTabbyMcpPlugin (env?: McpInstallerEnv): LegacyPluginConflictStatus {
    const resolved = resolveEnv(env)
    const pluginDir = path.join(resolveTabbyPluginsDir(resolved), 'node_modules', 'tabby-mcp-server')
    const pkgFile = path.join(pluginDir, 'package.json')
    if (isRegularFile(pkgFile)) {
        return { installed: true, pluginPath: pluginDir }
    }
    return { installed: false, pluginPath: null }
}
