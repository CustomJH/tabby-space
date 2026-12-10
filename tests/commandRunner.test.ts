import assert from 'node:assert/strict'
import test from 'node:test'
import { CommandRunner, paginateLines, stripAnsi, TerminalIoChannel } from '../src/core/commandRunner'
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
