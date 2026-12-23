import assert from 'node:assert/strict'
import test from 'node:test'
import { resolvePersistedUserSpaces, SpaceManager } from '../src/core/spaceManager'
import { DEFAULT_TABBY_SPACE_CONFIG, DEFAULT_USER_SPACE_ID, SpaceError } from '../src/types'

test('SpaceManager manages multiple user spaces and migrates tabs on delete', () => {
    const mgr = new SpaceManager()
    assert.equal(mgr.listSpaces().length, 1)
    assert.equal(mgr.getActiveSpaceId(), DEFAULT_USER_SPACE_ID)

    const dev = mgr.createUserSpace('Dev', { color: '#34d399' })
    const prod = mgr.createUserSpace('Prod', { color: '#fb7185' })
    assert.equal(mgr.listSpaces().length, 3)

    mgr.selectSpace(dev.id)
    const tab1 = mgr.registerTab('tab-1', { origin: 'user' })
    assert.equal(tab1.spaceId, dev.id)
    assert.equal(tab1.label, 't1')

    mgr.updateUserSpace(dev.id, { name: 'Development' })
    assert.equal(mgr.getSpace(dev.id)?.name, 'Development')

    // Deleting active user space migrates tabs to Main and switches active space safely.
    const { movedTabIds } = mgr.deleteUserSpace(dev.id)
    assert.deepEqual(movedTabIds, ['tab-1'])
    assert.equal(mgr.getTab('tab-1')?.spaceId, DEFAULT_USER_SPACE_ID)
    assert.equal(mgr.getActiveSpaceId(), DEFAULT_USER_SPACE_ID)

    // Default Main space cannot be deleted.
    assert.throws(
        () => mgr.deleteUserSpace(DEFAULT_USER_SPACE_ID),
        (err: unknown) => err instanceof SpaceError && err.code === 'SPACE_PROTECTED',
    )

    // Exported user spaces exclude agent spaces and round-trip cleanly.
    mgr.createAgentSpace('Inspect Nginx')
    const exported = mgr.exportUserSpaces()
    assert.deepEqual(exported.map(s => s.id), [DEFAULT_USER_SPACE_ID, prod.id])
})

test('SpaceManager enforces ego-browser ownership, handoff, user takeover, and user-tab protection', () => {
    const mgr = new SpaceManager()
    const userTab = mgr.registerTab('tab-user-ssh', { spaceId: DEFAULT_USER_SPACE_ID, origin: 'user' })
    const agentSpace = mgr.createAgentSpace('Deploy Check')
    const agentTab = mgr.registerTab('tab-agent-1', { spaceId: agentSpace.id, origin: 'agent' })

    // User space cannot be controlled by agent.
    assert.throws(
        () => mgr.assertAgentControl(DEFAULT_USER_SPACE_ID),
        (err: unknown) => err instanceof SpaceError && err.code === 'SPACE_NOT_AGENT',
    )

    // Agent controls its own space initially.
    assert.equal(mgr.assertAgentControl(agentSpace.id).id, agentSpace.id)

    // Handoff delegates to user and blocks agent commands until takeOver.
    mgr.handOffToUser(agentSpace.id, 'Enter SSH 2FA code')
    assert.throws(
        () => mgr.assertAgentControl(agentSpace.id),
        (err: unknown) => err instanceof SpaceError && err.code === 'SPACE_DELEGATED_TO_USER',
    )

    mgr.claimOrTakeOverByAgent(agentSpace.id)
    assert.equal(mgr.assertAgentControl(agentSpace.id).ownership, 'agent')

    // Direct user takeover immediately blocks agent control.
    mgr.takeControlByUser(agentSpace.id)
    assert.throws(
        () => mgr.assertAgentControl(agentSpace.id),
        (err: unknown) => err instanceof SpaceError && err.code === 'SPACE_USER_TAKEN_OVER',
    )

    mgr.returnControlToAgent(agentSpace.id)
    assert.equal(mgr.assertAgentControl(agentSpace.id).ownership, 'agent')

    // Adopt user tab: agent cannot close user-origin tab, only release it.
    mgr.adoptTabIntoAgentSpace(userTab.tabId, agentSpace.id, 'u-ssh')
    assert.equal(mgr.getTab(userTab.tabId)?.spaceId, agentSpace.id)
    assert.throws(
        () => mgr.assertCanCloseTabByAgent(agentSpace.id, 'u-ssh'),
        (err: unknown) => err instanceof SpaceError && err.code === 'TAB_PROTECTED_USER_ORIGIN',
    )

    // planFinishAgentSpace closes agent-origin tab, protects user-origin tab, and keeps space open under user ownership.
    const finishWithUserTab = mgr.planFinishAgentSpace(agentSpace.id, [])
    assert.deepEqual(finishWithUserTab.closedTabIds, [agentTab.tabId])
    assert.deepEqual(finishWithUserTab.protectedUserTabIds, [userTab.tabId])
    assert.equal(finishWithUserTab.spaceClosed, false)
    assert.equal(mgr.getSpace(agentSpace.id)?.ownership, 'user')

    // Releasing user tab returns it to original Main space, after which finish closes the space completely.
    mgr.releaseTabFromAgentSpace(agentSpace.id, 'u-ssh')
    assert.equal(mgr.getTab(userTab.tabId)?.spaceId, DEFAULT_USER_SPACE_ID)
    mgr.unregisterTab(agentTab.tabId)

    const finishEmpty = mgr.planFinishAgentSpace(agentSpace.id, [])
    assert.equal(finishEmpty.spaceClosed, true)
    assert.equal(mgr.getSpace(agentSpace.id), undefined)
})

test('SpaceManager auto-creates sequential spaces with distinct colors and supports later rename', () => {
    const mgr = new SpaceManager()
    const s2 = mgr.createAutoUserSpace()
    const s3 = mgr.createAutoUserSpace()
    assert.equal(s2.name, 'Space 2')
    assert.equal(s3.name, 'Space 3')
    assert.notEqual(s2.color, mgr.getSpace(DEFAULT_USER_SPACE_ID)?.color)
    assert.notEqual(s3.color, s2.color)

    mgr.updateUserSpace(s2.id, { name: 'Prod', color: '#fb7185' })
    assert.equal(mgr.getSpace(s2.id)?.name, 'Prod')
    assert.equal(mgr.getSpace(s2.id)?.color, '#fb7185')

    // Reuses the freed Space 2 slot after rename while skipping existing Space 3.
    const next = mgr.createAutoUserSpace()
    assert.equal(next.name, 'Space 2')
})

test('resolvePersistedUserSpaces resets created spaces on exit by default and keeps them when enabled', () => {
    assert.equal(DEFAULT_TABBY_SPACE_CONFIG.persistSpacesOnExit, false)

    const mgr = new SpaceManager()
    mgr.updateUserSpace(DEFAULT_USER_SPACE_ID, { name: 'Home', color: '#34d399' })
    mgr.createAutoUserSpace()
    mgr.createUserSpace('Prod', { color: '#fb7185' })
    const exported = mgr.exportUserSpaces()
    assert.equal(exported.length, 3)

    // When persistSpacesOnExit is false, only the default space survives restart.
    const ephemeral = resolvePersistedUserSpaces(exported, false)
    assert.equal(ephemeral.length, 1)
    assert.equal(ephemeral[0].id, DEFAULT_USER_SPACE_ID)
    assert.equal(ephemeral[0].name, 'Home')

    // When persistSpacesOnExit is true, all created user spaces are preserved.
    const persisted = resolvePersistedUserSpaces(exported, true)
    assert.equal(persisted.length, 3)
    assert.deepEqual(persisted.map(s => s.name), ['Home', 'Space 2', 'Prod'])
})

test('SpaceManager blocks handOffToUser takeover bypass and maintains monotonic controlEpoch', () => {
    const mgr = new SpaceManager()
    const space = mgr.createAgentSpace('Security Epoch')
    assert.equal(space.controlEpoch, 1)

    // Delegating while agent owns the space succeeds and increments controlEpoch.
    mgr.handOffToUser(space.id, '2FA required')
    assert.equal(mgr.getSpace(space.id)?.controlEpoch, 2)

    // Calling handOffToUser again while delegated is blocked.
    assert.throws(
        () => mgr.handOffToUser(space.id, 'Overwrite'),
        (err: unknown) => err instanceof SpaceError && err.code === 'SPACE_DELEGATED_TO_USER',
    )

    // Reclaiming control increments controlEpoch.
    mgr.claimOrTakeOverByAgent(space.id)
    assert.equal(mgr.getSpace(space.id)?.controlEpoch, 3)

    // User takeover increments controlEpoch and blocks agent handOffToUser (prevents 2-step approval bypass).
    mgr.takeControlByUser(space.id)
    assert.equal(mgr.getSpace(space.id)?.controlEpoch, 4)
    assert.throws(
        () => mgr.handOffToUser(space.id, 'Bypass mandatory takeover approval'),
        (err: unknown) => err instanceof SpaceError && err.code === 'SPACE_USER_TAKEN_OVER',
    )
    assert.equal(mgr.getSpace(space.id)?.ownership, 'user')

    // Returning control increments controlEpoch.
    mgr.returnControlToAgent(space.id)
    assert.equal(mgr.getSpace(space.id)?.controlEpoch, 5)

    // Tightening approval policy to 'approve' increments controlEpoch; relaxing to 'auto' preserves it.
    mgr.setSpaceApprovalOverride(space.id, 'approve')
    assert.equal(mgr.getSpace(space.id)?.controlEpoch, 6)
    mgr.setSpaceApprovalOverride(space.id, 'approve')
    assert.equal(mgr.getSpace(space.id)?.controlEpoch, 6)
    mgr.setSpaceApprovalOverride(space.id, 'auto')
    assert.equal(mgr.getSpace(space.id)?.controlEpoch, 6)

    // planFinishAgentSpace keeping tabs transitions ownership to 'user' and increments controlEpoch.
    mgr.registerTab('tab-kept', { spaceId: space.id, origin: 'agent', label: 't1' })
    const finishRes = mgr.planFinishAgentSpace(space.id, ['t1'])
    assert.equal(finishRes.spaceClosed, false)
    assert.equal(mgr.getSpace(space.id)?.ownership, 'user')
    assert.equal(mgr.getSpace(space.id)?.controlEpoch, 7)
})

test('SpaceManager prevents label shadowing tabId and bumps controlEpoch on global or null approval tightening', () => {
    const mgr = new SpaceManager()
    const space = mgr.createAgentSpace('Shadow Guard')
    const tabX = mgr.registerTab('tab-X', { spaceId: space.id, origin: 'agent', label: 't1' })
    const tabY = mgr.registerTab('tab-Y', { spaceId: space.id, origin: 'agent', label: 't2' })

    // Renaming tab-X's label to another tab's immutable tabId must fail.
    assert.throws(
        () => mgr.renameTabLabel(space.id, tabX.tabId, tabY.tabId),
        (err: unknown) => err instanceof SpaceError && err.code === 'INVALID_PARAMS',
    )
    assert.equal(mgr.resolveTabInSpace(space.id, tabY.tabId).tabId, tabY.tabId)

    // Registering or adopting with a label matching another tab's tabId must fail.
    assert.throws(
        () => mgr.registerTab('tab-Z', { spaceId: space.id, origin: 'agent', label: tabY.tabId }),
        (err: unknown) => err instanceof SpaceError && err.code === 'INVALID_PARAMS',
    )
    const userTab = mgr.registerTab('tab-U', { spaceId: DEFAULT_USER_SPACE_ID, origin: 'user', label: 'u1' })
    assert.throws(
        () => mgr.adoptTabIntoAgentSpace(userTab.tabId, space.id, tabY.tabId),
        (err: unknown) => err instanceof SpaceError && err.code === 'INVALID_PARAMS',
    )

    // Clearing an 'auto' override back to null bumps controlEpoch (conservative tightening guard).
    const epochBeforeOverride = space.controlEpoch
    mgr.setSpaceApprovalOverride(space.id, 'auto', 'auto')
    assert.equal(mgr.getSpace(space.id)?.controlEpoch, epochBeforeOverride)
    mgr.setSpaceApprovalOverride(space.id, null, 'approve')
    assert.equal(mgr.getSpace(space.id)?.controlEpoch, epochBeforeOverride + 1)

    // Global tightening 'auto' -> 'approve' bumps controlEpoch only on spaces without an explicit override.
    const inherited = mgr.createAgentSpace('Inherited')
    const pinnedAuto = mgr.createAgentSpace('Pinned Auto', { approvalOverride: 'auto' })
    const inheritedBefore = inherited.controlEpoch
    const pinnedBefore = pinnedAuto.controlEpoch
    mgr.notifyGlobalApprovalModeChanged('auto', 'approve')
    assert.equal(mgr.getSpace(inherited.id)?.controlEpoch, inheritedBefore + 1)
    assert.equal(mgr.getSpace(pinnedAuto.id)?.controlEpoch, pinnedBefore)
})
