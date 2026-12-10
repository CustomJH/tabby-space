import { randomBytes } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import {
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
    maxBytes?: number
    acquireSftp: (forceFresh: boolean) => Promise<SftpClientLike>
}

export interface StartDownloadOptions {
    spaceId: string
    tabId: string
    label: string
    remotePath: string
    localPath: string
    sync: boolean
    maxBytes?: number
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
const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const NON_CHANNEL_FS_ERROR_RE = /no such file|enoent|permission denied|eacces|already exists|eexist|not a directory|enotdir|is a directory|eisdir|not empty|enotempty|enospc|disk full|invalid/i
const CHANNEL_ERROR_RE = /\b(?:channel|connection|session|socket|stream|transport|sftp)\b.{0,30}\b(?:closed|broken|reset|lost|dropped|ended|disconnect|eof|timeout)\b|unexpected eof|ssh_fx_no_connection|ssh_fx_connection_lost|epipe|econnreset|etimedout/i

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
    if (encoding === 'base64') {
        const cleaned = content.replace(/\s+/g, '')
        if (!STRICT_BASE64_RE.test(cleaned)) {
            throw new SpaceError('INVALID_PARAMS', 'Invalid base64 content for sftp_write')
        }
        return Buffer.from(cleaned, 'base64')
    }
    return Buffer.from(content, 'utf8')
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
    const normalized = normalizePosixSftpPath(remotePath)
    if (!normalized || normalized === '.' || normalized === '/' || normalized === '..' || normalized.startsWith('../')) {
        throw new SpaceError('INVALID_PARAMS', `Invalid directory path '${remotePath}'`)
    }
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
    const normalized = normalizePosixSftpPath(remotePath)
    if (!normalized || normalized === '/' || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
        throw new SpaceError('INVALID_PARAMS', `Refusing to delete protected path '${remotePath}'`)
    }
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
        const maxBytes = clampTransferBytes(options.maxBytes)
        const localStat = await statLocalUploadFile(options.localPath, maxBytes)
        const internal = this.createEntry({
            spaceId: options.spaceId,
            tabId: options.tabId,
            label: options.label,
            direction: 'upload',
            localPath: options.localPath,
            remotePath: options.remotePath,
            totalBytes: localStat.size,
        })

        const work = this.executeUpload(internal, options.acquireSftp, maxBytes)
        if (options.sync) {
            await work
            if (internal.record.state === 'failed') {
                throw new SpaceError('SFTP_FAILED', internal.record.error ?? 'SFTP upload failed', {
                    transferId: internal.record.transferId,
                })
            }
            return { ...internal.record }
        }
        void work.catch(() => {})
        return { ...internal.record }
    }

    async startDownload (options: StartDownloadOptions): Promise<SftpTransferRecord> {
        const maxBytes = clampTransferBytes(options.maxBytes)
        const remoteStat = await withSftpAutoRecovery(options.acquireSftp, sftp => sftp.stat(options.remotePath))
        if (remoteStat.isDirectory) {
            throw new SpaceError('INVALID_PARAMS', `Remote path '${options.remotePath}' is a directory; sftp_download expects a file`)
        }
        if (remoteStat.size > maxBytes) {
            throw new SpaceError(
                'INVALID_PARAMS',
                `Remote file size (${remoteStat.size} bytes) exceeds transfer limit (${maxBytes} bytes)`,
            )
        }
        await fs.promises.mkdir(path.dirname(options.localPath), { recursive: true })

        const internal = this.createEntry({
            spaceId: options.spaceId,
            tabId: options.tabId,
            label: options.label,
            direction: 'download',
            localPath: options.localPath,
            remotePath: options.remotePath,
            totalBytes: Number.isFinite(remoteStat.size) ? remoteStat.size : null,
        })

        const work = this.executeDownload(internal, options.acquireSftp, maxBytes)
        if (options.sync) {
            await work
            if (internal.record.state === 'failed') {
                throw new SpaceError('SFTP_FAILED', internal.record.error ?? 'SFTP download failed', {
                    transferId: internal.record.transferId,
                })
            }
            return { ...internal.record }
        }
        void work.catch(() => {})
        return { ...internal.record }
    }

    private async executeUpload (
        internal: InternalTransfer,
        acquireSftp: (forceFresh: boolean) => Promise<SftpClientLike>,
        maxBytes: number,
    ): Promise<void> {
        let fh: fs.promises.FileHandle | null = null
        try {
            fh = await fs.promises.open(internal.record.localPath, 'r')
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
                }
                const fileHandle = await fs.promises.open(tmpPath, 'w')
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
            await fs.promises.rename(tmpPath, internal.record.localPath)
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

async function statLocalUploadFile (localPath: string, maxBytes: number): Promise<fs.Stats> {
    let stat: fs.Stats
    try {
        stat = await fs.promises.stat(localPath)
    } catch (err) {
        throw new SpaceError('INVALID_PARAMS', `Cannot access local file '${localPath}': ${(err as Error).message}`)
    }
    if (!stat.isFile()) {
        throw new SpaceError('INVALID_PARAMS', `Local path '${localPath}' is not a regular file`)
    }
    if (stat.size > maxBytes) {
        throw new SpaceError('INVALID_PARAMS', `Local file size (${stat.size} bytes) exceeds transfer limit (${maxBytes} bytes)`)
    }
    return stat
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
