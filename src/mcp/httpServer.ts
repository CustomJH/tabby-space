import { createHash, randomUUID, timingSafeEqual } from 'crypto'
import * as http from 'http'
import { McpToolMode } from '../types'
import { McpProtocolHandler, SUPPORTED_PROTOCOL_VERSIONS } from './protocol'

export type McpServerState = 'stopped' | 'running' | 'port_in_use' | 'error'

export interface McpServerStatus {
    state: McpServerState
    host: string
    port: number
    mcpUrl: string
    sseUrl: string | null
    activeSessions: number
    error: string | null
}

export interface McpHttpServerOptions {
    port: number
    enableLegacySse: boolean
    authToken?: string
    maxConcurrentRequests?: number
    bodyTimeoutMs?: number
    maxAuthFailures?: number
    authWindowMs?: number
}

interface SseClient {
    id: string
    res: http.ServerResponse
    keepAlive: ReturnType<typeof setInterval>
}

const LOOPBACK_HOST = '127.0.0.1'
const MAX_BODY_BYTES = 4 * 1024 * 1024
const MAX_STREAMABLE_SESSIONS = 256
export const MAX_STREAMS_PER_SESSION = 4
export const MAX_JSONRPC_BATCH_SIZE = 32
export const DEFAULT_MAX_CONCURRENT_REQUESTS = 32
const DEFAULT_BODY_TIMEOUT_MS = 15_000
const DEFAULT_MAX_AUTH_FAILURES = 20
const DEFAULT_AUTH_WINDOW_MS = 10_000
const HEADERS_TIMEOUT_MS = 15_000
const SSE_KEEPALIVE_MS = 25_000

export class McpHttpServer {
    private server: http.Server | null = null
    private status: McpServerStatus
    private sessions = new Set<string>()
    private streamableSessionToolModes = new Map<string, McpToolMode>()
    private streamableStreams = new Map<string, Set<SseClient>>()
    private legacySseClients = new Map<string, SseClient>()
    private legacySseToolModes = new Map<string, McpToolMode>()
    private listeners = new Set<(status: McpServerStatus) => void>()
    private options: McpHttpServerOptions
    private inFlightSlots = 0
    private authFailureTimestamps: number[] = []

    constructor (
        private readonly protocol: McpProtocolHandler,
        initialOptions: McpHttpServerOptions,
    ) {
        this.options = { ...initialOptions }
        this.status = this.buildStatus('stopped', null)
    }

    subscribeStatus (listener: (status: McpServerStatus) => void): () => void {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    getStatus (): McpServerStatus {
        return {
            ...this.status,
            activeSessions: this.sessions.size + this.legacySseClients.size,
        }
    }

    async start (nextOptions?: Partial<McpHttpServerOptions>): Promise<McpServerStatus> {
        if (nextOptions) {
            this.options = { ...this.options, ...nextOptions }
        }
        if (this.server) {
            await this.stop()
        }

        const port = validatePort(this.options.port)
        this.options.port = port
        this.authFailureTimestamps = []
        this.inFlightSlots = 0

        const server = http.createServer((req, res) => {
            void this.handleHttpRequest(req, res).catch(() => {
                if (!res.headersSent) {
                    this.writeJson(res, 500, { error: 'Internal server error' })
                } else if (!res.writableEnded) {
                    res.end()
                }
            })
        })
        server.headersTimeout = HEADERS_TIMEOUT_MS
        // Disable overall requestTimeout so long-lived SSE streams stay open.
        server.requestTimeout = 0
        this.server = server

        return new Promise<McpServerStatus>((resolve) => {
            const onError = (err: NodeJS.ErrnoException): void => {
                server.removeListener('listening', onListening)
                this.server = null
                if (err.code === 'EADDRINUSE') {
                    this.updateStatus('port_in_use', `Port ${port} is already in use (another Tabby window or service may be listening)`)
                } else {
                    this.updateStatus('error', err.message)
                }
                resolve(this.getStatus())
            }

            const onListening = (): void => {
                server.removeListener('error', onError)
                const addr = server.address()
                if (addr && typeof addr === 'object') {
                    this.options.port = addr.port
                }
                this.updateStatus('running', null)
                resolve(this.getStatus())
            }

            server.once('error', onError)
            server.once('listening', onListening)
            server.listen(port, LOOPBACK_HOST)
        })
    }

    notifyToolsListChanged (): void {
        const notification = JSON.stringify({
            jsonrpc: '2.0',
            method: 'notifications/tools/list_changed',
        })
        const frame = `event: message\ndata: ${notification}\n\n`
        const writeFrame = (client: SseClient): void => {
            if (client.res.writableEnded || client.res.destroyed) {
                return
            }
            try {
                client.res.write(frame)
            } catch {
                // Ignore broken SSE sockets so one dropped client never aborts config save or sibling notifications.
            }
        }
        for (const set of this.streamableStreams.values()) {
            for (const client of set) {
                writeFrame(client)
            }
        }
        for (const client of this.legacySseClients.values()) {
            writeFrame(client)
        }
    }

    async stop (): Promise<void> {
        for (const client of this.legacySseClients.values()) {
            this.closeSseClient(client)
        }
        this.legacySseClients.clear()
        this.legacySseToolModes.clear()

        for (const set of this.streamableStreams.values()) {
            for (const client of set) {
                this.closeSseClient(client)
            }
        }
        this.streamableStreams.clear()
        this.sessions.clear()
        this.streamableSessionToolModes.clear()
        this.authFailureTimestamps = []
        this.inFlightSlots = 0

        const server = this.server
        this.server = null
        if (server) {
            server.closeAllConnections?.()
            await new Promise<void>((resolve) => {
                server.close(() => resolve())
            })
        }
        this.updateStatus('stopped', null)
    }

    private applyCorsHeaders (res: http.ServerResponse, origin: string | undefined): void {
        if (origin) {
            res.setHeader('Access-Control-Allow-Origin', origin)
            res.setHeader('Vary', 'Origin')
        }
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version')
        res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version')
    }

    private async handleHttpRequest (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
        if (countRawHeader(req, 'host') !== 1) {
            this.writeJson(res, 403, { error: 'Forbidden Host: missing or duplicate Host header' })
            return
        }
        const hostHeader = readHeader(req, 'host')
        if (!isAllowedLoopbackHost(hostHeader, this.options.port)) {
            this.writeJson(res, 403, { error: 'Forbidden Host: loopback access only' })
            return
        }

        const origin = req.headers.origin
        if (!isAllowedLoopbackOrigin(origin)) {
            this.writeJson(res, 403, { error: 'Forbidden Origin: loopback access only' })
            return
        }

        this.applyCorsHeaders(res, origin)
        if (req.method === 'OPTIONS') {
            res.writeHead(204)
            res.end()
            return
        }

        let url: URL
        try {
            url = new URL(req.url ?? '/', `http://${LOOPBACK_HOST}:${this.options.port}`)
        } catch {
            this.writeJson(res, 400, { error: 'Malformed request URL' })
            return
        }

        if (req.method === 'GET' && url.pathname === '/health') {
            const authRequired = Boolean((this.options.authToken ?? '').trim())
            if (authRequired && !this.isAuthorized(req)) {
                this.writeJson(res, 200, {
                    ok: true,
                    name: 'tabby-space',
                    authRequired: true,
                })
                return
            }
            this.writeJson(res, 200, {
                ok: true,
                name: 'tabby-space',
                authRequired,
                version: '0.3.6',
                transport: 'streamable-http',
                recommendedEndpoint: this.status.mcpUrl,
                toolMode: this.protocol.getToolMode(),
                ...this.getStatus(),
            })
            return
        }

        if (!this.isAuthorized(req)) {
            if (this.recordAndCheckAuthThrottle()) {
                const retryAfterSec = Math.max(1, Math.ceil(this.getAuthWindowMs() / 1000))
                res.setHeader('Retry-After', String(retryAfterSec))
                res.setHeader('Connection', 'close')
                this.writeJson(res, 429, { error: 'Too many failed authentication attempts; retry later' }, () => req.destroy())
                return
            }
            this.writeJson(res, 401, { error: 'Unauthorized: invalid or missing Bearer token' })
            return
        }

        if (url.pathname === '/space' || url.pathname === '/mcp') {
            await this.handleStreamableMcp(req, res, parseToolModeQuery(url))
            return
        }

        if (url.pathname === '/sse' || url.pathname === '/messages') {
            if (!this.options.enableLegacySse) {
                this.writeJson(res, 404, {
                    error: `Legacy SSE (/sse) is disabled. Connect via Streamable HTTP (Recommended): ${this.status.mcpUrl}`,
                })
                return
            }
            if (url.pathname === '/sse' && req.method === 'GET') {
                this.handleLegacySse(req, res, parseToolModeQuery(url))
                return
            }
            if (url.pathname === '/messages' && req.method === 'POST') {
                await this.handleLegacyMessage(req, res, url)
                return
            }
        }

        this.writeJson(res, 404, { error: `Not found: ${req.method} ${url.pathname}` })
    }

    private async handleStreamableMcp (
        req: http.IncomingMessage,
        res: http.ServerResponse,
        toolModeOverride?: McpToolMode,
    ): Promise<void> {
        const headerSessionId = readHeader(req, 'mcp-session-id')

        if (req.method === 'DELETE') {
            this.terminateStreamableSession(headerSessionId)
            res.writeHead(204)
            res.end()
            return
        }

        if (req.method === 'GET') {
            this.handleStreamableGet(req, res, headerSessionId)
            return
        }

        if (req.method !== 'POST') {
            res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS')
            this.writeJson(res, 405, { error: 'Method Not Allowed' })
            return
        }

        if (!isJsonContentType(readHeader(req, 'content-type'))) {
            this.writeJson(res, 415, { error: 'Unsupported Media Type: Content-Type must be application/json' })
            return
        }

        const maxConcurrent = this.getMaxConcurrentRequests()
        if (this.inFlightSlots >= maxConcurrent) {
            this.writeTooManyRequests(res, true)
            return
        }
        let reservedSlots = 1
        this.inFlightSlots += 1

        try {
            const parsed = await this.readAndParseBody(req, res, true)
            if (!parsed.ok) {
                return
            }
            const body = parsed.body
            if (Array.isArray(body) && body.length === 0) {
                this.writeJson(res, 400, {
                    jsonrpc: '2.0',
                    id: null,
                    error: { code: -32600, message: 'Invalid Request: empty JSON-RPC batch' },
                })
                return
            }
            if (Array.isArray(body) && body.length > MAX_JSONRPC_BATCH_SIZE) {
                this.writeJson(res, 400, {
                    jsonrpc: '2.0',
                    id: null,
                    error: { code: -32600, message: `Invalid Request: JSON-RPC batch exceeds limit of ${MAX_JSONRPC_BATCH_SIZE}` },
                })
                return
            }

            const messages = Array.isArray(body) ? body : [body]
            const extraSlots = messages.length - 1
            if (extraSlots > 0) {
                if (this.inFlightSlots + extraSlots > maxConcurrent) {
                    this.writeTooManyRequests(res, true)
                    return
                }
                this.inFlightSlots += extraSlots
                reservedSlots += extraSlots
            }

            const sessionId = this.resolveStreamableSession(messages, headerSessionId, toolModeOverride, res)
            if (sessionId === false) {
                return
            }

            const effectiveToolMode = toolModeOverride ?? (sessionId ? this.streamableSessionToolModes.get(sessionId) : undefined)
            const abortController = new AbortController()
            let responseStarted = false
            const onResClose = (): void => {
                if (!responseStarted && !res.writableFinished) {
                    abortController.abort()
                }
            }
            res.on('close', onResClose)
            const responses = []
            const reqCtx = {
                ...(effectiveToolMode ? { toolMode: effectiveToolMode } : {}),
                signal: abortController.signal,
            }
            try {
                for (const msg of messages) {
                    const response = await this.protocol.handleRequest(msg, reqCtx)
                    if (response !== null) {
                        responses.push(response)
                    }
                }
            } finally {
                responseStarted = true
                res.removeListener('close', onResClose)
            }
            if (res.writableEnded || res.destroyed) {
                return
            }
            this.writeStreamablePostResponse(req, res, body, responses, sessionId)
        } finally {
            this.inFlightSlots = Math.max(0, this.inFlightSlots - reservedSlots)
        }
    }

    private terminateStreamableSession (headerSessionId: string | undefined): void {
        if (!headerSessionId) {
            return
        }
        this.sessions.delete(headerSessionId)
        this.streamableSessionToolModes.delete(headerSessionId)
        const streams = this.streamableStreams.get(headerSessionId)
        if (streams) {
            for (const c of streams) {
                this.closeSseClient(c)
            }
            this.streamableStreams.delete(headerSessionId)
        }
    }

    private resolveStreamableSession (
        messages: unknown[],
        headerSessionId: string | undefined,
        toolModeOverride: McpToolMode | undefined,
        res: http.ServerResponse,
    ): string | undefined | false {
        const isInitialize = messages.some(
            m => m && typeof m === 'object' && (m as { method?: unknown }).method === 'initialize',
        )
        let sessionId = headerSessionId
        if (isInitialize) {
            if (!sessionId || !this.sessions.has(sessionId)) {
                if (this.getTotalSessionCount() >= MAX_STREAMABLE_SESSIONS && !this.evictOldestIdleSession()) {
                    this.writeJson(res, 503, {
                        jsonrpc: '2.0',
                        id: null,
                        error: { code: -32000, message: 'Too many active MCP sessions' },
                    })
                    return false
                }
                sessionId = randomUUID()
                this.sessions.add(sessionId)
            }
            if (toolModeOverride) {
                this.streamableSessionToolModes.set(sessionId, toolModeOverride)
            }
            return sessionId
        }
        if (sessionId && !this.sessions.has(sessionId)) {
            this.writeJson(res, 404, { error: 'Unknown or terminated MCP session' })
            return false
        }
        if (sessionId) {
            // Refresh LRU order on active POST calls so busy POST-only sessions are not evicted first.
            this.sessions.delete(sessionId)
            this.sessions.add(sessionId)
        }
        return sessionId
    }

    private writeStreamablePostResponse (
        req: http.IncomingMessage,
        res: http.ServerResponse,
        body: unknown,
        responses: unknown[],
        sessionId: string | undefined,
    ): void {
        if (sessionId) {
            res.setHeader('Mcp-Session-Id', sessionId)
        }
        res.setHeader('MCP-Protocol-Version', SUPPORTED_PROTOCOL_VERSIONS[0])

        if (responses.length === 0) {
            res.writeHead(202)
            res.end()
            return
        }

        const accept = readHeader(req, 'accept') ?? ''
        const prefersSseOnly = accept.includes('text/event-stream')
            && !accept.includes('application/json')
            && !accept.includes('*/*')
        if (prefersSseOnly) {
            res.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-transform',
            })
            for (const item of responses) {
                res.write(`event: message\ndata: ${JSON.stringify(item)}\n\n`)
            }
            res.end()
            return
        }

        const payload = Array.isArray(body) ? responses : responses[0]
        this.writeJson(res, 200, payload)
    }

    private handleStreamableGet (
        req: http.IncomingMessage,
        res: http.ServerResponse,
        headerSessionId: string | undefined,
    ): void {
        const accept = readHeader(req, 'accept') ?? ''
        if (accept && !accept.includes('text/event-stream') && !accept.includes('*/*')) {
            this.writeJson(res, 406, { error: 'Not Acceptable: GET /space requires text/event-stream' })
            return
        }
        if (headerSessionId && !this.sessions.has(headerSessionId)) {
            this.writeJson(res, 404, { error: 'Unknown or terminated MCP session' })
            return
        }
        if (headerSessionId && (this.streamableStreams.get(headerSessionId)?.size ?? 0) >= MAX_STREAMS_PER_SESSION) {
            res.setHeader('Retry-After', '1')
            this.writeJson(res, 429, {
                jsonrpc: '2.0',
                id: null,
                error: { code: -32000, message: `Too many concurrent SSE streams for session (max ${MAX_STREAMS_PER_SESSION})` },
            })
            return
        }
        if (!headerSessionId && this.getTotalSessionCount() >= MAX_STREAMABLE_SESSIONS && !this.evictOldestIdleSession()) {
            this.writeJson(res, 503, {
                jsonrpc: '2.0',
                id: null,
                error: { code: -32000, message: 'Too many active MCP sessions' },
            })
            return
        }
        const sid = headerSessionId || randomUUID()
        this.sessions.delete(sid)
        this.sessions.add(sid)
        res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
            'Mcp-Session-Id': sid,
            'MCP-Protocol-Version': SUPPORTED_PROTOCOL_VERSIONS[0],
        })
        res.write(': connected\n\n')
        const client = this.createSseClient(sid, res, () => {
            const set = this.streamableStreams.get(sid)
            set?.delete(client)
            if (set && set.size === 0) {
                this.streamableStreams.delete(sid)
            }
        })
        let bucket = this.streamableStreams.get(sid)
        if (!bucket) {
            bucket = new Set()
            this.streamableStreams.set(sid, bucket)
        }
        bucket.add(client)
    }

    private handleLegacySse (
        req: http.IncomingMessage,
        res: http.ServerResponse,
        toolModeOverride?: McpToolMode,
    ): void {
        if (this.getTotalSessionCount() >= MAX_STREAMABLE_SESSIONS && !this.evictOldestIdleSession()) {
            this.writeJson(res, 503, { error: 'Too many active MCP sessions' })
            return
        }
        const sid = randomUUID()
        res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
        })
        res.write(`event: endpoint\ndata: /messages?sessionId=${encodeURIComponent(sid)}\n\n`)
        if (toolModeOverride) {
            this.legacySseToolModes.set(sid, toolModeOverride)
        }
        const client = this.createSseClient(sid, res, () => {
            this.legacySseClients.delete(sid)
            this.legacySseToolModes.delete(sid)
        })
        this.legacySseClients.set(sid, client)
    }

    private async handleLegacyMessage (
        req: http.IncomingMessage,
        res: http.ServerResponse,
        url: URL,
    ): Promise<void> {
        const sid = url.searchParams.get('sessionId') ?? ''
        const client = this.legacySseClients.get(sid)
        if (!client) {
            this.writeJson(res, 404, { error: 'Unknown or closed SSE sessionId' })
            return
        }

        if (!isJsonContentType(readHeader(req, 'content-type'))) {
            this.writeJson(res, 415, { error: 'Unsupported Media Type: Content-Type must be application/json' })
            return
        }

        const maxConcurrent = this.getMaxConcurrentRequests()
        if (this.inFlightSlots >= maxConcurrent) {
            this.writeTooManyRequests(res, false)
            return
        }
        let reservedSlots = 1
        this.inFlightSlots += 1

        try {
            const parsed = await this.readAndParseBody(req, res, false)
            if (!parsed.ok) {
                return
            }
            const body = parsed.body
            if (Array.isArray(body) && body.length === 0) {
                this.writeJson(res, 400, { error: 'Invalid Request: empty JSON-RPC batch' })
                return
            }
            if (Array.isArray(body) && body.length > MAX_JSONRPC_BATCH_SIZE) {
                this.writeJson(res, 400, { error: `Invalid Request: JSON-RPC batch exceeds limit of ${MAX_JSONRPC_BATCH_SIZE}` })
                return
            }

            const messages = Array.isArray(body) ? body : [body]
            const extraSlots = messages.length - 1
            if (extraSlots > 0) {
                if (this.inFlightSlots + extraSlots > maxConcurrent) {
                    this.writeTooManyRequests(res, false)
                    return
                }
                this.inFlightSlots += extraSlots
                reservedSlots += extraSlots
            }

            const toolModeOverride = parseToolModeQuery(url) ?? this.legacySseToolModes.get(sid)
            const abortController = new AbortController()
            let responseStarted = false
            const onResClose = (): void => {
                if (!responseStarted && !res.writableFinished) {
                    abortController.abort()
                }
            }
            res.on('close', onResClose)
            const reqCtx = {
                ...(toolModeOverride ? { toolMode: toolModeOverride } : {}),
                signal: abortController.signal,
            }
            try {
                for (const msg of messages) {
                    const response = await this.protocol.handleRequest(msg, reqCtx)
                    if (response !== null && !client.res.writableEnded) {
                        client.res.write(`event: message\ndata: ${JSON.stringify(response)}\n\n`)
                    }
                }
            } finally {
                responseStarted = true
                res.removeListener('close', onResClose)
            }
            if (res.writableEnded || res.destroyed) {
                return
            }
            res.writeHead(202)
            res.end('Accepted')
        } finally {
            this.inFlightSlots = Math.max(0, this.inFlightSlots - reservedSlots)
        }
    }

    private async readAndParseBody (
        req: http.IncomingMessage,
        res: http.ServerResponse,
        jsonRpcFormat: boolean,
    ): Promise<{ ok: true, body: unknown } | { ok: false }> {
        try {
            const body = await readJsonBody(req, this.getBodyTimeoutMs())
            return { ok: true, body }
        } catch (err) {
            if (err instanceof PayloadTooLargeError) {
                res.setHeader('Connection', 'close')
                this.writeJson(res, 413, { error: err.message }, () => req.destroy())
                return { ok: false }
            }
            if (err instanceof RequestBodyTimeoutError) {
                res.setHeader('Connection', 'close')
                if (jsonRpcFormat) {
                    this.writeJson(res, 408, {
                        jsonrpc: '2.0',
                        id: null,
                        error: { code: -32000, message: err.message },
                    }, () => req.destroy())
                } else {
                    this.writeJson(res, 408, { error: err.message }, () => req.destroy())
                }
                return { ok: false }
            }
            if (err instanceof RequestAbortedError) {
                if (!res.writableEnded) {
                    res.end()
                }
                return { ok: false }
            }
            if (jsonRpcFormat) {
                this.writeJson(res, 400, {
                    jsonrpc: '2.0',
                    id: null,
                    error: { code: -32700, message: `Parse error: ${(err as Error).message}` },
                })
            } else {
                this.writeJson(res, 400, { error: `Invalid JSON: ${(err as Error).message}` })
            }
            return { ok: false }
        }
    }

    private createSseClient (id: string, res: http.ServerResponse, onClose: () => void): SseClient {
        const keepAlive = setInterval(() => {
            if (!res.writableEnded) {
                res.write(': keepalive\n\n')
            }
        }, SSE_KEEPALIVE_MS)
        if (typeof keepAlive.unref === 'function') {
            keepAlive.unref()
        }
        const client: SseClient = { id, res, keepAlive }
        res.on('close', () => {
            clearInterval(keepAlive)
            onClose()
        })
        return client
    }

    private closeSseClient (client: SseClient): void {
        clearInterval(client.keepAlive)
        if (!client.res.writableEnded) {
            client.res.end()
        }
    }

    private isAuthorized (req: http.IncomingMessage): boolean {
        const token = (this.options.authToken ?? '').trim()
        if (!token) {
            return true
        }
        const header = readHeader(req, 'authorization') ?? ''
        if (!header.startsWith('Bearer ')) {
            return false
        }
        const provided = createHash('sha256').update(header.slice('Bearer '.length).trim(), 'utf8').digest()
        const expected = createHash('sha256').update(token, 'utf8').digest()
        return timingSafeEqual(provided, expected)
    }

    private getTotalSessionCount (): number {
        return this.sessions.size + this.legacySseClients.size
    }

    private getMaxConcurrentRequests (): number {
        const configured = this.options.maxConcurrentRequests
        if (typeof configured === 'number' && Number.isInteger(configured) && configured >= 1) {
            return configured
        }
        return DEFAULT_MAX_CONCURRENT_REQUESTS
    }

    private getBodyTimeoutMs (): number {
        const configured = this.options.bodyTimeoutMs
        if (typeof configured === 'number' && Number.isFinite(configured) && configured >= 50) {
            return Math.floor(configured)
        }
        return DEFAULT_BODY_TIMEOUT_MS
    }

    private getAuthWindowMs (): number {
        const configured = this.options.authWindowMs
        if (typeof configured === 'number' && Number.isFinite(configured) && configured >= 100) {
            return Math.floor(configured)
        }
        return DEFAULT_AUTH_WINDOW_MS
    }

    private getMaxAuthFailures (): number {
        const configured = this.options.maxAuthFailures
        if (typeof configured === 'number' && Number.isInteger(configured) && configured >= 1) {
            return configured
        }
        return DEFAULT_MAX_AUTH_FAILURES
    }

    private recordAndCheckAuthThrottle (): boolean {
        const now = Date.now()
        const cutoff = now - this.getAuthWindowMs()
        while (this.authFailureTimestamps.length > 0 && this.authFailureTimestamps[0] <= cutoff) {
            this.authFailureTimestamps.shift()
        }
        const maxFailures = this.getMaxAuthFailures()
        if (this.authFailureTimestamps.length <= maxFailures) {
            this.authFailureTimestamps.push(now)
        } else {
            this.authFailureTimestamps[this.authFailureTimestamps.length - 1] = now
        }
        return this.authFailureTimestamps.length > maxFailures
    }

    private writeTooManyRequests (res: http.ServerResponse, jsonRpcFormat: boolean): void {
        res.setHeader('Retry-After', '1')
        if (jsonRpcFormat) {
            this.writeJson(res, 429, {
                jsonrpc: '2.0',
                id: null,
                error: { code: -32000, message: 'Too many concurrent MCP requests; retry shortly' },
            })
        } else {
            this.writeJson(res, 429, { error: 'Too many concurrent MCP requests; retry shortly' })
        }
    }

    private evictOldestIdleSession (): boolean {
        for (const candidate of this.sessions) {
            const streams = this.streamableStreams.get(candidate)
            if (!streams || streams.size === 0) {
                this.sessions.delete(candidate)
                this.streamableStreams.delete(candidate)
                this.streamableSessionToolModes.delete(candidate)
                return true
            }
        }
        return false
    }

    private writeJson (
        res: http.ServerResponse,
        statusCode: number,
        body: unknown,
        onFinish?: () => void,
    ): void {
        const text = JSON.stringify(body)
        res.writeHead(statusCode, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': Buffer.byteLength(text),
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store',
        })
        res.end(text, onFinish)
    }

    private buildStatus (state: McpServerState, error: string | null): McpServerStatus {
        const base = `http://${LOOPBACK_HOST}:${this.options.port}`
        return {
            state,
            host: LOOPBACK_HOST,
            port: this.options.port,
            mcpUrl: `${base}/space`,
            sseUrl: this.options.enableLegacySse ? `${base}/sse` : null,
            activeSessions: this.sessions.size + this.legacySseClients.size,
            error,
        }
    }

    private updateStatus (state: McpServerState, error: string | null): void {
        this.status = this.buildStatus(state, error)
        const snap = this.getStatus()
        for (const listener of this.listeners) {
            listener(snap)
        }
    }
}

export function isAllowedLoopbackOrigin (origin: string | undefined): boolean {
    if (origin === undefined) {
        return true
    }
    if (!origin || origin === 'null') {
        return false
    }
    try {
        const parsed = new URL(origin)
        if (parsed.username || parsed.password) {
            return false
        }
        const host = parsed.hostname.toLowerCase()
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
            && (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1')
    } catch {
        return false
    }
}

export function isAllowedLoopbackHost (hostHeader: string | undefined, expectedPort: number): boolean {
    if (!hostHeader) {
        return false
    }
    const raw = hostHeader.trim().toLowerCase()
    if (!raw || /[/?#@\\\s]/.test(raw)) {
        return false
    }
    try {
        const parsed = new URL(`http://${raw}`)
        if (parsed.username || parsed.password || parsed.pathname !== '/') {
            return false
        }
        const hostname = parsed.hostname
        const allowedHost = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1'
        if (!allowedHost) {
            return false
        }
        // Extract explicit port from raw header because URL normalizes :80 to "".
        const explicitPortMatch = /^(?:\[[0-9a-f:.]+\]|[^:]+):(\d+)$/i.exec(raw)
        if (explicitPortMatch && expectedPort > 0) {
            const portNum = Number.parseInt(explicitPortMatch[1], 10)
            if (portNum !== expectedPort) {
                return false
            }
        } else if (parsed.port && expectedPort > 0 && Number.parseInt(parsed.port, 10) !== expectedPort) {
            return false
        }
        return true
    } catch {
        return false
    }
}

function isJsonContentType (contentType: string | undefined): boolean {
    if (!contentType) {
        return false
    }
    const mediaType = contentType.split(';')[0]?.trim().toLowerCase()
    return mediaType === 'application/json' || Boolean(mediaType?.endsWith('+json'))
}

function parseToolModeQuery (url: URL): McpToolMode | undefined {
    const raw = url.searchParams.get('tools')?.trim().toLowerCase()
    if (raw === 'adapter' || raw === 'individual') {
        return raw
    }
    return undefined
}

function validatePort (port: number): number {
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
        return 14232
    }
    return port
}

function countRawHeader (req: http.IncomingMessage, name: string): number {
    const target = name.toLowerCase()
    const raw = req.rawHeaders
    if (!Array.isArray(raw) || raw.length === 0) {
        const val = req.headers[target]
        if (val === undefined) {
            return 0
        }
        return Array.isArray(val) ? val.length : 1
    }
    let count = 0
    for (let i = 0; i < raw.length; i += 2) {
        if (raw[i]?.toLowerCase() === target) {
            count++
        }
    }
    return count
}

function readHeader (req: http.IncomingMessage, name: string): string | undefined {
    const val = req.headers[name.toLowerCase()]
    return Array.isArray(val) ? val[0] : val
}

class PayloadTooLargeError extends Error {}
class RequestAbortedError extends Error {}
class RequestBodyTimeoutError extends Error {}

function readJsonBody (req: http.IncomingMessage, timeoutMs: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = []
        let total = 0
        let settled = false
        let overflowed = false

        const bodyTimer = setTimeout(() => {
            req.pause()
            finishReject(new RequestBodyTimeoutError(`Request body timed out after ${timeoutMs}ms`))
        }, timeoutMs)

        const finishResolve = (val: unknown): void => {
            if (!settled) {
                settled = true
                clearTimeout(bodyTimer)
                resolve(val)
            }
        }
        const finishReject = (err: Error): void => {
            if (!settled) {
                settled = true
                clearTimeout(bodyTimer)
                reject(err)
            }
        }

        req.on('data', (chunk: Buffer) => {
            if (overflowed || settled) {
                return
            }
            total += chunk.length
            if (total > MAX_BODY_BYTES) {
                overflowed = true
                chunks.length = 0
                req.pause()
                finishReject(new PayloadTooLargeError(`Request body exceeded ${MAX_BODY_BYTES} bytes`))
                return
            }
            chunks.push(chunk)
        })
        req.on('end', () => {
            if (overflowed || settled) {
                return
            }
            const raw = Buffer.concat(chunks).toString('utf8').trim()
            if (!raw) {
                finishResolve({})
                return
            }
            try {
                finishResolve(JSON.parse(raw))
            } catch (err) {
                finishReject(err as Error)
            }
        })
        req.on('aborted', () => finishReject(new RequestAbortedError('Request aborted')))
        req.on('close', () => {
            if (!settled && !req.complete) {
                finishReject(new RequestAbortedError('Connection closed before body completed'))
            }
        })
        req.on('error', (err) => finishReject(err))
    })
}
