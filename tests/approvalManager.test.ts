import assert from 'node:assert/strict'
import test from 'node:test'
import { ApprovalManager } from '../src/core/approvalManager'
import { SpaceError } from '../src/types'

test('ApprovalManager auto mode resolves immediately without queueing', async () => {
    const mgr = new ApprovalManager()
    const decision = await mgr.requestApproval({
        effectiveMode: 'auto',
        timeoutSec: 30,
        spaceId: 'agent-1',
        spaceName: 'Test',
        tabLabel: 't1',
        tool: 'exec_command',
        summary: 'Run ls',
        detail: 'ls -la',
    })
    assert.equal(decision, 'allow')
    assert.equal(mgr.getPending().length, 0)
})

test('ApprovalManager approve mode supports allow, allow_space, deny, and space cancellation', async () => {
    const mgr = new ApprovalManager()

    // Allow
    const p1 = mgr.requestApproval({
        effectiveMode: 'approve',
        timeoutSec: 30,
        spaceId: 'agent-1',
        spaceName: 'Ops',
        tabLabel: 't1',
        tool: 'exec_command',
        summary: 'Check disk',
        detail: 'df -h',
    })
    assert.equal(mgr.getPending().length, 1)
    const id1 = mgr.getPending()[0].id
    assert.equal(mgr.decide(id1, 'allow'), true)
    assert.equal(await p1, 'allow')
    assert.equal(mgr.getPending().length, 0)

    // Deny
    const p2 = mgr.requestApproval({
        effectiveMode: 'approve',
        timeoutSec: 30,
        spaceId: 'agent-1',
        spaceName: 'Ops',
        tabLabel: 't1',
        tool: 'sftp_write',
        summary: 'Write config',
        detail: '/etc/nginx/nginx.conf',
    })
    const id2 = mgr.getPending()[0].id
    mgr.decide(id2, 'deny')
    await assert.rejects(
        () => p2,
        (err: unknown) => err instanceof SpaceError && err.code === 'APPROVAL_DENIED',
    )

    // Space cancellation only cancels matching space
    const pSpaceA = mgr.requestApproval({
        effectiveMode: 'approve',
        timeoutSec: 30,
        spaceId: 'agent-1',
        spaceName: 'Ops A',
        tabLabel: 't1',
        tool: 'exec_command',
        summary: 'A',
        detail: 'uptime',
    })
    const pSpaceB = mgr.requestApproval({
        effectiveMode: 'approve',
        timeoutSec: 30,
        spaceId: 'agent-2',
        spaceName: 'Ops B',
        tabLabel: 't1',
        tool: 'exec_command',
        summary: 'B',
        detail: 'whoami',
    })
    mgr.denyAllForSpace('agent-1', 'User took control')
    await assert.rejects(
        () => pSpaceA,
        (err: unknown) => err instanceof SpaceError && err.code === 'APPROVAL_DENIED',
    )
    assert.equal(mgr.getPending().length, 1)
    assert.equal(mgr.getPending()[0].spaceId, 'agent-2')
    mgr.decide(mgr.getPending()[0].id, 'allow_space')
    assert.equal(await pSpaceB, 'allow_space')
})

test('ApprovalManager preserves mandatory flag and defaults it to false', async () => {
    const mgr = new ApprovalManager()
    const pDefault = mgr.requestApproval({
        effectiveMode: 'approve',
        timeoutSec: 30,
        spaceId: 'agent-1',
        spaceName: 'Ops',
        tabLabel: 't1',
        tool: 'exec_command',
        summary: 'Default approval',
        detail: 'ls',
    })
    const pMandatory = mgr.requestApproval({
        effectiveMode: 'approve',
        timeoutSec: 30,
        spaceId: 'agent-1',
        spaceName: 'Ops',
        tabLabel: null,
        tool: 'quick_connect',
        summary: 'Unregistered host',
        detail: '198.51.100.9',
        mandatory: true,
    })

    const pending = mgr.getPending()
    assert.equal(pending.length, 2)
    assert.equal(pending[0].mandatory, false)
    assert.equal(pending[1].mandatory, true)

    mgr.decide(pending[0].id, 'allow')
    mgr.decide(pending[1].id, 'allow')
    await Promise.all([pDefault, pMandatory])
})

test('ApprovalManager removes pending card and rejects when AbortSignal fires', async () => {
    const mgr = new ApprovalManager()
    const ac = new AbortController()
    const pendingPromise = mgr.requestApproval({
        effectiveMode: 'approve',
        timeoutSec: 50,
        spaceId: 'agent-1',
        spaceName: 'Ops',
        tabLabel: 't1',
        tool: 'quick_connect',
        summary: 'Disconnect test',
        detail: '198.51.100.10',
        signal: ac.signal,
    })
    assert.equal(mgr.getPending().length, 1)
    ac.abort()
    await assert.rejects(
        () => pendingPromise,
        (err: unknown) => err instanceof SpaceError && err.code === 'APPROVAL_DENIED',
    )
    assert.equal(mgr.getPending().length, 0)
})

test('ApprovalManager downgrades allow_space to single-action allow for mandatory approvals', async () => {
    const mgr = new ApprovalManager()
    const pMandatory = mgr.requestApproval({
        effectiveMode: 'approve',
        timeoutSec: 30,
        spaceId: 'agent-1',
        spaceName: 'Ops',
        tabLabel: 't1',
        tool: 'sftp_write',
        summary: 'Write SSH config',
        detail: '/home/ops/.ssh/config',
        mandatory: true,
    })
    const mandatoryId = mgr.getPending()[0].id
    assert.equal(mgr.decide(mandatoryId, 'allow_space'), true)
    assert.equal(await pMandatory, 'allow')
})
