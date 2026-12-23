import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn } from 'node:child_process'
import { CommandRunner, clampExecTimeoutMs, clampWaitTimeoutMs, paginateLines, stripAnsi, TerminalIoChannel } from '../src/core/commandRunner'
import { SpaceError } from '../src/types'

function createFakeChannel (tabId: string, onInput: (data: string, emit: (chunk: string) => void) => void): TerminalIoChannel {
    const listeners = new Set<(chunk: string) => void>()
    const emit = (chunk: string): void => {
        for (const fn of listeners) {
            fn(chunk)
        }
    }
    return {
        tabId,
        sendInput: (data: string) => {
            onInput(data, emit)
        },
        subscribeOutput: (cb) => {
            listeners.add(cb)
            return () => listeners.delete(cb)
        },
    }
}

test('stripAnsi cleans CSI color sequences and BEL/ST-terminated OSC sequences', () => {
    const raw = '\x1b]0;user@host:~\x07\x1b]7;file://host/tmp\x1b\\\x1b[32mhello\x1b[0m\r\nworld\r\n'
    assert.equal(stripAnsi(raw), 'hello\nworld\n')
})

test('CommandRunner sentinel mode ignores echoed command line and captures exact exit code', async () => {
    const runner = new CommandRunner()
    const channel = createFakeChannel('tab-1', (data, emit) => {
        // Extract runtime markers from wrapped command to simulate a real POSIX PTY with echo.
        const beginMatch = /'(__TS_B_[0-9a-f]+__)'/.exec(data)
        const endMatch = /'(__TS_E_[0-9a-f]+:)'/.exec(data)
        assert.ok(beginMatch && endMatch)
        const beginTag = beginMatch[1]
        const endPrefix = endMatch[1]

        setTimeout(() => {
            // 1) PTY echoes the full wrapped command line first
            emit(`user@srv:~$ ${data}\r\n`)
            // 2) Shell prints begin marker, colored output, then end marker with exit code 42
            emit(`\r\n${beginTag}\r\n`)
            emit('\x1b[31merror line 1\x1b[0m\r\nline 2\r\n')
            emit(`\r\n${endPrefix}42__\r\nuser@srv:~$ `)
        }, 15)
    })

    const res = await runner.execCommand(channel, { command: 'false_cmd', timeoutMs: 3000 })
    assert.equal(res.timedOut, false)
    assert.equal(res.exitCode, 42)
    assert.equal(res.mode, 'sentinel')
    assert.equal(res.output, 'error line 1\nline 2\n')
})

test('CommandRunner blocks concurrent exec_command on the same tab with EXEC_BUSY', async () => {
    const runner = new CommandRunner()
    const channel = createFakeChannel('tab-busy', () => {
        // Never emits completion so first command stays active until timeout.
    })

    const first = runner.execCommand(channel, { command: 'sleep 10', timeoutMs: 500 })
    await assert.rejects(
        () => runner.execCommand(channel, { command: 'echo second', timeoutMs: 500 }),
        (err: unknown) => err instanceof SpaceError && err.code === 'EXEC_BUSY',
    )
    const timedOut = await first
    assert.equal(timedOut.timedOut, true)
    assert.equal(timedOut.exitCode, null)
})

test('CommandRunner waitForOutput resolves immediately on regex match and paginates buffers cleanly', async () => {
    const runner = new CommandRunner()
    let emitFn: ((chunk: string) => void) | null = null
    const channel: TerminalIoChannel = {
        tabId: 'tab-wait',
        sendInput: () => {},
        subscribeOutput: (cb) => {
            emitFn = cb
            return () => { emitFn = null }
        },
    }

    const waitPromise = runner.waitForOutput(channel, { pattern: 'READY:\\d+', timeoutMs: 3000 })
    setTimeout(() => {
        emitFn?.('booting...\r\n')
        emitFn?.('\x1b[32mREADY:8080\x1b[0m\r\n')
    }, 20)

    const waitRes = await waitPromise
    assert.equal(waitRes.matched, true)
    assert.equal(waitRes.timedOut, false)
    assert.match(waitRes.output, /READY:8080/)

    const page = paginateLines(['l0', 'l1', 'l2', 'l3', 'l4'], { offset: 1, limit: 2 })
    assert.deepEqual(page.lines, ['l1', 'l2'])
    assert.equal(page.startLine, 1)
    assert.equal(page.endLine, 3)
    assert.equal(page.hasMore, true)
})

test('CommandRunner wraps comments safely and aborts immediately when tab closes', async () => {
    const runner = new CommandRunner()
    let capturedWrapped = ''
    const channel = createFakeChannel('tab-close', (data) => {
        capturedWrapped = data
    })

    const running = runner.execCommand(channel, { command: 'echo ok # trailing comment', timeoutMs: 10_000 })
    assert.equal(runner.isRunning('tab-close'), true)
    assert.match(capturedWrapped, /\{\necho ok # trailing comment\n\}; __ts_ec=\$\?/)

    runner.cancelTab('tab-close', 'closed by user')
    const result = await running
    assert.equal(result.timedOut, false)
    assert.equal(result.exitCode, null)
    assert.equal(runner.isRunning('tab-close'), false)
})

test('CommandRunner supports powershell and cmd modes with negative exit codes', async () => {
    const runner = new CommandRunner()

    const psChannel = createFakeChannel('tab-ps', (data, emit) => {
        const beginMatch = /'(__TS_B_[0-9a-f]+__)'/.exec(data)
        const endMatch = /'(__TS_E_[0-9a-f]+:)'/.exec(data)
        assert.ok(beginMatch && endMatch)
        assert.match(data, /\$global:LASTEXITCODE = \$null/)
        assert.match(data, /\$LASTEXITCODE/)
        setTimeout(() => {
            emit(`PS C:\\> ${data}\r\n`)
            emit(`\r\n${beginMatch[1]}\r\nhello ps\r\n${endMatch[1]}-1073741510__\r\nPS C:\\> `)
        }, 10)
    })
    const psRes = await runner.execCommand(psChannel, { command: 'Get-Date', mode: 'powershell', timeoutMs: 3000 })
    assert.equal(psRes.mode, 'powershell')
    assert.equal(psRes.exitCode, -1073741510)
    assert.equal(psRes.output, 'hello ps')

    let psCommentInput = ''
    const psCommentChannel = createFakeChannel('tab-ps-comment', (data, emit) => {
        psCommentInput = data
        const beginMatch = /'(__TS_B_[0-9a-f]+__)'/.exec(data)
        const endMatch = /'(__TS_E_[0-9a-f]+:)'/.exec(data)
        assert.ok(beginMatch && endMatch)
        setTimeout(() => {
            emit(`\r\n${beginMatch[1]}\r\nok\r\n${endMatch[1]}0__\r\n`)
        }, 5)
    })
    const psCommentRes = await runner.execCommand(psCommentChannel, { command: 'Write-Output ok # trailing comment', mode: 'powershell', timeoutMs: 3000 })
    assert.equal(psCommentRes.exitCode, 0)
    assert.match(psCommentInput, /FromBase64String/)

    const cmdChannel = createFakeChannel('tab-cmd', (data, emit) => {
        const beginMatch = /echo (__TS_B_[0-9a-f]+__)/.exec(data)
        const endMatch = /call echo (__TS_E_[0-9a-f]+:)\^%ERRORLEVEL\^%__/.exec(data)
        assert.ok(beginMatch && endMatch)
        setTimeout(() => {
            emit(`C:\\> ${data}\r\n`)
            // Include a trailing space after beginTag to mirror real cmd.exe spacing quirks.
            emit(`\r\n${beginMatch[1]} \r\nhi cmd\r\n${endMatch[1]}5__\r\nC:\\> `)
        }, 10)
    })
    const cmdRes = await runner.execCommand(cmdChannel, { command: 'dir', mode: 'cmd', timeoutMs: 3000 })
    assert.equal(cmdRes.mode, 'cmd')
    assert.equal(cmdRes.exitCode, 5)
    assert.equal(cmdRes.output, 'hi cmd')

    const ansiBeginChannel = createFakeChannel('tab-raw-ansi', (data, emit) => {
        const beginMatch = /'(__TS_B_[0-9a-f]+__)'/.exec(data)
        const endMatch = /'(__TS_E_[0-9a-f]+:)'/.exec(data)
        assert.ok(beginMatch && endMatch)
        setTimeout(() => {
            emit(`echo ${data}\r\n\x1b[0m${beginMatch[1]}\r\n\x1b[32mgreen\x1b[0m\r\n${endMatch[1]}0__\r\n`)
        }, 10)
    })
    const ansiRawRes = await runner.execCommand(ansiBeginChannel, { command: 'echo green', rawOutput: true, timeoutMs: 3000 })
    assert.equal(ansiRawRes.exitCode, 0)
    assert.equal(ansiRawRes.output, '\x1b[32mgreen\x1b[0m')
})

test('CommandRunner sends Ctrl+C on timeout when onTimeout=abort, tracks active commands per pane, and aborts cleanly', async () => {
    const runner = new CommandRunner()
    const sentInputs: string[] = []
    const timeoutChannel = createFakeChannel('tab-to', (data) => {
        sentInputs.push(data)
    })

    const timedOut = await runner.execCommand(timeoutChannel, {
        command: 'sleep 99',
        timeoutMs: 500,
        onTimeout: 'abort',
    })
    assert.equal(timedOut.timedOut, true)
    assert.equal(timedOut.abortedOnTimeout, true)
    assert.equal(sentInputs[sentInputs.length - 1], '\x03')

    const pane0 = { ...createFakeChannel('tab-split', () => {}), paneIndex: 0 }
    const pane1 = { ...createFakeChannel('tab-split', () => {}), paneIndex: 1 }

    const p0 = runner.execCommand(pane0, { command: 'tail -f /var/log/a', timeoutMs: 10_000 })
    const p1 = runner.execCommand(pane1, { command: 'tail -f /var/log/b', timeoutMs: 10_000 })

    assert.equal(runner.isRunning('tab-split', 0), true)
    assert.equal(runner.isRunning('tab-split', 1), true)
    assert.equal(runner.listActiveCommands(new Set(['tab-split'])).length, 2)
    assert.equal(runner.getActiveCommand('tab-split', 1)?.command, 'tail -f /var/log/b')

    let sigintCount = 0
    const abortRes = runner.abortCommand('tab-split', () => {
        sigintCount++
        return true
    }, 0)
    assert.equal(abortRes.aborted, true)
    assert.equal(abortRes.wasRunning, true)
    assert.equal(abortRes.signalSent, true)
    assert.equal(sigintCount, 1)

    await p0
    assert.equal(runner.isRunning('tab-split', 0), false)
    assert.equal(runner.isRunning('tab-split', 1), true)

    runner.cancelPane('tab-split', 1, 'Session reconnecting')
    await p1
    assert.equal(runner.isRunning('tab-split'), false)
})

test('CommandRunner caps MCP wait timeouts at 55s, adds soft-detach hint, and releases locks on AbortSignal without Ctrl+C', async () => {
    assert.equal(clampExecTimeoutMs(3_600_000), 55_000)
    assert.equal(clampExecTimeoutMs(100), 500)
    assert.equal(clampWaitTimeoutMs(300_000), 55_000)
    assert.equal(clampWaitTimeoutMs(10), 200)

    const runner = new CommandRunner()
    const sentInputs: string[] = []
    const softChannel = createFakeChannel('tab-soft', (data) => {
        sentInputs.push(data)
    })

    const soft = await runner.execCommand(softChannel, { command: 'sleep 100', timeoutMs: 500, onTimeout: 'keep' })
    assert.equal(soft.timedOut, true)
    assert.equal(soft.abortedOnTimeout, false)
    assert.equal(soft.stillRunning, true)
    assert.match(soft.hint ?? '', /background=true/)
    assert.equal(sentInputs.includes('\x03'), false)

    const ac = new AbortController()
    const abortChannel = createFakeChannel('tab-disconnect', (data) => {
        sentInputs.push(data)
    })
    const pending = runner.execCommand(abortChannel, {
        command: 'long_job',
        timeoutMs: 30_000,
        signal: ac.signal,
    })
    assert.equal(runner.isRunning('tab-disconnect'), true)
    ac.abort()
    const detached = await pending
    assert.equal(detached.timedOut, false)
    assert.equal(detached.abortedOnTimeout, false)
    assert.equal(runner.isRunning('tab-disconnect'), false)
    assert.equal(sentInputs.includes('\x03'), false)

    // Subsequent call on the same tab must succeed immediately instead of throwing EXEC_BUSY.
    const nextChannel = createFakeChannel('tab-disconnect', (data, emit) => {
        const beginMatch = /'(__TS_B_[0-9a-f]+__)'/.exec(data)
        const endMatch = /'(__TS_E_[0-9a-f]+:)'/.exec(data)
        assert.ok(beginMatch && endMatch)
        setTimeout(() => {
            emit(`\r\n${beginMatch[1]}\r\nok\r\n${endMatch[1]}0__\r\n`)
        }, 5)
    })
    const followUp = await runner.execCommand(nextChannel, { command: 'echo ok', timeoutMs: 2_000 })
    assert.equal(followUp.exitCode, 0)
    assert.equal(followUp.output, 'ok')
})

test('CommandRunner background mode supports sentinel (real /bin/sh), powershell, cmd, and raw', async () => {
    const runner = new CommandRunner()

    if (process.platform !== 'win32') {
        const sh = spawn('/bin/sh', [], { stdio: ['pipe', 'pipe', 'pipe'] })
        const listeners = new Set<(chunk: string) => void>()
        sh.stdout.setEncoding('utf8')
        sh.stdout.on('data', (chunk: string) => {
            for (const fn of listeners) {
                fn(chunk)
            }
        })
        const channel: TerminalIoChannel = {
            tabId: 'tab-bg-sh',
            sendInput: (data: string) => {
                sh.stdin.write(`${data}\n`)
            },
            subscribeOutput: (cb) => {
                listeners.add(cb)
                return () => listeners.delete(cb)
            },
        }
        try {
            const started = Date.now()
            const res = await runner.execCommand(channel, {
                command: 'sleep 5',
                mode: 'sentinel',
                background: true,
                timeoutMs: 3_600_000,
            })
            const elapsed = Date.now() - started
            assert.equal(res.background, true)
            assert.equal(res.stillRunning, true)
            assert.equal(res.exitCode, 0)
            assert.equal(res.timedOut, false)
            assert.ok(typeof res.pid === 'number' && res.pid > 0, `expected pid > 0, got ${res.pid}`)
            assert.ok(elapsed < 2_000, `expected fast return, took ${elapsed}ms`)
            try {
                process.kill(res.pid!, 'SIGTERM')
            } catch {
                // Already exited.
            }
        } finally {
            sh.kill('SIGKILL')
        }
    }

    const psChannel = createFakeChannel('tab-bg-ps', (data, emit) => {
        const beginMatch = /'(__TS_B_[0-9a-f]+__)'/.exec(data)
        const endMatch = /'(__TS_E_[0-9a-f]+:)'/.exec(data)
        assert.ok(beginMatch && endMatch)
        assert.match(data, /Start-Job/)
        setTimeout(() => {
            emit(`\r\n${beginMatch[1]}\r\n${endMatch[1]}0:7__\r\n`)
        }, 5)
    })
    const psBg = await runner.execCommand(psChannel, { command: 'Start-Sleep 5', mode: 'powershell', background: true })
    assert.equal(psBg.background, true)
    assert.equal(psBg.pid, 7)

    const cmdChannel = createFakeChannel('tab-bg-cmd', (data, emit) => {
        const beginMatch = /echo (__TS_B_[0-9a-f]+__)/.exec(data)
        const endMatch = /call echo (__TS_E_[0-9a-f]+:)\^%ERRORLEVEL\^%__/.exec(data)
        assert.ok(beginMatch && endMatch)
        assert.match(data, /start "" \/b cmd \/c/)
        setTimeout(() => {
            emit(`\r\n${beginMatch[1]}\r\n${endMatch[1]}0__\r\n`)
        }, 5)
    })
    const cmdBg = await runner.execCommand(cmdChannel, { command: 'timeout 5', mode: 'cmd', background: true })
    assert.equal(cmdBg.background, true)
    assert.equal(cmdBg.exitCode, 0)

    const rawSent: string[] = []
    const rawChannel = createFakeChannel('tab-bg-raw', (data) => rawSent.push(data))
    const rawBg = await runner.execCommand(rawChannel, { command: 'sleep 5 &', mode: 'raw', background: true })
    assert.equal(rawBg.background, true)
    assert.equal(rawBg.stillRunning, true)
    assert.equal(rawBg.pid, null)
    assert.equal(rawSent[0], 'sleep 5 &\r')
})
