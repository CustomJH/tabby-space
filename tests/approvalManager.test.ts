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
