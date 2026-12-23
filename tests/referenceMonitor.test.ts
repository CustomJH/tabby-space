import assert from 'node:assert/strict'
import test from 'node:test'
import { buildMultiPaneFingerprint, buildTargetFingerprint, ReferenceMonitor } from '../src/core/referenceMonitor'
import { SpaceManager } from '../src/core/spaceManager'
import { DEFAULT_USER_SPACE_ID, SpaceError } from '../src/types'

test('ReferenceMonitor blocks concurrent tab_rename label-swap TOCTOU during approval', () => {
    const mgr = new SpaceManager()
    const space = mgr.createAgentSpace('Deploy')
    const staging = mgr.registerTab('tab-staging', { spaceId: space.id, origin: 'agent', label: 't1' })
    const prod = mgr.registerTab('tab-prod', { spaceId: space.id, origin: 'agent', label: 't2' })

    const monitor = new ReferenceMonitor()
    const ticket = monitor.issueTabTicket(mgr, {
        action: 'exec_command',
        spaceId: space.id,
        requestedTabRef: 't1',
        resolveTarget: () => ({
            tabId: staging.tabId,
            paneRef: 'pane-staging-0',
            fingerprint: buildTargetFingerprint({ sshHost: 'staging.local', sshUser: 'ops', sshPort: 22 }),
        }),
    })

    // Second concurrent call swaps labels so 't1' now points to prod.
    mgr.renameTabLabel(space.id, staging.tabId, 't-staging-old')
    mgr.renameTabLabel(space.id, prod.tabId, 't1')

    assert.throws(
        () => monitor.verifyCommit(mgr, ticket, () => ({
            tabId: prod.tabId,
            paneRef: 'pane-prod-0',
            fingerprint: buildTargetFingerprint({ sshHost: 'prod.local', sshUser: 'root', sshPort: 22 }),
        })),
        (err: unknown) => err instanceof SpaceError && err.code === 'STATE_CHANGED',
    )

    // Even if inspected with the original staging tabId, the mutated label ref must still fail closed.
    assert.throws(
        () => monitor.verifyCommit(mgr, ticket, () => ({
            tabId: staging.tabId,
            paneRef: 'pane-staging-0',
            fingerprint: buildTargetFingerprint({ sshHost: 'staging.local', sshUser: 'ops', sshPort: 22 }),
        })),
        (err: unknown) => err instanceof SpaceError && err.code === 'STATE_CHANGED',
    )
})

test('ReferenceMonitor blocks ABA user takeover-return race via monotonic controlEpoch', () => {
    const mgr = new SpaceManager()
    const space = mgr.createAgentSpace('Ops')
    const tab = mgr.registerTab('tab-1', { spaceId: space.id, origin: 'agent', label: 't1' })

    const monitor = new ReferenceMonitor()
    const ticket = monitor.issueTabTicket(mgr, {
        action: 'sftp_delete',
        spaceId: space.id,
        requestedTabRef: 't1',
        resolveTarget: () => ({
            tabId: tab.tabId,
            paneRef: 'pane-0',
            fingerprint: buildTargetFingerprint({ sshHost: '10.0.0.2', sshUser: 'ops', sshPort: 22 }),
        }),
    })

    // User takes control and returns it before the pending call commits (ABA transition).
    mgr.takeControlByUser(space.id)
    mgr.returnControlToAgent(space.id)
    assert.equal(mgr.getSpace(space.id)?.ownership, 'agent')
    assert.equal(mgr.getSpace(space.id)?.controlEpoch, 3)

    assert.throws(
        () => monitor.verifyCommit(mgr, ticket, () => ({
            tabId: tab.tabId,
            paneRef: 'pane-0',
            fingerprint: buildTargetFingerprint({ sshHost: '10.0.0.2', sshUser: 'ops', sshPort: 22 }),
        })),
        (err: unknown) => err instanceof SpaceError && err.code === 'STATE_CHANGED',
    )
})

test('ReferenceMonitor blocks SSH target fingerprint and paneRef drift', () => {
    const mgr = new SpaceManager()
    const space = mgr.createAgentSpace('SSH Guard')
    const tab = mgr.registerTab('tab-ssh', { spaceId: space.id, origin: 'agent', label: 't1' })

    const monitor = new ReferenceMonitor()
    const ticket = monitor.issueTabTicket(mgr, {
        action: 'exec_command',
        spaceId: space.id,
        requestedTabRef: 't1',
        resolveTarget: () => ({
            tabId: tab.tabId,
            paneRef: 'pane-a',
            fingerprint: buildTargetFingerprint({ sshHost: 'staging.example', sshUser: 'ops', sshPort: 22 }),
        }),
    })

    assert.throws(
        () => monitor.verifyCommit(mgr, ticket, () => ({
            tabId: tab.tabId,
            paneRef: 'pane-a',
            fingerprint: buildTargetFingerprint({ sshHost: 'prod.example', sshUser: 'root', sshPort: 22 }),
        })),
        (err: unknown) => err instanceof SpaceError && err.code === 'STATE_CHANGED',
    )

    assert.throws(
        () => monitor.verifyCommit(mgr, ticket, () => ({
            tabId: tab.tabId,
            paneRef: 'pane-b',
            fingerprint: buildTargetFingerprint({ sshHost: 'staging.example', sshUser: 'ops', sshPort: 22 }),
        })),
        (err: unknown) => err instanceof SpaceError && err.code === 'STATE_CHANGED',
    )
})

test('ReferenceMonitor.issueAdoptTicket blocks source-space drift or target fingerprint swap during approval', () => {
    const mgr = new SpaceManager()
    const extraUserSpace = mgr.createUserSpace('Extra')
    const userTab = mgr.registerTab('tab-user', { spaceId: DEFAULT_USER_SPACE_ID, origin: 'user', label: 'u1' })
    const agentSpace = mgr.createAgentSpace('Adopt Check')

    const monitor = new ReferenceMonitor()
    const ticket = monitor.issueAdoptTicket(mgr, {
        spaceId: agentSpace.id,
        tabId: userTab.tabId,
        fingerprint: buildTargetFingerprint({ sshHost: 'dev.local', sshUser: 'alice', sshPort: 22 }),
    })

    // Moving the tab to another space mid-approval invalidates the adopt ticket.
    mgr.moveTabToSpace(userTab.tabId, extraUserSpace.id)
    assert.throws(
        () => monitor.verifyCommit(mgr, ticket, () => ({
            tabId: userTab.tabId,
            paneRef: null,
            fingerprint: buildTargetFingerprint({ sshHost: 'dev.local', sshUser: 'alice', sshPort: 22 }),
        })),
        (err: unknown) => err instanceof SpaceError && err.code === 'STATE_CHANGED',
    )

    const freshTicket = monitor.issueAdoptTicket(mgr, {
        spaceId: agentSpace.id,
        tabId: userTab.tabId,
        fingerprint: buildTargetFingerprint({ sshHost: 'dev.local', sshUser: 'alice', sshPort: 22 }),
    })
    assert.throws(
        () => monitor.verifyCommit(mgr, freshTicket, () => ({
            tabId: userTab.tabId,
            paneRef: null,
            fingerprint: buildTargetFingerprint({ sshHost: 'prod.local', sshUser: 'root', sshPort: 22 }),
        })),
        (err: unknown) => err instanceof SpaceError && err.code === 'STATE_CHANGED',
    )
})

test('ReferenceMonitor.withLocks serializes 16 concurrent mutations, allows distinct keys, prevents deadlocks, and cleans up', async () => {
    const monitor = new ReferenceMonitor()
    let activeSameKey = 0
    let maxConcurrentSameKey = 0

    await Promise.all(
        Array.from({ length: 16 }, async () => {
            await monitor.withLocks(['sftp-mut:tab-1'], async () => {
                activeSameKey++
                maxConcurrentSameKey = Math.max(maxConcurrentSameKey, activeSameKey)
                await new Promise(r => setTimeout(r, 5))
                activeSameKey--
            })
        }),
    )
    assert.equal(maxConcurrentSameKey, 1)
    assert.equal(monitor.getActiveLockCount(), 0)

    // Distinct keys execute concurrently.
    let activeDistinct = 0
    let maxConcurrentDistinct = 0
    await Promise.all([
        monitor.withLocks(['sftp-mut:tab-a'], async () => {
            activeDistinct++
            maxConcurrentDistinct = Math.max(maxConcurrentDistinct, activeDistinct)
            await new Promise(r => setTimeout(r, 30))
            activeDistinct--
        }),
        monitor.withLocks(['sftp-mut:tab-b'], async () => {
            activeDistinct++
            maxConcurrentDistinct = Math.max(maxConcurrentDistinct, activeDistinct)
            await new Promise(r => setTimeout(r, 30))
            activeDistinct--
        }),
    ])
    assert.equal(maxConcurrentDistinct, 2)
    assert.equal(monitor.getActiveLockCount(), 0)

    // Opposite multi-key orderings must never deadlock, and rejected callbacks must release locks.
    const results = await Promise.allSettled([
        monitor.withLocks(['key-b', 'key-a', 'key-a'], async () => {
            await new Promise(r => setTimeout(r, 10))
            return 'first'
        }),
        monitor.withLocks(['key-a', 'key-b'], async () => {
            await new Promise(r => setTimeout(r, 10))
            throw new Error('boom')
        }),
    ])
    assert.equal(results[0].status, 'fulfilled')
    assert.equal(results[1].status, 'rejected')
    assert.equal(monitor.getActiveLockCount(), 0)
})

test('ReferenceMonitor.acquireLocks holds locks across async lifecycle and releases idempotently', async () => {
    const monitor = new ReferenceMonitor()
    const release = await monitor.acquireLocks(['sftp-mut:tab-1', 'sftp-local:/tmp/a', 'sftp-mut:tab-1'])
    assert.equal(monitor.getActiveLockCount(), 2)

    let waiterAcquired = false
    const waiter = monitor.withLocks(['sftp-local:/tmp/a'], async () => {
        waiterAcquired = true
    })
    await new Promise(r => setTimeout(r, 20))
    assert.equal(waiterAcquired, false)

    release()
    release()
    await waiter
    assert.equal(waiterAcquired, true)
    assert.equal(monitor.getActiveLockCount(), 0)
})

test('buildMultiPaneFingerprint changes when panes are added, removed, reordered, or swapped', () => {
    const staging = { paneRef: 'pane-1', profileId: 'p-1', sshHost: 'staging.local', sshUser: 'ops', sshPort: 22 }
    const prod = { paneRef: 'pane-2', profileId: 'p-2', sshHost: 'prod.local', sshUser: 'root', sshPort: 22 }

    const singleFp = buildMultiPaneFingerprint([staging])
    const addedFp = buildMultiPaneFingerprint([staging, prod])
    const reorderedFp = buildMultiPaneFingerprint([prod, staging])
    const swappedFp = buildMultiPaneFingerprint([{ ...staging, sshHost: 'prod.local' }])

    assert.notEqual(singleFp, addedFp)
    assert.notEqual(addedFp, reorderedFp)
    assert.notEqual(singleFp, swappedFp)
})
