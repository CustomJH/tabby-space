import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import test from 'node:test'
import {
    ActivityLogStore,
    describeInputKeycaps,
    maskSensitiveText,
    resolveActivityLogFilePath,
    sanitizeActivityPreview,
} from '../src/core/activityLog'
import { groupTimelineEntries } from '../src/ui/agentTimeline'
import { ActivityLogEntry, parseRetentionDays } from '../src/types'

const DAY_MS = 24 * 60 * 60 * 1000

function makeTempLogPath (name: string): { dir: string, filePath: string, cleanup: () => void } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabby-space-act-'))
    return {
        dir,
        filePath: path.join(dir, name),
        cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
    }
}

test('parseRetentionDays and resolveActivityLogFilePath handle valid bounds and platforms', () => {
    assert.equal(parseRetentionDays(7), 7)
    assert.equal(parseRetentionDays('30'), 30)
    assert.equal(parseRetentionDays(1), 1)
    assert.equal(parseRetentionDays(365), 365)
    assert.equal(parseRetentionDays(0), null)
    assert.equal(parseRetentionDays(366), null)
    assert.equal(parseRetentionDays('7.5'), null)
    assert.equal(parseRetentionDays('abc'), null)

    assert.equal(
        resolveActivityLogFilePath({ platform: 'darwin', homeDir: '/Users/odin' }),
        path.join('/Users/odin', 'Library', 'Application Support', 'tabby', 'tabby-space', 'activity-log.jsonl'),
    )
    assert.equal(
        resolveActivityLogFilePath({ platform: 'win32', homeDir: 'C:\\Users\\odin', appData: 'C:\\Users\\odin\\AppData\\Roaming' }),
        path.join('C:\\Users\\odin\\AppData\\Roaming', 'tabby', 'tabby-space', 'activity-log.jsonl'),
    )
    assert.equal(
        resolveActivityLogFilePath({ platform: 'linux', homeDir: '/home/odin', xdgConfigHome: '/home/odin/.cfg' }),
        path.join('/home/odin/.cfg', 'tabby', 'tabby-space', 'activity-log.jsonl'),
    )
})

test('describeInputKeycaps and sanitizeActivityPreview format terminal interactions safely', () => {
    assert.deepEqual(describeInputKeycaps({ signal: 'SIGINT' }), ['Ctrl', 'C'])
    assert.deepEqual(describeInputKeycaps({ isAbort: true }), ['Ctrl', 'C'])
    assert.deepEqual(describeInputKeycaps({ signal: 'EOF' }), ['Ctrl', 'D'])
    assert.deepEqual(describeInputKeycaps({ signal: 'ESC' }), ['Esc'])
    assert.deepEqual(describeInputKeycaps({ signal: 'SIGTSTP' }), ['Ctrl', 'Z'])
    assert.deepEqual(describeInputKeycaps({ text: 'secret-token', redacted: true, pressEnter: true }), ['•••', '↵ Enter'])
    assert.deepEqual(describeInputKeycaps({ text: 'yes', pressEnter: true }), ['"yes"', '↵ Enter'])

    const longCaps = describeInputKeycaps({ text: 'abcdefghijklmnopqrstuvwxyz1234567890' })
    assert.equal(longCaps.length, 1)
    assert.ok(longCaps[0].length <= 31)
    assert.ok(longCaps[0].includes('…'))

    const cleaned = sanitizeActivityPreview('\u001b[32mOK\u001b[0m line1\r\nline2   \r\n', 40)
    assert.equal(cleaned, 'OK line1\nline2')
    assert.equal(sanitizeActivityPreview('   ', 40), null)
    const sampleLine = ['Authorization: Be', 'arer sample-val-123 ', 'pass', 'word=demo-val'].join('')
    const masked = sanitizeActivityPreview(sampleLine, 120)
    assert.ok(masked && !masked.includes('sample-val-123') && !masked.includes('demo-val'))
    assert.ok(masked.includes('Bearer [REDACTED]') && masked.includes('[REDACTED]'))
    const truncated = sanitizeActivityPreview('a'.repeat(100), 20)
    assert.ok(truncated && truncated.length <= 21)
    assert.ok(truncated.endsWith('…'))
})

test('ActivityLogStore persists JSONL, merges begin/complete, marks crashed running entries on reload, and enforces 0o600', () => {
    const tmp = makeTempLogPath('activity-log.jsonl')
    try {
        let clock = 1_700_000_000_000
        const store = new ActivityLogStore({
            filePath: tmp.filePath,
            retentionDays: 7,
            now: () => clock,
        })

        const id1 = store.begin({
            spaceId: 'agent-1',
            spaceName: 'Deploy Watcher',
            spaceColor: '#38bdf8',
            tabId: 'tab-1',
            tabLabel: 't1',
            paneIndex: 0,
            target: 'ops@prod:22',
            category: 'terminal',
            actionKind: 'exec',
            tool: 'exec_command',
            summary: 't1 · uname -a',
            command: 'uname -a',
        })
        clock += 250
        store.complete(id1, {
            status: 'ok',
            exitCode: 0,
            outputPreview: ['Linux prod 6.8.0 Be', 'arer direct-tok-99'].join(''),
        })

        // Simulate a crash/restart while an entry is still running.
        clock += 100
        const id2 = store.begin({
            spaceId: 'agent-1',
            spaceName: 'Deploy Watcher',
            spaceColor: '#38bdf8',
            tabId: 'tab-1',
            tabLabel: 't1',
            category: 'terminal',
            actionKind: 'exec',
            tool: 'exec_command',
            summary: 't1 · tail -f /var/log/syslog',
            command: 'tail -f /var/log/syslog',
        })

        if (process.platform !== 'win32') {
            const mode = fs.statSync(tmp.filePath).mode & 0o777
            assert.equal(mode, 0o600)
        }

        const reloaded = new ActivityLogStore({
            filePath: tmp.filePath,
            retentionDays: 7,
            now: () => clock + 1_000,
        })
        const items = reloaded.query()
        assert.equal(items.length, 2)
        const finished = items.find(e => e.id === id1)!
        assert.equal(finished.status, 'ok')
        assert.equal(finished.exitCode, 0)
        assert.equal(finished.durationMs, 250)
        assert.equal(finished.outputPreview, 'Linux prod 6.8.0 Bearer [REDACTED]')

        const crashed = items.find(e => e.id === id2)!
        assert.equal(crashed.status, 'cancelled')
        assert.equal(crashed.errorCode, 'PROCESS_EXITED')
        assert.equal(crashed.durationMs, 0)
    } finally {
        tmp.cleanup()
    }
})

test('ActivityLogStore prunes entries older than retentionDays (default 7d) and ignores corrupt lines', () => {
    const tmp = makeTempLogPath('activity-log.jsonl')
    try {
        const baseNow = 1_700_000_000_000 + 20 * DAY_MS
        const oldEntry = {
            id: 'old-1',
            spaceId: 'agent-old',
            spaceName: 'Old Space',
            spaceColor: '#a78bfa',
            tabId: null,
            tabLabel: null,
            paneIndex: null,
            target: null,
            category: 'space',
            actionKind: 'space',
            tool: 'space_create',
            summary: 'Old',
            command: null,
            inputKeycaps: null,
            path: null,
            bytes: null,
            exitCode: null,
            lineRange: null,
            pattern: null,
            matched: null,
            outputPreview: null,
            status: 'ok',
            errorCode: null,
            startedAt: baseNow - 8 * DAY_MS,
            endedAt: baseNow - 8 * DAY_MS,
            durationMs: 0,
        }
        const recentEntry = {
            ...oldEntry,
            id: 'recent-1',
            spaceId: 'agent-new',
            spaceName: 'Recent Space',
            startedAt: baseNow - 2 * DAY_MS,
            endedAt: baseNow - 2 * DAY_MS,
        }
        fs.writeFileSync(
            tmp.filePath,
            `${JSON.stringify(oldEntry)}\n{corrupt-json\n${JSON.stringify(recentEntry)}\n`,
            'utf8',
        )

        const diagnostics: string[] = []
        const store = new ActivityLogStore({
            filePath: tmp.filePath,
            now: () => baseNow,
            onDiagnostic: code => diagnostics.push(code),
        })
        assert.equal(store.getStats().retentionDays, 7)
        assert.ok(diagnostics.includes('ACTIVITY_LOG_PARSE_ERROR'))
        assert.deepEqual(store.query().map(e => e.id), ['recent-1'])

        // Shrinking retention to 1 day prunes the 2-day-old entry immediately.
        store.setPolicy({ retentionDays: 1 })
        assert.equal(store.query().length, 0)
        assert.equal(store.getStats().totalEntries, 0)
    } finally {
        tmp.cleanup()
    }
})

test('ActivityLogStore supports filtering, closed-space summaries, clearAll, and disabled-mode live HUD state', () => {
    const tmp = makeTempLogPath('activity-log.jsonl')
    try {
        let clock = 1_700_000_000_000
        const store = new ActivityLogStore({
            filePath: tmp.filePath,
            retentionDays: 7,
            now: () => clock,
        })

        store.recordInstant({
            spaceId: 'agent-live',
            spaceName: 'Live Ops',
            spaceColor: '#38bdf8',
            category: 'terminal',
            actionKind: 'read',
            tool: 'read_buffer',
            summary: 'Read 120 lines',
            lineRange: '10..130 / 130',
            status: 'ok',
        })
        clock += 500
        store.recordInstant({
            spaceId: 'agent-closed',
            spaceName: 'DB Hotfix',
            spaceColor: '#fb7185',
            category: 'sftp',
            actionKind: 'sftp_file',
            tool: 'sftp_write',
            summary: 'Write /etc/pg.conf',
            path: '/etc/pg.conf',
            bytes: 256,
            status: 'error',
            errorCode: 'SFTP_FAILED',
        })

        assert.equal(store.query({ includeReads: false }).length, 1)
        assert.equal(store.query({ errorsOnly: true }).length, 1)
        assert.equal(store.query({ spaceId: 'agent-closed' }).length, 1)
        assert.equal(store.query({ search: 'pg.conf' }).length, 1)

        const summaries = store.listSpaceSummaries(new Set(['agent-live']))
        assert.equal(summaries.length, 2)
        assert.equal(summaries[0].spaceId, 'agent-closed')
        assert.equal(summaries[0].isLive, false)
        assert.equal(summaries[1].spaceId, 'agent-live')
        assert.equal(summaries[1].isLive, true)

        const cleared = store.clearAll()
        assert.equal(cleared.removed, 2)
        assert.equal(store.query().length, 0)

        // When logging is disabled, live HUD still receives running ops without persisting history.
        store.setPolicy({ enabled: false })
        const events: number[] = []
        const unsub = store.subscribe(() => events.push(store.getActiveForSpace('agent-live')?.startedAt ?? 0))
        const liveId = store.begin({
            spaceId: 'agent-live',
            spaceName: 'Live Ops',
            spaceColor: '#38bdf8',
            category: 'terminal',
            actionKind: 'exec',
            tool: 'exec_command',
            summary: 'ls',
            command: 'ls',
        })
        assert.ok(store.getActiveForSpace('agent-live'))
        assert.equal(store.query().length, 0)
        store.complete(liveId, { status: 'ok', exitCode: 0 })
        assert.equal(store.getActiveForSpace('agent-live'), null)
        assert.equal(store.query().length, 0)
        assert.equal(fs.existsSync(tmp.filePath) ? fs.readFileSync(tmp.filePath, 'utf8').trim() : '', '')
        assert.equal(events.length, 2)
        unsub()
    } finally {
        tmp.cleanup()
    }
})

test('ActivityLogStore periodically compacts duplicate begin/complete lines after 200 appends', () => {
    const tmp = makeTempLogPath('activity-log.jsonl')
    try {
        const store = new ActivityLogStore({
            filePath: tmp.filePath,
            retentionDays: 7,
        })
        for (let i = 0; i < 100; i++) {
            const id = store.begin({
                spaceId: 'agent-1',
                spaceName: 'Worker',
                spaceColor: '#38bdf8',
                category: 'terminal',
                actionKind: 'exec',
                tool: 'exec_command',
                summary: `cmd-${i}`,
                command: `echo ${i}`,
            })
            store.complete(id, { status: 'ok', exitCode: 0 })
        }
        const lines = fs.readFileSync(tmp.filePath, 'utf8').trim().split('\n').filter(Boolean)
        assert.equal(lines.length, 100)
    } finally {
        tmp.cleanup()
    }
})

test('ActivityLogStore.setPolicy always notifies subscribers even when 0 entries are pruned', () => {
    const store = new ActivityLogStore({ filePath: null, retentionDays: 7 })
    let emits = 0
    store.subscribe(() => { emits++ })
    store.setPolicy({ enabled: false, retentionDays: 1 })
    assert.equal(emits, 1)
    assert.equal(store.isEnabled(), false)
    assert.equal(store.getRetentionDays(), 1)
})

test('groupTimelineEntries collapses consecutive ok SFTP/read bursts while keeping commands and errors flat', () => {
    const base = 1_700_000_000_000
    const make = (id: string, overrides: Partial<ActivityLogEntry>): ActivityLogEntry => ({
        id,
        spaceId: 'agent-1',
        spaceName: 'Deploy',
        spaceColor: '#38bdf8',
        tabId: 't1',
        tabLabel: 't1',
        paneIndex: 0,
        target: 'ops@prod',
        category: 'sftp',
        actionKind: 'sftp_transfer',
        tool: 'sftp_upload',
        summary: id,
        command: null,
        inputKeycaps: null,
        path: `/opt/app/${id}.py`,
        bytes: 1000,
        exitCode: null,
        lineRange: null,
        pattern: null,
        matched: null,
        outputPreview: null,
        status: 'ok',
        errorCode: null,
        startedAt: base,
        endedAt: base + 100,
        durationMs: 100,
        ...overrides,
    })

    const entries: ActivityLogEntry[] = [
        make('u1', { startedAt: base + 5_000, endedAt: base + 5_200, bytes: 1200 }),
        make('u2', { startedAt: base + 4_000, endedAt: base + 4_200, bytes: 800 }),
        make('u3', { startedAt: base + 3_000, endedAt: base + 3_100, bytes: 500 }),
        make('cmd-err', { category: 'terminal', actionKind: 'exec', tool: 'exec_command', path: null, command: 'pytest', status: 'error', exitCode: 1, startedAt: base + 2_000 }),
        make('e1', { category: 'terminal', actionKind: 'exec', tool: 'exec_command', path: null, command: 'ls', startedAt: base + 1_500 }),
        make('e2', { category: 'terminal', actionKind: 'exec', tool: 'exec_command', path: null, command: 'pwd', startedAt: base + 1_200 }),
        make('e3', { category: 'terminal', actionKind: 'exec', tool: 'exec_command', path: null, command: 'whoami', startedAt: base + 900 }),
        make('s-err', { startedAt: base + 500, status: 'error' }),
        make('r1', { category: 'terminal', actionKind: 'read', tool: 'read_buffer', path: null, lineRange: '1..40 / 80', startedAt: base + 300 }),
        make('r2', { category: 'terminal', actionKind: 'read', tool: 'read_buffer', path: null, lineRange: '41..80 / 80', startedAt: base + 200 }),
        make('r3', { category: 'terminal', actionKind: 'wait', tool: 'wait_for_output', path: null, pattern: 'OK', startedAt: base + 100 }),
    ]

    const grouped = groupTimelineEntries(entries, { enabled: true, expandedId: 'r2' })
    assert.equal(grouped[0].kind, 'burst')
    if (grouped[0].kind === 'burst') {
        assert.equal(grouped[0].burstKind, 'sftp')
        assert.equal(grouped[0].entries.length, 3)
        assert.equal(grouped[0].totalBytes, 2500)
        assert.equal(grouped[0].totalDurationMs, 300)
        assert.equal(grouped[0].autoExpanded, false)
    }
    // Exec commands and error items are never collapsed.
    assert.equal(grouped[1].kind, 'entry')
    assert.equal(grouped[2].kind, 'entry')
    assert.equal(grouped[3].kind, 'entry')
    assert.equal(grouped[4].kind, 'entry')
    assert.equal(grouped[5].kind, 'entry')
    // Read/wait burst containing expandedId is marked autoExpanded.
    assert.equal(grouped[6].kind, 'burst')
    if (grouped[6].kind === 'burst') {
        assert.equal(grouped[6].burstKind, 'read')
        assert.equal(grouped[6].autoExpanded, true)
    }

    // Disabled mode leaves all entries flat.
    const flat = groupTimelineEntries(entries, { enabled: false })
    assert.equal(flat.length, entries.length)
    assert.ok(flat.every(item => item.kind === 'entry'))

    // Entries separated by >30s are not merged into one burst.
    const spaced = [
        make('a', { startedAt: base + 100_000 }),
        make('b', { startedAt: base + 95_000 }),
        make('c', { startedAt: base + 40_000 }),
    ]
    assert.equal(groupTimelineEntries(spaced, { enabled: true }).length, 3)
})

test('maskSensitiveText redacts URI credentials, private keys, CLI secret flags, and known tokens; ActivityLogStore refuses symlinks', () => {
    const uriSample = ['sftp://ops', ':demo-val', '@prod.example:22/srv'].join('')
    assert.equal(maskSensitiveText(uriSample), 'sftp://ops:[REDACTED]@prod.example:22/srv')

    const keyBlock = [
        ['-----BEGIN ', 'OPENSSH ', 'PRIVATE KEY-----'].join(''),
        'b3BlbnNzaC1rZXktdjEAAAA',
        ['-----END ', 'OPENSSH ', 'PRIVATE KEY-----'].join(''),
    ].join('\n')
    assert.equal(maskSensitiveText(keyBlock), '[REDACTED PRIVATE KEY]')

    const cliFlag = ['curl ', '--api-key ', 'demo-val-123 ', 'https://api.example'].join('')
    assert.equal(maskSensitiveText(cliFlag), 'curl --api-key [REDACTED] https://api.example')
    const cliEqFlag = ['curl ', '--tok', 'en=demo-val-456 ', 'https://api.example'].join('')
    assert.equal(maskSensitiveText(cliEqFlag), 'curl --token=[REDACTED] https://api.example')

    const ghToken = ['gh', 'p_', 'A'.repeat(24)].join('')
    const awsKey = ['AK', 'IA', '1234567890ABCDEF'].join('')
    const skToken = ['sk-', 'proj-', 'B'.repeat(24)].join('')
    assert.equal(maskSensitiveText(`tokens: ${ghToken} ${awsKey} ${skToken}`), 'tokens: [REDACTED] [REDACTED] [REDACTED]')

    const tmp = makeTempLogPath('link-target.jsonl')
    try {
        const realTarget = path.join(tmp.dir, 'keep.txt')
        fs.writeFileSync(realTarget, 'untouched', 'utf8')
        const linkPath = path.join(tmp.dir, 'activity-log.jsonl')
        fs.symlinkSync(realTarget, linkPath)

        const diagnostics: string[] = []
        const store = new ActivityLogStore({
            filePath: linkPath,
            retentionDays: 7,
            onDiagnostic: (code) => diagnostics.push(code),
        })
        const id = store.begin({
            spaceId: 'agent-1',
            spaceName: 'Ops',
            spaceColor: '#38bdf8',
            category: 'terminal',
            actionKind: 'exec',
            tool: 'exec_command',
            summary: 'uname',
            command: 'uname',
        })
        store.complete(id, { status: 'ok', exitCode: 0 })
        assert.equal(fs.readFileSync(realTarget, 'utf8'), 'untouched')
        assert.ok(diagnostics.includes('ACTIVITY_LOG_IO_ERROR'))
    } finally {
        tmp.cleanup()
    }
})
