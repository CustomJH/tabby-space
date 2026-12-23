import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import test from 'node:test'
import {
    decodeSftpWritePayload,
    HARD_SFTP_WRITE_MAX_BYTES,
    isBlockedTabbyLocalPath,
    isDangerousChmodMode,
    isSensitiveLocalSftpPath,
    isSensitiveRemoteSftpPath,
    openLocalUploadFileNoFollow,
    parseChmodMode,
    readBoundedSftpBytes,
    resolveCanonicalLocalSftpLockKey,
    SftpClientLike,
    sftpDelete,
    sftpMkdir,
    SftpRawEntry,
    SftpTransferAdapter,
    SftpTransferManager,
    validateLocalSftpPath,
    validateRemoteSftpPath,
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

test('SFTP security guards enforce write cap, remote/local path validation, symlink blocking, 0600 downloads, and sensitivity classifiers', async () => {
    // 1) sftp_write 4 MiB cap (both utf8 and base64)
    const okUtf8 = decodeSftpWritePayload('hello', 'utf8')
    assert.equal(okUtf8.toString('utf8'), 'hello')
    const hugeUtf8 = 'a'.repeat(HARD_SFTP_WRITE_MAX_BYTES + 1)
    assert.throws(
        () => decodeSftpWritePayload(hugeUtf8, 'utf8'),
        (err: unknown) => err instanceof SpaceError && err.code === 'INVALID_PARAMS',
    )
    const hugeB64 = Buffer.alloc(HARD_SFTP_WRITE_MAX_BYTES + 1, 0x41).toString('base64')
    assert.throws(
        () => decodeSftpWritePayload(hugeB64, 'base64'),
        (err: unknown) => err instanceof SpaceError && err.code === 'INVALID_PARAMS',
    )

    // 2) Remote path validation
    assert.equal(validateRemoteSftpPath('/', { allowRoot: true }), '/')
    assert.equal(validateRemoteSftpPath('.', { allowCurrentDir: true }), '.')
    assert.equal(validateRemoteSftpPath('/srv/releases/app.tar.gz'), '/srv/releases/app.tar.gz')
    for (const bad of ['', '   ', '/srv/a\0b', '/srv/a\nb', '..', '../etc/shadow']) {
        assert.throws(
            () => validateRemoteSftpPath(bad),
            (err: unknown) => err instanceof SpaceError && err.code === 'INVALID_PARAMS',
            `Expected rejection for remote path: ${JSON.stringify(bad)}`,
        )
    }
    assert.throws(() => validateRemoteSftpPath('/'), (err: unknown) => err instanceof SpaceError && err.code === 'INVALID_PARAMS')

    // 3) Local path validation, UNC block, Tabby self-modification block, and symlink blocking
    assert.equal(isBlockedTabbyLocalPath('/Users/demo/Library/Application Support/tabby/config.yaml'), true)
    assert.equal(isBlockedTabbyLocalPath('/Users/demo/Library/Application Support/tabby/plugins/node_modules/evil/index.js'), true)
    assert.equal(isBlockedTabbyLocalPath('/Users/demo/Library/Application Support/tabby/tabby-space/activity-log.jsonl'), true)
    assert.equal(isBlockedTabbyLocalPath('/Users/demo/projects/app/index.js'), false)

    await assert.rejects(
        () => validateLocalSftpPath('relative/file.txt', 'download'),
        (err: unknown) => err instanceof SpaceError && err.code === 'INVALID_PARAMS',
    )
    await assert.rejects(
        () => validateLocalSftpPath('//evil.example/share/a', 'upload'),
        (err: unknown) => err instanceof SpaceError && err.code === 'PERMISSION_DENIED',
    )
    await assert.rejects(
        () => validateLocalSftpPath('\\\\evil.example\\share\\a', 'download'),
        (err: unknown) => err instanceof SpaceError && err.code === 'PERMISSION_DENIED',
    )
    await assert.rejects(
        () => validateLocalSftpPath('/dev/null', 'upload'),
        (err: unknown) => err instanceof SpaceError && err.code === 'PERMISSION_DENIED',
    )
    await assert.rejects(
        () => validateLocalSftpPath('/Users/demo/Library/Application Support/tabby/config.yaml', 'download'),
        (err: unknown) => err instanceof SpaceError && err.code === 'PERMISSION_DENIED',
    )

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabby-sftp-sec-'))
    try {
        const realSecret = path.join(tmpDir, 'target.txt')
        fs.writeFileSync(realSecret, 'secret-data', 'utf8')
        const symlinkPath = path.join(tmpDir, 'leak.txt')
        fs.symlinkSync(realSecret, symlinkPath)

        await assert.rejects(
            () => validateLocalSftpPath(symlinkPath, 'upload'),
            (err: unknown) => err instanceof SpaceError && err.code === 'PERMISSION_DENIED',
        )
        await assert.rejects(
            () => validateLocalSftpPath(symlinkPath, 'download'),
            (err: unknown) => err instanceof SpaceError && err.code === 'PERMISSION_DENIED',
        )

        const sftp = new FakeSftpClient()
        sftp.nodes.set('/srv/data.bin', { type: 'file', content: Buffer.from('secure-payload', 'utf8'), mode: 0o644 })
        const manager = new SftpTransferManager()
        const dstFile = path.join(tmpDir, 'downloaded.bin')
        await manager.startDownload({
            spaceId: 'agent-1',
            tabId: 'tab-1',
            label: 't1',
            remotePath: '/srv/data.bin',
            localPath: dstFile,
            sync: true,
            acquireSftp: async () => sftp,
        })
        assert.equal(fs.readFileSync(dstFile, 'utf8'), 'secure-payload')
        if (process.platform !== 'win32') {
            assert.equal(fs.statSync(dstFile).mode & 0o777, 0o600)
        }
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    // 4) Sensitive path & dangerous chmod classifiers
    const fakeHome = '/Users/demo'
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.ssh/id_ed25519', fakeHome), true)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.aws/credentials', fakeHome), true)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/project/.env.production', fakeHome), true)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/project/.env.example', fakeHome), false)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/project/dist/app.tar.gz', fakeHome), false)
    assert.equal(isSensitiveLocalSftpPath('/private/var/root/secret.txt', fakeHome), true)
    assert.equal(isSensitiveLocalSftpPath('/System/Volumes/Data/Users/demo/.config/gh/hosts.yml', fakeHome), true)
    assert.equal(isSensitiveLocalSftpPath('/System/Volumes/Data/private/etc/hosts', fakeHome), true)

    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.gemini/antigravity-cli/brain/conv-1/scratch/out.json', fakeHome), false)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.claude/projects/foo/note.txt', fakeHome), false)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.codex/sessions/log.jsonl', fakeHome), false)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.gemini/config/mcp_config.json', fakeHome), true)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.gemini/oauth_creds.json', fakeHome), true)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.codex/config.toml', fakeHome), true)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.codex/auth.json', fakeHome), true)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.claude.json', fakeHome), true)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.claude/.credentials.json', fakeHome), true)
    assert.equal(isSensitiveLocalSftpPath('/Users/demo/.cursor/mcp.json', fakeHome), true)

    assert.equal(isSensitiveRemoteSftpPath('/etc/shadow'), true)
    assert.equal(isSensitiveRemoteSftpPath('/etc/crontab'), true)
    assert.equal(isSensitiveRemoteSftpPath('/etc/cron.d/pwn'), true)
    assert.equal(isSensitiveRemoteSftpPath('/etc/cron.daily/pwn'), true)
    assert.equal(isSensitiveRemoteSftpPath('C:\\Users\\demo\\.ssh\\authorized_keys'), true)
    assert.equal(isSensitiveRemoteSftpPath('/root/.ssh/authorized_keys'), true)
    assert.equal(isSensitiveRemoteSftpPath('/srv/app/.env'), true)
    assert.equal(isSensitiveRemoteSftpPath('/etc/demo.conf'), false)
    assert.equal(isSensitiveRemoteSftpPath('/srv/app/build.tar.gz'), false)

    assert.equal(isBlockedTabbyLocalPath('C:\\Users\\demo\\AppData\\Roaming\\tabby\\config.yaml.'), true)
    assert.equal(isBlockedTabbyLocalPath('C:\\Users\\demo\\AppData\\Roaming\\tabby\\config.yaml::$DATA'), true)

    assert.equal(isDangerousChmodMode('4755'), true)
    assert.equal(isDangerousChmodMode('2755'), true)
    assert.equal(isDangerousChmodMode('0666'), true)
    assert.equal(isDangerousChmodMode('0640'), false)
    assert.equal(isDangerousChmodMode('0755'), false)
})

test('openLocalUploadFileNoFollow reads regular files, rejects symlinks on POSIX, and rejects directories', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabby-sftp-nofollow-'))
    try {
        const regularFile = path.join(tmpDir, 'payload.txt')
        fs.writeFileSync(regularFile, 'safe-content', 'utf8')
        const fh = await openLocalUploadFileNoFollow(regularFile)
        try {
            assert.equal(await fh.readFile('utf8'), 'safe-content')
        } finally {
            await fh.close()
        }

        const subDir = path.join(tmpDir, 'dir')
        fs.mkdirSync(subDir)
        await assert.rejects(
            () => openLocalUploadFileNoFollow(subDir),
            (err: unknown) => err instanceof SpaceError && err.code === 'INVALID_PARAMS',
        )

        if (process.platform !== 'win32') {
            const linkFile = path.join(tmpDir, 'link.txt')
            fs.symlinkSync(regularFile, linkFile)
            await assert.rejects(
                () => openLocalUploadFileNoFollow(linkFile),
                (err: unknown) => err instanceof SpaceError && err.code === 'PERMISSION_DENIED',
            )
        }
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
    }
})

test('SftpTransferManager soft-detaches sync upload after syncWaitMs while transfer keeps running in background', async (t) => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tabby-space-sftp-detach-'))
    t.after(async () => {
        await fs.promises.rm(tmpDir, { recursive: true, force: true })
    })

    const localSrc = path.join(tmpDir, 'slow.bin')
    await fs.promises.writeFile(localSrc, Buffer.alloc(64, 0x61))

    let finishUpload!: () => void
    const slowSftp = new FakeSftpClient()
    const origUpload = slowSftp.upload.bind(slowSftp)
    slowSftp.upload = async (remotePath, transfer) => {
        await new Promise<void>((resolve) => {
            finishUpload = resolve
        })
        await origUpload(remotePath, transfer)
    }

    const manager = new SftpTransferManager()
    t.after(() => manager.dispose())

    const started = Date.now()
    const rec = await manager.startUpload({
        spaceId: 'agent-1',
        tabId: 'tab-1',
        label: 't1',
        localPath: localSrc,
        remotePath: '/slow.bin',
        sync: true,
        syncWaitMs: 60,
        acquireSftp: async () => slowSftp,
    })
    assert.ok(Date.now() - started < 500)
    assert.equal(rec.state, 'running')

    finishUpload()
    await new Promise(r => setTimeout(r, 40))
    const done = manager.getTransfer(rec.transferId)
    assert.equal(done?.state, 'completed')
})

test('resolveCanonicalLocalSftpLockKey collapses symlink directory aliases to one lock key', async (t) => {
    const realDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tabby-space-lock-real-'))
    const aliasParent = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tabby-space-lock-alias-'))
    const aliasDir = path.join(aliasParent, 'dir-link')
    await fs.promises.symlink(realDir, aliasDir)
    t.after(async () => {
        await fs.promises.rm(realDir, { recursive: true, force: true })
        await fs.promises.rm(aliasParent, { recursive: true, force: true })
    })

    const keyReal = await resolveCanonicalLocalSftpLockKey(path.join(realDir, 'output.bin'))
    const keyAlias = await resolveCanonicalLocalSftpLockKey(path.join(aliasDir, 'output.bin'))
    assert.equal(keyAlias, keyReal)
})

test('SftpTransferManager invokes onSettled only when async transfer finishes, cancels, or pre-flight fails', async (t) => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tabby-space-sftp-settled-'))
    t.after(async () => {
        await fs.promises.rm(tmpDir, { recursive: true, force: true })
    })

    const localSrc = path.join(tmpDir, 'src.bin')
    await fs.promises.writeFile(localSrc, Buffer.alloc(32, 0x42))

    let markUploadStarted!: () => void
    const uploadStarted = new Promise<void>((resolve) => {
        markUploadStarted = resolve
    })
    let finishUpload!: () => void
    const slowSftp = new FakeSftpClient()
    const origUpload = slowSftp.upload.bind(slowSftp)
    slowSftp.upload = async (remotePath, transfer) => {
        markUploadStarted()
        await new Promise<void>((resolve) => {
            finishUpload = resolve
        })
        await origUpload(remotePath, transfer)
    }

    const manager = new SftpTransferManager()
    t.after(() => manager.dispose())

    // 1) Async upload keeps lock callback alive until background upload completes.
    let uploadSettled = 0
    const upRec = await manager.startUpload({
        spaceId: 'agent-1',
        tabId: 'tab-1',
        label: 't1',
        localPath: localSrc,
        remotePath: '/async.bin',
        sync: false,
        onSettled: () => { uploadSettled++ },
        acquireSftp: async () => slowSftp,
    })
    assert.equal(upRec.state, 'running')
    await uploadStarted
    assert.equal(uploadSettled, 0)
    finishUpload()
    await new Promise(r => setTimeout(r, 40))
    assert.equal(uploadSettled, 1)

    // 2) Cancelled async download fires onSettled once immediately.
    const hangSftp = new FakeSftpClient()
    hangSftp.nodes.set('/hang.bin', { type: 'file', content: Buffer.from('abc'), mode: 0o644 })
    let markDlStarted!: () => void
    const dlStarted = new Promise<void>((resolve) => {
        markDlStarted = resolve
    })
    let releaseDl!: () => void
    hangSftp.download = async () => {
        markDlStarted()
        await new Promise<void>((resolve) => {
            releaseDl = resolve
        })
    }
    let dlSettled = 0
    const dlRec = await manager.startDownload({
        spaceId: 'agent-1',
        tabId: 'tab-1',
        label: 't1',
        remotePath: '/hang.bin',
        localPath: path.join(tmpDir, 'dl.bin'),
        sync: false,
        onSettled: () => { dlSettled++ },
        acquireSftp: async () => hangSftp,
    })
    await dlStarted
    assert.equal(dlSettled, 0)
    manager.cancelTransfer(dlRec.transferId)
    assert.equal(dlSettled, 1)
    releaseDl()
    await new Promise(r => setTimeout(r, 20))
    assert.equal(dlSettled, 1)

    // 3) Pre-flight failure on startDownload still fires onSettled exactly once.
    let failSettled = 0
    await assert.rejects(() => manager.startDownload({
        spaceId: 'agent-1',
        tabId: 'tab-1',
        label: 't1',
        remotePath: '/does-not-exist.bin',
        localPath: path.join(tmpDir, 'miss.bin'),
        sync: false,
        onSettled: () => { failSettled++ },
        acquireSftp: async () => slowSftp,
    }))
    assert.equal(failSettled, 1)
})
