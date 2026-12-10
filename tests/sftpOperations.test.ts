import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import test from 'node:test'
import {
    parseChmodMode,
    readBoundedSftpBytes,
    SftpClientLike,
    sftpDelete,
    sftpMkdir,
    SftpRawEntry,
    SftpTransferAdapter,
    SftpTransferManager,
    withSftpAutoRecovery,
    wrapSftpError,
    writeSftpBytes,
} from '../src/core/sftpOperations'
import { SpaceError } from '../src/types'

interface FakeNode {
    type: 'file' | 'dir' | 'symlink'
    content?: Buffer
    mode: number
}

class FakeSftpClient implements SftpClientLike {
    readonly nodes = new Map<string, FakeNode>([
        ['/', { type: 'dir', mode: 0o755 }],
    ])
    failNextWith: Error | null = null
    chunkDelayMs = 0

    private maybeFail (): void {
        if (this.failNextWith) {
            const err = this.failNextWith
            this.failNextWith = null
            throw err
        }
    }

    async stat (p: string): Promise<SftpRawEntry> {
        this.maybeFail()
        const norm = path.posix.normalize(p)
        const node = this.nodes.get(norm)
        if (!node) {
            throw new Error(`No such file: ${norm}`)
        }
        return {
            name: path.posix.basename(norm) || '/',
            fullPath: norm,
            isDirectory: node.type === 'dir',
            isSymlink: node.type === 'symlink',
            mode: node.mode,
            size: node.content?.length ?? 0,
            modified: new Date(1_700_000_000_000),
        }
    }

    async readdir (p: string): Promise<SftpRawEntry[]> {
        this.maybeFail()
        const norm = path.posix.normalize(p)
        const dir = this.nodes.get(norm)
        if (!dir || dir.type !== 'dir') {
            throw new Error(`Not a directory: ${norm}`)
        }
        const entries: SftpRawEntry[] = []
        for (const [fullPath, node] of this.nodes) {
            if (fullPath === norm) {
                continue
            }
            if (path.posix.dirname(fullPath) === norm) {
                entries.push({
                    name: path.posix.basename(fullPath),
                    fullPath,
                    isDirectory: node.type === 'dir',
                    isSymlink: node.type === 'symlink',
                    mode: node.mode,
                    size: node.content?.length ?? 0,
                    modified: new Date(1_700_000_000_000),
                })
            }
        }
        return entries
    }

    async mkdir (p: string): Promise<void> {
        this.maybeFail()
        const norm = path.posix.normalize(p)
        const parent = path.posix.dirname(norm)
        if (!this.nodes.has(parent)) {
            throw new Error(`Parent missing: ${parent}`)
        }
        if (this.nodes.has(norm)) {
            throw new Error(`Already exists: ${norm}`)
        }
        this.nodes.set(norm, { type: 'dir', mode: 0o755 })
    }

    async rmdir (p: string): Promise<void> {
        this.maybeFail()
        const norm = path.posix.normalize(p)
        const children = await this.readdir(norm)
        if (children.length > 0) {
            throw new Error(`Directory not empty: ${norm}`)
        }
        this.nodes.delete(norm)
    }

    async unlink (p: string): Promise<void> {
        this.maybeFail()
        const norm = path.posix.normalize(p)
        if (!this.nodes.has(norm)) {
            throw new Error(`No such file: ${norm}`)
        }
        this.nodes.delete(norm)
    }

    async rename (oldPath: string, newPath: string): Promise<void> {
        this.maybeFail()
        const src = path.posix.normalize(oldPath)
        const dst = path.posix.normalize(newPath)
        const node = this.nodes.get(src)
        if (!node) {
            throw new Error(`No such file: ${src}`)
        }
        this.nodes.delete(src)
        this.nodes.set(dst, node)
    }

    async chmod (p: string, mode: string | number): Promise<void> {
        this.maybeFail()
        const norm = path.posix.normalize(p)
        const node = this.nodes.get(norm)
        if (!node) {
            throw new Error(`No such file: ${norm}`)
        }
        node.mode = typeof mode === 'number' ? mode : Number.parseInt(mode, 8)
    }

    async upload (p: string, transfer: SftpTransferAdapter): Promise<void> {
        try {
            this.maybeFail()
            const chunks: Buffer[] = []
            while (true) {
                if (this.chunkDelayMs > 0) {
                    await new Promise(r => setTimeout(r, this.chunkDelayMs))
                }
                const chunk = await transfer.read!()
                if (!chunk || chunk.length === 0) {
                    break
                }
                chunks.push(Buffer.from(chunk))
            }
            this.nodes.set(path.posix.normalize(p), { type: 'file', content: Buffer.concat(chunks), mode: 0o644 })
            transfer.close()
        } catch (err) {
            transfer.setStatus((err as Error).message)
            transfer.cancel()
            throw err
        }
    }

    async download (p: string, transfer: SftpTransferAdapter): Promise<void> {
        try {
            this.maybeFail()
            const norm = path.posix.normalize(p)
            const node = this.nodes.get(norm)
            if (!node || !node.content) {
                throw new Error(`No such file: ${norm}`)
            }
            const step = 4
            for (let i = 0; i < node.content.length; i += step) {
                if (this.chunkDelayMs > 0) {
                    await new Promise(r => setTimeout(r, this.chunkDelayMs))
                }
                await transfer.write!(node.content.subarray(i, i + step))
            }
            transfer.close()
        } catch (err) {
            transfer.setStatus((err as Error).message)
            transfer.cancel()
            throw err
        }
    }
}

test('sftpMkdir, sftpDelete, parseChmodMode, and symlink/root guards work accurately', async () => {
    assert.equal(parseChmodMode('0755'), 0o755)
    assert.equal(parseChmodMode('644'), 0o644)
    assert.equal(parseChmodMode(0o600), 0o600)
    assert.throws(() => parseChmodMode('999'), (e: unknown) => e instanceof SpaceError && e.code === 'INVALID_PARAMS')

    const sftp = new FakeSftpClient()
    const created = await sftpMkdir(sftp, '/var/app/releases', true)
    assert.deepEqual(created.created, ['/var', '/var/app', '/var/app/releases'])

    await writeSftpBytes(sftp, '/var/app/releases/a.txt', Buffer.from('hello world', 'utf8'))
    sftp.nodes.set('/var/app/releases/link', { type: 'symlink', mode: 0o777 })

    const readRes = await readBoundedSftpBytes(sftp, '/var/app/releases/a.txt', 5)
    assert.equal(readRes.truncated, true)
    assert.equal(readRes.merged.toString('utf8'), 'hello')

    // Non-recursive delete on non-empty dir fails; recursive deletes dir tree and unlinks symlink directly.
    await assert.rejects(() => sftpDelete(sftp, '/var/app', false))
    const delRes = await sftpDelete(sftp, '/var/app', true)
    assert.equal(delRes.deletedType, 'directory')
    assert.equal(delRes.removedCount, 4)
    assert.equal(sftp.nodes.has('/var/app'), false)

    // Symlink pointing to a directory (where stat follows to isDirectory:true) must unlink only the symlink.
    const symlinkTarget = new FakeSftpClient()
    symlinkTarget.nodes.set('/real-dir', { type: 'dir', mode: 0o755 })
    symlinkTarget.nodes.set('/real-dir/keep.txt', { type: 'file', content: Buffer.from('safe'), mode: 0o644 })
    symlinkTarget.nodes.set('/dir-link', { type: 'dir', mode: 0o755 })
    const symlinkClient: SftpClientLike = Object.assign(symlinkTarget, {
        readlink: async (p: string) => {
            if (p === '/dir-link') {
                return '/real-dir'
            }
            throw new Error('Not a symlink')
        },
    })
    const linkDel = await sftpDelete(symlinkClient, '/dir-link/', true)
    assert.equal(linkDel.deletedType, 'file')
    assert.equal(linkDel.removedCount, 1)
    assert.equal(symlinkTarget.nodes.has('/dir-link'), false)
    assert.equal(symlinkTarget.nodes.has('/real-dir/keep.txt'), true)

    // Root, dot, and parent-traversal paths (including trailing-slash variants) are always rejected.
    for (const bad of ['/', '///', '.', './', 'a/../', '..', '../', '../escape/']) {
        await assert.rejects(
            () => sftpDelete(sftp, bad, true),
            (e: unknown) => e instanceof SpaceError && e.code === 'INVALID_PARAMS',
            `sftpDelete must reject '${bad}'`,
        )
        await assert.rejects(
            () => sftpMkdir(sftp, bad, true),
            (e: unknown) => e instanceof SpaceError && e.code === 'INVALID_PARAMS',
            `sftpMkdir must reject '${bad}'`,
        )
    }
})

test('withSftpAutoRecovery retries once on channel errors but not on permission errors', async () => {
    const stale = new FakeSftpClient()
    const fresh = new FakeSftpClient()
    fresh.nodes.set('/ok.txt', { type: 'file', content: Buffer.from('ok'), mode: 0o644 })

    let freshCount = 0
    const acquire = async (forceFresh: boolean): Promise<SftpClientLike> => {
        if (forceFresh) {
            freshCount++
            return fresh
        }
        return stale
    }

    stale.failNextWith = new Error('SFTP channel closed unexpectedly')
    const stat = await withSftpAutoRecovery(acquire, client => client.stat('/ok.txt'))
    assert.equal(stat.name, 'ok.txt')
    assert.equal(freshCount, 1)

    stale.failNextWith = new Error('No such file: /var/log/timeout.log')
    await assert.rejects(() => withSftpAutoRecovery(acquire, client => client.stat('/var/log/timeout.log')), /No such file/)
    assert.equal(freshCount, 1)

    stale.failNextWith = new Error('Permission denied')
    await assert.rejects(() => withSftpAutoRecovery(acquire, client => client.stat('/ok.txt')), /Permission denied/)
    assert.equal(freshCount, 1)
})

test('SftpTransferManager handles sync upload/download, async cancel, and partial file cleanup', async (t) => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tabby-space-sftp-'))
    t.after(async () => {
        await fs.promises.rm(tmpDir, { recursive: true, force: true })
    })

    const localSrc = path.join(tmpDir, 'payload.bin')
    const localDst = path.join(tmpDir, 'nested', 'downloaded.bin')
    const content = Buffer.from('0123456789abcdef'.repeat(8), 'utf8')
    await fs.promises.writeFile(localSrc, content)

    const sftp = new FakeSftpClient()
    const manager = new SftpTransferManager()
    t.after(() => manager.dispose())
    const acquireSftp = async (): Promise<SftpClientLike> => sftp

    const up = await manager.startUpload({
        spaceId: 'agent-1',
        tabId: 'tab-1',
        label: 't1',
        localPath: localSrc,
        remotePath: '/remote.bin',
        sync: true,
        acquireSftp,
    })
    assert.equal(up.state, 'completed')
    assert.equal(up.bytesTransferred, content.length)
    assert.equal(up.percent, 100)

    const down = await manager.startDownload({
        spaceId: 'agent-1',
        tabId: 'tab-1',
        label: 't1',
        remotePath: '/remote.bin',
        localPath: localDst,
        sync: true,
        acquireSftp,
    })
    assert.equal(down.state, 'completed')
    assert.deepEqual(await fs.promises.readFile(localDst), content)

    // Async download with cancellation cleans up temp file and marks cancelled.
    sftp.chunkDelayMs = 25
    const cancelDst = path.join(tmpDir, 'cancelled.bin')
    const asyncDl = await manager.startDownload({
        spaceId: 'agent-1',
        tabId: 'tab-1',
        label: 't1',
        remotePath: '/remote.bin',
        localPath: cancelDst,
        sync: false,
        acquireSftp,
    })
    assert.equal(asyncDl.state, 'running')
    const cancelled = manager.cancelTransfer(asyncDl.transferId)
    assert.equal(cancelled.state, 'cancelled')
    await new Promise(r => setTimeout(r, 80))
    assert.equal(fs.existsSync(cancelDst), false)

    const listed = manager.listTransfers({ spaceId: 'agent-1' })
    assert.equal(listed.length, 3)
    const onlyCancelled = manager.listTransfers({ status: 'cancelled' })
    assert.equal(onlyCancelled.length, 1)
    assert.equal(onlyCancelled[0].transferId, asyncDl.transferId)

    // Cancelling a 0-byte async download while acquireSftp is pending must remain cancelled with no file written.
    sftp.chunkDelayMs = 0
    sftp.nodes.set('/empty.bin', { type: 'file', content: Buffer.alloc(0), mode: 0o644 })
    const emptyDst = path.join(tmpDir, 'empty-cancelled.bin')
    const zeroDl = await manager.startDownload({
        spaceId: 'agent-1',
        tabId: 'tab-1',
        label: 't1',
        remotePath: '/empty.bin',
        localPath: emptyDst,
        sync: false,
        acquireSftp: async () => {
            await new Promise(r => setTimeout(r, 30))
            return sftp
        },
    })
    assert.equal(manager.cancelTransfer(zeroDl.transferId).state, 'cancelled')
    await new Promise(r => setTimeout(r, 80))
    assert.equal(manager.getTransfer(zeroDl.transferId)?.state, 'cancelled')
    assert.equal(fs.existsSync(emptyDst), false)

    // Pre-transfer download errors (e.g. missing remote file) wrap to SFTP_FAILED while SpaceError passes through.
    let rawDownloadErr: unknown
    try {
        await manager.startDownload({
            spaceId: 'agent-1',
            tabId: 'tab-1',
            label: 't1',
            remotePath: '/missing-file.bin',
            localPath: path.join(tmpDir, 'missing.bin'),
            sync: true,
            acquireSftp,
        })
    } catch (err) {
        rawDownloadErr = err
    }
    const wrapped = wrapSftpError('sftp_download', '/missing-file.bin', rawDownloadErr)
    assert.equal(wrapped.code, 'SFTP_FAILED')
    assert.match(wrapped.message, /No such file/)

    const invalidErr = new SpaceError('INVALID_PARAMS', 'directory not allowed')
    assert.equal(wrapSftpError('sftp_download', '/dir', invalidErr), invalidErr)
})
