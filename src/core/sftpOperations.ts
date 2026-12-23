import { randomBytes } from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
    MAX_MCP_SAFE_WAIT_MS,
    SftpTransferDirection,
    SftpTransferRecord,
    SftpTransferState,
    SpaceError,
} from '../types'

export interface SftpRawEntry {
    name: string
    fullPath: string
    isDirectory: boolean
    isSymlink: boolean
    mode: number
    size: number
    modified: Date
}

export interface SftpHandleLike {
    read (): Promise<Uint8Array>
    close (): Promise<void>
}

export interface SftpTransferAdapter {
    read? (): Promise<Uint8Array>
    write? (chunk: Uint8Array): Promise<void>
    close (): void
    cancel (): void
    setSize (size: number): void
    setStatus (status: string): void
}

export interface SftpClientLike {
    readdir (p: string): Promise<SftpRawEntry[]>
    stat (p: string): Promise<SftpRawEntry>
    readlink? (p: string): Promise<string>
    open? (p: string, mode: number): Promise<SftpHandleLike>
    mkdir (p: string): Promise<void>
    rmdir (p: string): Promise<void>
    unlink (p: string): Promise<void>
    rename (oldPath: string, newPath: string): Promise<void>
    chmod (p: string, mode: string | number): Promise<void>
    upload (p: string, transfer: SftpTransferAdapter): Promise<void>
    download (p: string, transfer: SftpTransferAdapter): Promise<void>
}

export interface StartUploadOptions {
    spaceId: string
    tabId: string
    label: string
    localPath: string
    remotePath: string
    sync: boolean
    syncWaitMs?: number
    maxBytes?: number
    signal?: AbortSignal
    onSettled?: () => void
    acquireSftp: (forceFresh: boolean) => Promise<SftpClientLike>
}

export interface StartDownloadOptions {
    spaceId: string
    tabId: string
    label: string
    remotePath: string
    localPath: string
    sync: boolean
    syncWaitMs?: number
    maxBytes?: number
    signal?: AbortSignal
    onSettled?: () => void
    acquireSftp: (forceFresh: boolean) => Promise<SftpClientLike>
}

export const DEFAULT_SFTP_READ_MAX_BYTES = 256 * 1024
export const HARD_SFTP_READ_MAX_BYTES = 4 * 1024 * 1024
export const DEFAULT_SFTP_TRANSFER_MAX_BYTES = 100 * 1024 * 1024
export const HARD_SFTP_TRANSFER_MAX_BYTES = 512 * 1024 * 1024

const SFTP_OPEN_READ = 1
const TRANSFER_CHUNK_BYTES = 128 * 1024
const MAX_RECURSIVE_DEPTH = 32
const MAX_TRANSFER_HISTORY = 100
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/
const STRICT_BASE64_CHARS_RE = /^[A-Za-z0-9+/]*={0,2}$/
const NON_CHANNEL_FS_ERROR_RE = /no such file|enoent|permission denied|eacces|already exists|eexist|not a directory|enotdir|is a directory|eisdir|not empty|enotempty|enospc|disk full|invalid/i
const CHANNEL_ERROR_RE = /\b(?:channel|connection|session|socket|stream|transport|sftp)\b.{0,30}\b(?:closed|broken|reset|lost|dropped|ended|disconnect|eof|timeout)\b|unexpected eof|ssh_fx_no_connection|ssh_fx_connection_lost|epipe|econnreset|etimedout/i
const POSIX_DEVICE_PREFIXES = ['/dev', '/proc', '/sys']
const HOME_SENSITIVE_REL_PATHS = [
    '.ssh',
    '.aws',
    '.gnupg',
    '.kube',
    '.docker',
    '.netrc',
    '.npmrc',
    '.pypirc',
    '.git-credentials',
    '.claude.json',
    '.claude/settings.json',
    '.claude/settings.local.json',
    '.claude/.credentials.json',
    '.codex/config.toml',
    '.codex/auth.json',
    '.gemini/config/mcp_config.json',
    '.gemini/settings.json',
    '.gemini/oauth_creds.json',
    '.gemini/google_accounts.json',
    '.cursor/mcp.json',
    '.cursor/cli-config.json',
    '.codeium/windsurf/mcp_config.json',
    '.config/gh',
    '.config/gcloud',
    '.azure',
    '.bashrc',
    '.bash_profile',
    '.zshrc',
    '.zprofile',
    '.zshenv',
    '.profile',
    '.gitconfig',
    'library/launchagents',
    'library/keychains',
    '.config/autostart',
    '.config/systemd',
]
const SYSTEM_LOCAL_SENSITIVE_PREFIXES = ['/etc', '/private/etc', '/root', '/var/root', '/private/var/root']
const REMOTE_SENSITIVE_PREFIXES = [
    '/etc/shadow',
    '/etc/gshadow',
    '/etc/passwd',
    '/etc/sudoers',
    '/etc/sudoers.d',
    '/etc/ssh',
    '/etc/pam.d',
    '/etc/cron',
    '/etc/crontab',
    '/etc/cron.d',
    '/etc/cron.hourly',
    '/etc/cron.daily',
    '/etc/cron.weekly',
    '/etc/cron.monthly',
    '/etc/systemd',
    '/root/.ssh',
]
const SAFE_ENV_EXAMPLE_NAMES = new Set(['.env.example', '.env.sample', '.env.template', '.env.dist'])
const SENSITIVE_BASENAME_RE = /^(?:authorized_keys|known_hosts|id_rsa.*|id_ed25519.*|id_ecdsa.*|id_dsa.*|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.bashrc|\.bash_profile|\.zshrc|\.zprofile|\.zshenv|\.profile|.*\.(?:pem|key|p12|pfx|kdbx))$/i

export const HARD_SFTP_WRITE_MAX_BYTES = 4 * 1024 * 1024

class MaxBytesReachedError extends Error {}

export function wrapSftpError (tool: string, targetPath: string, err: unknown): SpaceError {
    if (err instanceof SpaceError) {
        return err
    }
    const detail = err instanceof Error ? err.message : String(err)
    return new SpaceError('SFTP_FAILED', `${tool} failed for '${targetPath}': ${detail}`)
}

/** Retries once with a fresh SFTP channel when an idle bastion session drops the subsystem. */
export async function withSftpAutoRecovery<T> (
    acquire: (forceFresh: boolean) => Promise<SftpClientLike>,
    operation: (sftp: SftpClientLike) => Promise<T>,
    shouldRetry?: () => boolean,
): Promise<T> {
    const first = await acquire(false)
    try {
        return await operation(first)
    } catch (err) {
        if (err instanceof SpaceError || !isLikelySftpChannelError(err) || (shouldRetry && !shouldRetry())) {
            throw err
        }
        const fresh = await acquire(true)
        return operation(fresh)
    }
}

export function isLikelySftpChannelError (err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err)
    if (NON_CHANNEL_FS_ERROR_RE.test(msg)) {
        return false
    }
    return CHANNEL_ERROR_RE.test(msg)
}

export function decodeSftpWritePayload (content: string, encoding: 'utf8' | 'base64'): Buffer {
    if (typeof content !== 'string') {
        throw new SpaceError('INVALID_PARAMS', 'sftp_write content must be a string')
    }
    if (encoding === 'base64') {
        const cleaned = content.replace(/\s+/g, '')
        if (cleaned.length > Math.ceil(HARD_SFTP_WRITE_MAX_BYTES * 4 / 3) + 8) {
            throw new SpaceError(
                'INVALID_PARAMS',
                `sftp_write payload exceeds maximum size of ${HARD_SFTP_WRITE_MAX_BYTES} bytes`,
                { maxBytes: HARD_SFTP_WRITE_MAX_BYTES },
            )
        }
        if (cleaned.length % 4 !== 0 || !STRICT_BASE64_CHARS_RE.test(cleaned)) {
            throw new SpaceError('INVALID_PARAMS', 'Invalid base64 content for sftp_write')
        }
        const buf = Buffer.from(cleaned, 'base64')
        if (buf.length > HARD_SFTP_WRITE_MAX_BYTES) {
            throw new SpaceError(
                'INVALID_PARAMS',
                `sftp_write payload exceeds maximum size of ${HARD_SFTP_WRITE_MAX_BYTES} bytes`,
                { maxBytes: HARD_SFTP_WRITE_MAX_BYTES },
            )
        }
        return buf
    }
    const byteLength = Buffer.byteLength(content, 'utf8')
    if (byteLength > HARD_SFTP_WRITE_MAX_BYTES) {
        throw new SpaceError(
            'INVALID_PARAMS',
            `sftp_write payload exceeds maximum size of ${HARD_SFTP_WRITE_MAX_BYTES} bytes`,
            { maxBytes: HARD_SFTP_WRITE_MAX_BYTES },
        )
    }
    return Buffer.from(content, 'utf8')
}

export function isDangerousChmodMode (mode: string | number): boolean {
    const parsed = parseChmodMode(mode)
    // Flag setuid (04000), setgid (02000), or world-writable (00002).
    return (parsed & 0o6000) !== 0 || (parsed & 0o0002) !== 0
}

export function validateRemoteSftpPath (
    rawPath: string,
    options: { allowRoot?: boolean, allowCurrentDir?: boolean, label?: string } = {},
): string {
    const field = options.label ?? 'path'
    if (typeof rawPath !== 'string' || CONTROL_CHAR_RE.test(rawPath)) {
        throw new SpaceError('INVALID_PARAMS', `Invalid remote ${field}: contains control characters or is not a string`)
    }
    const normalized = normalizePosixSftpPath(rawPath)
    if (!normalized || normalized === '..' || normalized.startsWith('../')) {
        throw new SpaceError('INVALID_PARAMS', `Invalid remote ${field} '${rawPath}'`)
    }
    if (normalized === '/' && !options.allowRoot) {
        throw new SpaceError('INVALID_PARAMS', `Refusing to operate on root remote ${field} '/'`)
    }
    if (normalized === '.' && !options.allowCurrentDir) {
        throw new SpaceError('INVALID_PARAMS', `Invalid remote ${field} '.'`)
    }
    return normalized
}

export function isBlockedTabbyLocalPath (candidatePath: string): boolean {
    let norm = candidatePath.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '')
    // Strip NTFS Alternate Data Streams (e.g. config.yaml::$DATA) while preserving drive prefix (c:/).
    norm = norm.replace(/^([a-z]:\/)?(.*)$/, (_m, drive = '', rest = '') => {
        const cleaned = rest.split('/').map((seg: string) => seg.split(':')[0].replace(/[. ]+$/, '')).join('/')
        return `${drive}${cleaned}`
    })
    if (/\/tabby\/config\.yaml(?:\.bak)?$/.test(norm) || /\/tabby-settings\/config\.yaml$/.test(norm)) {
        return true
    }
    if (norm.endsWith('/tabby/plugins') || norm.includes('/tabby/plugins/')) {
        return true
    }
    if (norm.endsWith('/tabby/tabby-space') || norm.includes('/tabby/tabby-space/')) {
        return true
    }
    return false
}

function hasPathPrefix (normLower: string, prefixLower: string): boolean {
    const clean = prefixLower.replace(/\/+$/, '')
    return normLower === clean || normLower.startsWith(`${clean}/`)
}

function isSensitiveBasename (baseName: string): boolean {
    const lower = baseName.toLowerCase()
    if (lower === '.env' || lower.startsWith('.env.')) {
        return !SAFE_ENV_EXAMPLE_NAMES.has(lower)
    }
    return SENSITIVE_BASENAME_RE.test(lower)
}

function resolveRealAncestorSync (targetPath: string): string {
    const tail: string[] = []
    let cursor = path.resolve(targetPath)
    while (true) {
        try {
            const real = fs.realpathSync(cursor)
            return tail.length > 0 ? path.join(real, ...tail.reverse()) : real
        } catch {
            const parent = path.dirname(cursor)
            if (parent === cursor) {
                return path.resolve(targetPath)
            }
            tail.push(path.basename(cursor))
            cursor = parent
        }
    }
}

async function resolveRealAncestorAsync (targetPath: string): Promise<string> {
    const tail: string[] = []
    let cursor = path.resolve(targetPath)
    while (true) {
        try {
            const real = await fs.promises.realpath(cursor)
            return tail.length > 0 ? path.join(real, ...tail.reverse()) : real
        } catch {
            const parent = path.dirname(cursor)
            if (parent === cursor) {
                return path.resolve(targetPath)
            }
            tail.push(path.basename(cursor))
            cursor = parent
        }
    }
}

/** Resolves a canonical physical lock key across symlinked directories and case-insensitive OSes. */
export async function resolveCanonicalLocalSftpLockKey (localPath: string): Promise<string> {
    const trimmed = localPath.trim()
    const real = await resolveRealAncestorAsync(path.resolve(trimmed))
    const slashed = real.replace(/\\/g, '/')
    return process.platform === 'darwin' || process.platform === 'win32'
        ? slashed.toLowerCase()
        : slashed
}

export async function validateLocalSftpPath (
    localPath: string,
    direction: 'upload' | 'download',
): Promise<string> {
    if (typeof localPath !== 'string' || CONTROL_CHAR_RE.test(localPath)) {
        throw new SpaceError('INVALID_PARAMS', 'Invalid localPath: contains control characters or is not a string')
    }
    const trimmed = localPath.trim()
    if (!trimmed) {
        throw new SpaceError('INVALID_PARAMS', 'localPath must not be empty')
    }
    if (/^(\\\\|\/\/)/.test(trimmed)) {
        throw new SpaceError('PERMISSION_DENIED', 'UNC/network share paths are blocked for local SFTP transfers')
    }
    if (!path.isAbsolute(trimmed)) {
        throw new SpaceError('INVALID_PARAMS', 'localPath must be an absolute path')
    }

    const resolved = path.resolve(trimmed)
    const normResolved = resolved.replace(/\\/g, '/').toLowerCase()
    const realTargetPath = await resolveRealAncestorAsync(resolved)
    const normReal = realTargetPath.replace(/\\/g, '/').toLowerCase()

    for (const devPrefix of POSIX_DEVICE_PREFIXES) {
        if (hasPathPrefix(normResolved, devPrefix) || hasPathPrefix(normReal, devPrefix)) {
            throw new SpaceError('PERMISSION_DENIED', `Access to system path '${devPrefix}' via SFTP is blocked`)
        }
    }
    if (isBlockedTabbyLocalPath(resolved) || isBlockedTabbyLocalPath(realTargetPath)) {
        throw new SpaceError('PERMISSION_DENIED', 'Access to Tabby configuration and plugin directories via SFTP is blocked')
    }

    if (direction === 'upload') {
        let lst: fs.Stats
        try {
            lst = await fs.promises.lstat(resolved)
        } catch (err) {
            throw new SpaceError('INVALID_PARAMS', `Cannot access local file '${localPath}': ${(err as Error).message}`)
        }
        if (lst.isSymbolicLink()) {
            throw new SpaceError('PERMISSION_DENIED', `Refusing to upload symbolic link '${localPath}'`)
        }
        if (!lst.isFile()) {
            throw new SpaceError('INVALID_PARAMS', `Local upload path is not a regular file: '${localPath}'`)
        }
    } else {
        try {
            const lst = await fs.promises.lstat(resolved)
            if (lst.isSymbolicLink()) {
                throw new SpaceError('PERMISSION_DENIED', `Refusing to overwrite symbolic link '${localPath}'`)
            }
            if (lst.isDirectory()) {
                throw new SpaceError('INVALID_PARAMS', `Local download target is a directory: '${localPath}'`)
            }
        } catch (err) {
            if (err instanceof SpaceError) {
                throw err
            }
            if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
                throw new SpaceError('INVALID_PARAMS', `Cannot inspect local target '${localPath}': ${(err as Error).message}`)
            }
        }
    }

    return resolved
}

export function isSensitiveLocalSftpPath (localPath: string, homeDir: string = os.homedir()): boolean {
    if (typeof localPath !== 'string' || !localPath.trim()) {
        return false
    }
    const candidates = new Set<string>([
        path.resolve(localPath.trim()),
        resolveRealAncestorSync(localPath.trim()),
    ])
    const homes = new Set<string>([
        path.resolve(homeDir),
        resolveRealAncestorSync(homeDir),
    ])

    for (const candidate of candidates) {
        const expanded = new Set<string>([candidate.replace(/\\/g, '/').toLowerCase()])
        for (const base of Array.from(expanded)) {
            if (base.startsWith('/system/volumes/data/')) {
                expanded.add(base.slice('/system/volumes/data'.length))
            }
        }
        for (const norm of expanded) {
            if (isSensitiveBasename(path.posix.basename(norm))) {
                return true
            }
            for (const sysPrefix of SYSTEM_LOCAL_SENSITIVE_PREFIXES) {
                if (hasPathPrefix(norm, sysPrefix)) {
                    return true
                }
            }
            for (const home of homes) {
                const normHome = home.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '')
                for (const rel of HOME_SENSITIVE_REL_PATHS) {
                    if (hasPathPrefix(norm, `${normHome}/${rel}`)) {
                        return true
                    }
                }
            }
        }
    }
    return false
}

export function isSensitiveRemoteSftpPath (remotePath: string): boolean {
    if (typeof remotePath !== 'string' || !remotePath.trim()) {
        return false
    }
    const slashed = remotePath.replace(/\\/g, '/')
    const norm = normalizePosixSftpPath(slashed).toLowerCase()
    if (!norm) {
        return false
    }
    if (norm === '.ssh' || norm.startsWith('.ssh/') || norm.includes('/.ssh/') || norm.endsWith('/.ssh')) {
        return true
    }
    if (isSensitiveBasename(path.posix.basename(norm))) {
        return true
    }
    for (const prefix of REMOTE_SENSITIVE_PREFIXES) {
        if (hasPathPrefix(norm, prefix)) {
            return true
        }
    }
    return false
}

export function parseChmodMode (mode: string | number): number {
    let parsed: number
    if (typeof mode === 'number') {
        parsed = mode
    } else if (typeof mode === 'string') {
        const trimmed = mode.trim()
        if (!/^[0-7]{3,4}$/.test(trimmed)) {
            throw new SpaceError('INVALID_PARAMS', `Invalid chmod mode '${mode}': expected octal string like "0755" or "644"`)
        }
        parsed = Number.parseInt(trimmed, 8)
    } else {
        throw new SpaceError('INVALID_PARAMS', 'chmod mode must be an octal string or integer')
    }
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 0o7777) {
        throw new SpaceError('INVALID_PARAMS', `chmod mode out of range (0..07777): ${mode}`)
    }
    return parsed
}

export async function readBoundedSftpBytes (
    sftp: SftpClientLike,
    remotePath: string,
    maxBytes: number,
): Promise<{ merged: Buffer, truncated: boolean }> {
    const chunks: Buffer[] = []
    let total = 0
    let truncated = false

    if (typeof sftp.open === 'function') {
        const handle = await sftp.open(remotePath, SFTP_OPEN_READ)
        try {
            while (true) {
                const raw = await handle.read()
                if (!raw || raw.length === 0) {
                    break
                }
                const buf = Buffer.from(raw)
                if (total + buf.length > maxBytes) {
                    chunks.push(buf.subarray(0, maxBytes - total))
                    truncated = true
                    break
                }
                chunks.push(buf)
                total += buf.length
            }
        } finally {
            await handle.close().catch(() => {})
        }
        return { merged: Buffer.concat(chunks), truncated }
    }

    const transfer: SftpTransferAdapter = {
        write: async (chunk: Uint8Array): Promise<void> => {
            if (total >= maxBytes) {
                truncated = true
                throw new MaxBytesReachedError()
            }
            const buf = Buffer.from(chunk)
            if (total + buf.length > maxBytes) {
                chunks.push(buf.subarray(0, maxBytes - total))
                total = maxBytes
                truncated = true
                throw new MaxBytesReachedError()
            }
            chunks.push(buf)
            total += buf.length
        },
        close: (): void => {},
        cancel: (): void => {},
        setSize: (): void => {},
        setStatus: (): void => {},
    }
    try {
        await sftp.download(remotePath, transfer)
    } catch (err) {
        if (!(err instanceof MaxBytesReachedError)) {
            throw err
        }
    }
    return { merged: Buffer.concat(chunks), truncated }
}

export async function writeSftpBytes (
    sftp: SftpClientLike,
    remotePath: string,
    payload: Buffer,
): Promise<void> {
    let offset = 0
    const transfer: SftpTransferAdapter = {
        read: async (): Promise<Uint8Array> => {
            if (offset >= payload.length) {
                return new Uint8Array(0)
            }
            const slice = payload.subarray(offset, Math.min(payload.length, offset + TRANSFER_CHUNK_BYTES))
            offset += slice.length
            return slice
        },
        close: (): void => {},
        cancel: (): void => {},
        setSize: (): void => {},
        setStatus: (): void => {},
    }
    await sftp.upload(remotePath, transfer)
}

function normalizePosixSftpPath (rawPath: string): string {
    const trimmed = rawPath.trim()
    if (!trimmed) {
        return ''
    }
    const normalized = path.posix.normalize(trimmed)
    return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized
}

export async function sftpMkdir (
    sftp: SftpClientLike,
    remotePath: string,
    recursive: boolean,
): Promise<{ path: string, created: string[] }> {
    const normalized = validateRemoteSftpPath(remotePath, { allowRoot: false, allowCurrentDir: false, label: 'directory path' })
    if (!recursive) {
        await sftp.mkdir(normalized)
        return { path: normalized, created: [normalized] }
    }

    const segments = buildPosixPrefixes(normalized)
    const created: string[] = []
    for (const prefix of segments) {
        const existing = await trySftpStat(sftp, prefix)
        if (existing) {
            if (!existing.isDirectory) {
                throw new SpaceError('SFTP_FAILED', `Path segment '${prefix}' exists and is not a directory`)
            }
            continue
        }
        await sftp.mkdir(prefix)
        created.push(prefix)
    }
    return { path: normalized, created }
}

export async function sftpDelete (
    sftp: SftpClientLike,
    remotePath: string,
    recursive: boolean,
): Promise<{ path: string, deletedType: 'file' | 'directory', removedCount: number }> {
    const normalized = validateRemoteSftpPath(remotePath, { allowRoot: false, allowCurrentDir: false, label: 'path' })
    // Probe readlink first because SFTP stat follows symlinks and would report a symlinked dir as a directory.
    if (await isSftpSymlink(sftp, normalized)) {
        await sftp.unlink(normalized)
        return { path: normalized, deletedType: 'file', removedCount: 1 }
    }
    const info = await sftp.stat(normalized)
    if (!info.isDirectory || info.isSymlink) {
        await sftp.unlink(normalized)
        return { path: normalized, deletedType: 'file', removedCount: 1 }
    }
    if (!recursive) {
        await sftp.rmdir(normalized)
        return { path: normalized, deletedType: 'directory', removedCount: 1 }
    }
    const removedCount = await removeDirectoryTree(sftp, normalized, 0)
    return { path: normalized, deletedType: 'directory', removedCount }
}

async function removeDirectoryTree (sftp: SftpClientLike, dirPath: string, depth: number): Promise<number> {
    if (depth > MAX_RECURSIVE_DEPTH) {
        throw new SpaceError('SFTP_FAILED', `Recursive delete exceeded maximum depth (${MAX_RECURSIVE_DEPTH}) at '${dirPath}'`)
    }
    const entries = await sftp.readdir(dirPath)
    let count = 0
    for (const entry of entries) {
        if (entry.name === '.' || entry.name === '..') {
            continue
        }
        const childPath = entry.fullPath || path.posix.join(dirPath, entry.name)
        if (entry.isDirectory && !entry.isSymlink && !(await isSftpSymlink(sftp, childPath))) {
            count += await removeDirectoryTree(sftp, childPath, depth + 1)
        } else {
            await sftp.unlink(childPath)
            count += 1
        }
    }
    await sftp.rmdir(dirPath)
    return count + 1
}

function buildPosixPrefixes (normalizedPath: string): string[] {
    const isAbsolute = normalizedPath.startsWith('/')
    const parts = normalizedPath.split('/').filter(Boolean)
    const prefixes: string[] = []
    let current = isAbsolute ? '' : ''
    for (const part of parts) {
        current = isAbsolute ? `${current}/${part}` : (current ? `${current}/${part}` : part)
        prefixes.push(current)
    }
    return prefixes
}

async function trySftpStat (sftp: SftpClientLike, targetPath: string): Promise<SftpRawEntry | null> {
    try {
        return await sftp.stat(targetPath)
    } catch {
        return null
    }
}

async function isSftpSymlink (sftp: SftpClientLike, targetPath: string): Promise<boolean> {
    if (typeof sftp.readlink !== 'function') {
        return false
    }
    try {
        const target = await sftp.readlink(targetPath)
        return typeof target === 'string' && target.length > 0
    } catch {
        return false
    }
}

interface InternalTransfer {
    record: SftpTransferRecord
    cancelled: boolean
    abortHook: (() => void) | null
    releaseHook: (() => void) | null
}

export class SftpTransferManager {
    private transfers = new Map<string, InternalTransfer>()

    getTransfer (transferId: string): SftpTransferRecord | null {
        const entry = this.transfers.get(transferId)
        return entry ? { ...entry.record } : null
    }

    listTransfers (filter?: { spaceId?: string, status?: SftpTransferState }): SftpTransferRecord[] {
        const results: SftpTransferRecord[] = []
        for (const entry of this.transfers.values()) {
            if (filter?.spaceId && entry.record.spaceId !== filter.spaceId) {
                continue
            }
            if (filter?.status && entry.record.state !== filter.status) {
                continue
            }
            results.push({ ...entry.record })
        }
        return results.reverse()
    }

    cancelTransfer (transferId: string): SftpTransferRecord {
        const entry = this.transfers.get(transferId)
        if (!entry) {
            throw new SpaceError('TRANSFER_NOT_FOUND', `Transfer '${transferId}' not found`, { transferId })
        }
        if (entry.record.state === 'running') {
            entry.cancelled = true
            entry.record.state = 'cancelled'
            entry.record.completedAt = Date.now()
            entry.record.error = 'Cancelled by caller'
            try {
                entry.abortHook?.()
            } catch {
                // Ignore handle cleanup errors after cancellation.
            }
            const release = entry.releaseHook
            entry.releaseHook = null
            release?.()
        }
        return { ...entry.record }
    }

    cancelForSpace (spaceId: string): void {
        for (const [id, entry] of this.transfers) {
            if (entry.record.spaceId === spaceId && entry.record.state === 'running') {
                this.cancelTransfer(id)
            }
        }
    }

    cancelForTab (tabId: string): void {
        for (const [id, entry] of this.transfers) {
            if (entry.record.tabId === tabId && entry.record.state === 'running') {
                this.cancelTransfer(id)
            }
        }
    }

    dispose (): void {
        for (const [id, entry] of this.transfers) {
            if (entry.record.state === 'running') {
                this.cancelTransfer(id)
            }
        }
    }

    async startUpload (options: StartUploadOptions): Promise<SftpTransferRecord> {
        let settled = false
        const releaseOnce = (): void => {
            if (settled) {
                return
            }
            settled = true
            options.onSettled?.()
        }
        let internal: InternalTransfer | null = null
        try {
            const maxBytes = clampTransferBytes(options.maxBytes)
            const remotePath = validateRemoteSftpPath(options.remotePath, { allowRoot: false, allowCurrentDir: false, label: 'remotePath' })
            const { resolvedPath, stat: localStat } = await statLocalUploadFile(options.localPath, maxBytes)
            internal = this.createEntry({
                spaceId: options.spaceId,
                tabId: options.tabId,
                label: options.label,
                direction: 'upload',
                localPath: resolvedPath,
                remotePath,
                totalBytes: localStat.size,
                releaseHook: releaseOnce,
            })

            const entry = internal
            const work = this.executeUpload(entry, options.acquireSftp, maxBytes)
            void work.finally(() => {
                entry.releaseHook = null
                releaseOnce()
            })
            if (options.sync) {
                return await this.awaitTransferOrDetach(entry, work, 'SFTP upload failed', options.syncWaitMs, options.signal)
            }
            void work.catch(() => {})
            return { ...entry.record }
        } catch (err) {
            if (!internal) {
                releaseOnce()
            }
            throw err
        }
    }

    async startDownload (options: StartDownloadOptions): Promise<SftpTransferRecord> {
        let settled = false
        const releaseOnce = (): void => {
            if (settled) {
                return
            }
            settled = true
            options.onSettled?.()
        }
        let internal: InternalTransfer | null = null
        try {
            const maxBytes = clampTransferBytes(options.maxBytes)
            const remotePath = validateRemoteSftpPath(options.remotePath, { allowRoot: false, allowCurrentDir: false, label: 'remotePath' })
            const localPath = await validateLocalSftpPath(options.localPath, 'download')
            const remoteStat = await withSftpAutoRecovery(options.acquireSftp, sftp => sftp.stat(remotePath))
            if (remoteStat.isDirectory) {
                throw new SpaceError('INVALID_PARAMS', `Remote path '${remotePath}' is a directory; sftp_download expects a file`)
            }
            if (remoteStat.size > maxBytes) {
                throw new SpaceError(
                    'INVALID_PARAMS',
                    `Remote file size (${remoteStat.size} bytes) exceeds transfer limit (${maxBytes} bytes)`,
                )
            }
            const parentDir = path.dirname(localPath)
            await fs.promises.mkdir(parentDir, { recursive: true })
            const realParent = await resolveRealAncestorAsync(parentDir)
            if (isBlockedTabbyLocalPath(realParent)) {
                throw new SpaceError('PERMISSION_DENIED', 'Access to Tabby configuration and plugin directories via SFTP is blocked')
            }

            internal = this.createEntry({
                spaceId: options.spaceId,
                tabId: options.tabId,
                label: options.label,
                direction: 'download',
                localPath,
                remotePath,
                totalBytes: Number.isFinite(remoteStat.size) ? remoteStat.size : null,
                releaseHook: releaseOnce,
            })

            const entry = internal
            const work = this.executeDownload(entry, options.acquireSftp, maxBytes)
            void work.finally(() => {
                entry.releaseHook = null
                releaseOnce()
            })
            if (options.sync) {
                return await this.awaitTransferOrDetach(entry, work, 'SFTP download failed', options.syncWaitMs, options.signal)
            }
            void work.catch(() => {})
            return { ...entry.record }
        } catch (err) {
            if (!internal) {
                releaseOnce()
            }
            throw err
        }
    }

    private async awaitTransferOrDetach (
        internal: InternalTransfer,
        work: Promise<void>,
        fallbackError: string,
        syncWaitMs?: number,
        signal?: AbortSignal,
    ): Promise<SftpTransferRecord> {
        const rawWait = Number.isFinite(syncWaitMs) ? Math.floor(syncWaitMs!) : MAX_MCP_SAFE_WAIT_MS
        const waitMs = Math.min(MAX_MCP_SAFE_WAIT_MS, Math.max(50, rawWait))
        void work.catch(() => {})
        const outcome = await new Promise<'done' | 'detached'>((resolve) => {
            if (signal?.aborted) {
                resolve('detached')
                return
            }
            let settled = false
            const done = (value: 'done' | 'detached'): void => {
                if (settled) {
                    return
                }
                settled = true
                clearTimeout(timer)
                signal?.removeEventListener('abort', onAbort)
                resolve(value)
            }
            const onAbort = (): void => done('detached')
            const timer = setTimeout(() => done('detached'), waitMs)
            signal?.addEventListener('abort', onAbort, { once: true })
            work.then(() => done('done'), () => done('done'))
        })
        if (outcome === 'done' && internal.record.state === 'failed') {
            throw new SpaceError('SFTP_FAILED', internal.record.error ?? fallbackError, {
                transferId: internal.record.transferId,
            })
        }
        return { ...internal.record }
    }

    private async executeUpload (
        internal: InternalTransfer,
        acquireSftp: (forceFresh: boolean) => Promise<SftpClientLike>,
        maxBytes: number,
    ): Promise<void> {
        let fh: fs.promises.FileHandle | null = null
        try {
            fh = await openLocalUploadFileNoFollow(internal.record.localPath)
            const fileHandle = fh
            internal.abortHook = () => {
                void fileHandle.close().catch(() => {})
            }
            const readBuf = Buffer.allocUnsafe(TRANSFER_CHUNK_BYTES)

            await withSftpAutoRecovery(acquireSftp, async (sftp) => {
                if (internal.cancelled) {
                    return
                }
                let offset = 0
                internal.record.bytesTransferred = 0
                internal.record.percent = 0

                const adapter: SftpTransferAdapter = {
                    read: async (): Promise<Uint8Array> => {
                        if (internal.cancelled) {
                            throw new Error('Transfer cancelled')
                        }
                        const { bytesRead } = await fileHandle.read(readBuf, 0, TRANSFER_CHUNK_BYTES, offset)
                        if (bytesRead === 0) {
                            return new Uint8Array(0)
                        }
                        offset += bytesRead
                        if (offset > maxBytes) {
                            throw new Error(`Upload exceeded maximum size (${maxBytes} bytes)`)
                        }
                        internal.record.bytesTransferred = offset
                        internal.record.percent = computePercent(offset, internal.record.totalBytes)
                        return Uint8Array.from(readBuf.subarray(0, bytesRead))
                    },
                    close: (): void => {},
                    cancel: (): void => {},
                    setSize: (): void => {},
                    setStatus: (): void => {},
                }
                await sftp.upload(internal.record.remotePath, adapter)
            }, () => !internal.cancelled)

            if (!internal.cancelled) {
                internal.record.state = 'completed'
                internal.record.percent = 100
                internal.record.completedAt = Date.now()
            }
        } catch (err) {
            if (!internal.cancelled) {
                internal.record.state = 'failed'
                internal.record.error = err instanceof Error ? err.message : String(err)
                internal.record.completedAt = Date.now()
            }
        } finally {
            internal.abortHook = null
            if (fh) {
                await fh.close().catch(() => {})
            }
        }
    }

    private async executeDownload (
        internal: InternalTransfer,
        acquireSftp: (forceFresh: boolean) => Promise<SftpClientLike>,
        maxBytes: number,
    ): Promise<void> {
        const tmpPath = `${internal.record.localPath}.tabby-dl-${internal.record.transferId}`
        const handleBox: { current: fs.promises.FileHandle | null } = { current: null }
        try {
            await withSftpAutoRecovery(acquireSftp, async (sftp) => {
                if (internal.cancelled) {
                    return
                }
                if (handleBox.current) {
                    await handleBox.current.close().catch(() => {})
                    await fs.promises.unlink(tmpPath).catch(() => {})
                }
                const fileHandle = await fs.promises.open(tmpPath, 'wx', 0o600)
                handleBox.current = fileHandle
                internal.abortHook = () => {
                    void fileHandle.close().catch(() => {})
                }
                let written = 0
                internal.record.bytesTransferred = 0
                internal.record.percent = 0

                const adapter: SftpTransferAdapter = {
                    write: async (chunk: Uint8Array): Promise<void> => {
                        if (internal.cancelled) {
                            throw new Error('Transfer cancelled')
                        }
                        const buf = Buffer.from(chunk)
                        written += buf.length
                        if (written > maxBytes) {
                            throw new Error(`Download exceeded maximum size (${maxBytes} bytes)`)
                        }
                        await fileHandle.write(buf)
                        internal.record.bytesTransferred = written
                        internal.record.percent = computePercent(written, internal.record.totalBytes)
                    },
                    close: (): void => {},
                    cancel: (): void => {},
                    setSize: (size: number): void => {
                        if (Number.isFinite(size) && size >= 0) {
                            internal.record.totalBytes = size
                        }
                    },
                    setStatus: (): void => {},
                }
                await sftp.download(internal.record.remotePath, adapter)
            }, () => !internal.cancelled)

            if (handleBox.current) {
                await handleBox.current.close()
                handleBox.current = null
            }
            if (internal.cancelled) {
                await fs.promises.unlink(tmpPath).catch(() => {})
                return
            }
            // Re-verify target right before rename so a race-created symlink or directory is never replaced.
            await validateLocalSftpPath(internal.record.localPath, 'download')
            await fs.promises.rename(tmpPath, internal.record.localPath)
            if (process.platform !== 'win32') {
                await fs.promises.chmod(internal.record.localPath, 0o600).catch(() => {})
            }
            if (internal.cancelled) {
                await fs.promises.unlink(internal.record.localPath).catch(() => {})
                return
            }
            internal.record.state = 'completed'
            internal.record.percent = 100
            internal.record.completedAt = Date.now()
        } catch (err) {
            if (handleBox.current) {
                await handleBox.current.close().catch(() => {})
                handleBox.current = null
            }
            await fs.promises.unlink(tmpPath).catch(() => {})
            if (!internal.cancelled) {
                internal.record.state = 'failed'
                internal.record.error = err instanceof Error ? err.message : String(err)
                internal.record.completedAt = Date.now()
            }
        } finally {
            internal.abortHook = null
        }
    }

    private createEntry (params: {
        spaceId: string
        tabId: string
        label: string
        direction: SftpTransferDirection
        localPath: string
        remotePath: string
        totalBytes: number | null
        releaseHook?: (() => void) | null
    }): InternalTransfer {
        this.pruneHistory()
        const transferId = `xfer-${randomBytes(6).toString('hex')}`
        const internal: InternalTransfer = {
            record: {
                transferId,
                spaceId: params.spaceId,
                tabId: params.tabId,
                label: params.label,
                direction: params.direction,
                localPath: params.localPath,
                remotePath: params.remotePath,
                state: 'running',
                bytesTransferred: 0,
                totalBytes: params.totalBytes,
                percent: params.totalBytes === 0 ? 100 : 0,
                startedAt: Date.now(),
                completedAt: null,
                error: null,
            },
            cancelled: false,
            abortHook: null,
            releaseHook: params.releaseHook ?? null,
        }
        this.transfers.set(transferId, internal)
        return internal
    }

    private pruneHistory (): void {
        if (this.transfers.size < MAX_TRANSFER_HISTORY) {
            return
        }
        for (const [id, entry] of this.transfers) {
            if (entry.record.state !== 'running') {
                this.transfers.delete(id)
            }
            if (this.transfers.size < MAX_TRANSFER_HISTORY) {
                break
            }
        }
    }
}

export async function openLocalUploadFileNoFollow (localPath: string): Promise<fs.promises.FileHandle> {
    // Pass O_NOFOLLOW | O_NONBLOCK so symlink swaps between lstat and open fail and FIFOs cannot block before fh.stat().
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)
    let fh: fs.promises.FileHandle
    try {
        fh = await fs.promises.open(localPath, flags)
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ELOOP') {
            throw new SpaceError('PERMISSION_DENIED', `Refusing to upload symbolic link '${localPath}'`)
        }
        throw err
    }
    const openedStat = await fh.stat()
    if (!openedStat.isFile()) {
        await fh.close().catch(() => {})
        throw new SpaceError('INVALID_PARAMS', `Local upload path is not a regular file: '${localPath}'`)
    }
    return fh
}

async function statLocalUploadFile (
    localPath: string,
    maxBytes: number,
): Promise<{ resolvedPath: string, stat: fs.Stats }> {
    const resolvedPath = await validateLocalSftpPath(localPath, 'upload')
    let stat: fs.Stats
    try {
        stat = await fs.promises.lstat(resolvedPath)
    } catch (err) {
        throw new SpaceError('INVALID_PARAMS', `Cannot access local file '${localPath}': ${(err as Error).message}`)
    }
    if (stat.isSymbolicLink()) {
        throw new SpaceError('PERMISSION_DENIED', `Refusing to upload symbolic link '${localPath}'`)
    }
    if (!stat.isFile()) {
        throw new SpaceError('INVALID_PARAMS', `Local path '${localPath}' is not a regular file`)
    }
    if (stat.size > maxBytes) {
        throw new SpaceError('INVALID_PARAMS', `Local file size (${stat.size} bytes) exceeds transfer limit (${maxBytes} bytes)`)
    }
    return { resolvedPath, stat }
}

function clampTransferBytes (value?: number): number {
    if (value === undefined || !Number.isFinite(value)) {
        return DEFAULT_SFTP_TRANSFER_MAX_BYTES
    }
    return Math.min(HARD_SFTP_TRANSFER_MAX_BYTES, Math.max(1024, Math.floor(value)))
}

function computePercent (transferred: number, total: number | null): number | null {
    if (total === null) {
        return null
    }
    if (total === 0) {
        return 100
    }
    return Math.min(100, Math.round((transferred / total) * 100))
}
