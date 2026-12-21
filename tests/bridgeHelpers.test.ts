import assert from 'node:assert/strict'
import test from 'node:test'
import {
    bindPaneOwnership,
    GuardableTerminalLike,
    guardTerminalUserControl,
    guardTopTabUserClose,
    isSpaceAiControlled,
    isTerminalSessionClosed,
    matchSavedProfileForQuickConnect,
    observeSplitTabPanes,
    PaneOwnershipEntry,
    parseQuickConnectQuery,
    QuickConnectProviderLike,
    repairQuickConnectProfile,
    requiresMandatoryUserApproval,
    resolveAgentRequestedApprovalOverride,
    resolveQuickConnectFromProviders,
    resolveSpaceBoundTabSelection,
    shouldAllowKeyInAiLockedView,
    syncTerminalReadOnlyLock,
    TerminalSessionLike,
    TrackableTerminalLike,
    trackTerminalSessionClose,
} from '../src/core/bridgeHelpers'

class MiniSubject<T> {
    private readonly listeners = new Set<(value: T) => void>()

    subscribe (observer: (value: T) => void): { unsubscribe (): void } {
        this.listeners.add(observer)
        return {
            unsubscribe: () => {
                this.listeners.delete(observer)
            },
        }
    }

    next (value: T): void {
        for (const fn of Array.from(this.listeners)) {
            fn(value)
        }
    }

    get subscriberCount (): number {
        return this.listeners.size
    }
}

test('isTerminalSessionClosed and trackTerminalSessionClose distinguish connecting/MFA states from real disconnects', () => {
    const closedTerminals = new WeakSet<object>()
    const sessionChanged = new MiniSubject<TerminalSessionLike | null>()
    const term: TrackableTerminalLike = {
        session: null,
        reconnectOffered: false,
        spinnerActive: true,
        activeKIPrompt: null,
        sessionChanged$: sessionChanged,
    }
    const dispose = trackTerminalSessionClose(term, closedTerminals)

    // Initial SSH handshake (frontendIsReady=true, session=null, spinnerActive=true) must NOT be closed.
    assert.equal(isTerminalSessionClosed(term, closedTerminals.has(term)), false)

    // Keyboard-interactive MFA prompt pauses spinner while session is still null -> still NOT closed.
    term.spinnerActive = false
    term.activeKIPrompt = { prompts: [{ prompt: 'OTP:' }] }
    assert.equal(isTerminalSessionClosed(term, closedTerminals.has(term)), false)

    // Session establishes.
    const s1Closed = new MiniSubject<void>()
    const s1Destroyed = new MiniSubject<void>()
    const s1: TerminalSessionLike = { open: true, closed$: s1Closed, destroyed$: s1Destroyed }
    term.activeKIPrompt = null
    term.session = s1
    sessionChanged.next(s1)
    assert.equal(isTerminalSessionClosed(term, closedTerminals.has(term)), false)
    assert.equal(s1Closed.subscriberCount, 1)

    // Session drops and onSessionDestroyed sets term.session = null.
    s1.open = false
    s1Closed.next()
    s1Destroyed.next()
    term.session = null
    sessionChanged.next(null)
    assert.equal(closedTerminals.has(term), true)
    assert.equal(isTerminalSessionClosed(term, closedTerminals.has(term)), true)
    assert.equal(s1Closed.subscriberCount, 0)

    // Reconnect attaches a fresh open session and clears the closed history.
    const s2Closed = new MiniSubject<void>()
    const s2: TerminalSessionLike = { open: true, closed$: s2Closed }
    term.session = s2
    sessionChanged.next(s2)
    assert.equal(closedTerminals.has(term), false)
    assert.equal(isTerminalSessionClosed(term, closedTerminals.has(term)), false)

    // Teardown releases all active subscriptions cleanly.
    dispose()
    assert.equal(sessionChanged.subscriberCount, 0)
    assert.equal(s2Closed.subscriberCount, 0)

    // Attaching to a tab that already has an open session still tracks its eventual closure.
    const alreadyClosed = new WeakSet<object>()
    const existingClosed = new MiniSubject<void>()
    const existingTerm: TrackableTerminalLike = {
        session: { open: true, closed$: existingClosed },
    }
    const disposeExisting = trackTerminalSessionClose(existingTerm, alreadyClosed)
    existingClosed.next()
    existingTerm.session = null
    assert.equal(isTerminalSessionClosed(existingTerm, alreadyClosed.has(existingTerm)), true)
    disposeExisting()

    // Explicit reconnectOffered marks closed when no active spinner or KI prompt is running.
    assert.equal(isTerminalSessionClosed({ session: null, reconnectOffered: true }, false), true)
})

test('resolveQuickConnectFromProviders routes ssh://, telnet://, socket://, and unknown URI schemes safely', async () => {
    const calls: Array<{ provider: string, query: string }> = []

    const sshProvider: QuickConnectProviderLike<{ type: string, options: Record<string, unknown> }> = {
        id: 'ssh',
        quickConnect: (q: string) => {
            calls.push({ provider: 'ssh', query: q })
            // Mirrors Tabby SSHProfilesService.quickConnect: parses any string and returns NaN port on missing IPv6 port.
            let user: string | undefined
            let host = q
            let port = 22
            if (host.includes('@')) {
                const idx = host.lastIndexOf('@')
                user = host.slice(0, idx)
                host = host.slice(idx + 1)
            }
            if (host.includes('[')) {
                port = parseInt(host.split(']')[1].substring(1), 10)
                host = host.split(']')[0].substring(1)
            } else if (host.includes(':')) {
                const [h, p] = host.split(':')
                host = h
                port = parseInt(p, 10)
            }
            return { type: 'ssh', options: { host, user, port } }
        },
    }

    const telnetProvider: QuickConnectProviderLike<{ type: string, options: Record<string, unknown> }> = {
        id: 'telnet',
        quickConnect: (q: string) => {
            calls.push({ provider: 'telnet', query: q })
            if (!q.startsWith('telnet://') && !q.startsWith('socket://')) {
                return null
            }
            const rest = q.replace(/^(?:telnet|socket):\/\//, '')
            const [host, portStr] = rest.split(':')
            return { type: 'telnet', options: { host, port: Number(portStr || 23), protocol: q.startsWith('socket://') ? 'socket' : 'telnet' } }
        },
    }

    const providers = [sshProvider, telnetProvider]
    let fallbackCalled = 0
    const fallback = async (q: string) => {
        fallbackCalled++
        return { type: 'fallback', options: { q } }
    }

    // 1) ssh:// strips scheme and routes strictly to ssh provider (and repairs IPv6 NaN port).
    const sshUri = await resolveQuickConnectFromProviders('SSH://ops@10.0.0.5:2222/', providers, fallback)
    assert.deepEqual(sshUri, { type: 'ssh', options: { host: '10.0.0.5', user: 'ops', port: 2222 } })

    const ipv6 = await resolveQuickConnectFromProviders('ssh://ops@[::1]', providers, fallback)
    assert.deepEqual(ipv6, { type: 'ssh', options: { host: '::1', user: 'ops', port: 22 } })

    // 2) Empty scheme targets are rejected cleanly.
    assert.equal(parseQuickConnectQuery('ssh://'), null)
    assert.equal(parseQuickConnectQuery('telnet:///'), null)
    assert.equal(await resolveQuickConnectFromProviders('ssh://', providers, fallback), null)

    // 3) telnet:// and socket:// preserve scheme and NEVER route into SSHProfilesService or fallback.
    calls.length = 0
    const telnetRes = await resolveQuickConnectFromProviders('TELNET://10.0.0.8:23', providers, fallback)
    assert.deepEqual(telnetRes, { type: 'telnet', options: { host: '10.0.0.8', port: 23, protocol: 'telnet' } })
    assert.equal(calls.some(c => c.provider === 'ssh'), false)

    calls.length = 0
    const socketRes = await resolveQuickConnectFromProviders('socket://10.0.0.9:9000', providers, fallback)
    assert.deepEqual(socketRes, { type: 'telnet', options: { host: '10.0.0.9', port: 9000, protocol: 'socket' } })
    assert.equal(calls.some(c => c.provider === 'ssh'), false)

    // 4) Unknown URI scheme returns null without invoking SSH or catch-all fallback.
    calls.length = 0
    const unknownRes = await resolveQuickConnectFromProviders('ftp://files.example:21', providers, fallback)
    assert.equal(unknownRes, null)
    assert.equal(calls.some(c => c.provider === 'ssh'), false)
    assert.equal(fallbackCalled, 0)

    // 5) Schemeless query falls back cleanly when no direct provider matches.
    const noMatchFallback = await resolveQuickConnectFromProviders('custom-target', [telnetProvider], fallback)
    assert.deepEqual(noMatchFallback, { type: 'fallback', options: { q: 'custom-target' } })
    assert.equal(fallbackCalled, 1)
})

test('observeSplitTabPanes binds child panes recovered asynchronously on initialized$, tabAdded$, and tabAdopted$', () => {
    const tabAdded = new MiniSubject<TrackableTerminalLike>()
    const tabAdopted = new MiniSubject<TrackableTerminalLike>()
    const initialized = new MiniSubject<void>()
    const panes: TrackableTerminalLike[] = []
    const seen: TrackableTerminalLike[] = []
    const closedTerminals = new WeakSet<object>()
    const sessionCleanups: Array<() => void> = []

    const splitTab = {
        getAllTabs: () => panes,
        tabAdded$: tabAdded,
        tabAdopted$: tabAdopted,
        initialized$: initialized,
    }

    const disposeSplit = observeSplitTabPanes(splitTab, (pane) => {
        if (!seen.includes(pane)) {
            seen.push(pane)
            sessionCleanups.push(trackTerminalSessionClose(pane, closedTerminals))
        }
    })

    // Immediately after tab_duplicate / recovery, root has 0 children.
    assert.equal(seen.length, 0)

    // Async recoverContainer populates panes and emits initialized$ (never tabAdded$).
    const closed$ = new MiniSubject<void>()
    const recoveredPane: TrackableTerminalLike = { session: { open: true, closed$ } }
    panes.push(recoveredPane)
    initialized.next()
    assert.deepEqual(seen, [recoveredPane])

    // Session closure on the recovered pane is tracked accurately.
    closed$.next()
    recoveredPane.session = null
    assert.equal(isTerminalSessionClosed(recoveredPane, closedTerminals.has(recoveredPane)), true)

    // Subsequent live split via tabAdded$ and dragged tab via tabAdopted$ are also observed.
    const splitPane: TrackableTerminalLike = { session: { open: true } }
    panes.push(splitPane)
    tabAdded.next(splitPane)

    const adoptedPane: TrackableTerminalLike = { session: { open: true } }
    panes.push(adoptedPane)
    tabAdopted.next(adoptedPane)
    assert.deepEqual(seen, [recoveredPane, splitPane, adoptedPane])

    disposeSplit()
    for (const fn of sessionCleanups) {
        fn()
    }
    assert.equal(tabAdded.subscriberCount, 0)
    assert.equal(tabAdopted.subscriberCount, 0)
    assert.equal(initialized.subscriberCount, 0)
})

test('bindPaneOwnership and observeSplitTabPanes re-bind cleanly when a pane migrates across SplitTabComponents', () => {
    const owners = new WeakMap<object, PaneOwnershipEntry<object>>()
    const closedTerminals = new WeakSet<object>()

    const splitA = {
        panes: [] as TrackableTerminalLike[],
        getAllTabs () { return this.panes },
        tabAdded$: new MiniSubject<TrackableTerminalLike>(),
        tabAdopted$: new MiniSubject<TrackableTerminalLike>(),
        tabRemoved$: new MiniSubject<TrackableTerminalLike>(),
        initialized$: new MiniSubject<void>(),
    }
    const splitB = {
        panes: [] as TrackableTerminalLike[],
        getAllTabs () { return this.panes },
        tabAdded$: new MiniSubject<TrackableTerminalLike>(),
        tabAdopted$: new MiniSubject<TrackableTerminalLike>(),
        tabRemoved$: new MiniSubject<TrackableTerminalLike>(),
        initialized$: new MiniSubject<void>(),
    }

    const sessionClosed$ = new MiniSubject<void>()
    const pane1: TrackableTerminalLike = { session: { open: true, closed$: sessionClosed$ } }
    splitA.panes.push(pane1)

    const cleanupsA: Array<() => void> = []
    const stopA = observeSplitTabPanes(
        splitA,
        (pane) => {
            const dispose = bindPaneOwnership(owners, splitA, pane, p => trackTerminalSessionClose(p, closedTerminals))
            if (dispose) {
                cleanupsA.push(dispose)
            }
        },
        (pane) => {
            const entry = owners.get(pane)
            if (entry?.owner === splitA) {
                entry.dispose()
            }
        },
    )

    const cleanupsB: Array<() => void> = []
    const stopB = observeSplitTabPanes(
        splitB,
        (pane) => {
            const dispose = bindPaneOwnership(owners, splitB, pane, p => trackTerminalSessionClose(p, closedTerminals))
            if (dispose) {
                cleanupsB.push(dispose)
            }
        },
        (pane) => {
            const entry = owners.get(pane)
            if (entry?.owner === splitB) {
                entry.dispose()
            }
        },
    )

    // Initially owned by splitA with 1 active closed$ subscription.
    assert.equal(owners.get(pane1)?.owner, splitA)
    assert.equal(sessionClosed$.subscriberCount, 1)

    // Case 1: Single-pane drag destroys splitA first, then splitB emits tabAdopted$(pane1).
    stopA()
    for (const fn of cleanupsA) {
        fn()
    }
    assert.equal(owners.has(pane1), false)
    assert.equal(sessionClosed$.subscriberCount, 0)

    splitB.panes.push(pane1)
    splitB.tabAdopted$.next(pane1)
    assert.equal(owners.get(pane1)?.owner, splitB)
    assert.equal(sessionClosed$.subscriberCount, 1)

    // Case 2: Multi-pane drag emits tabRemoved$ on splitB, then re-attaches cleanly to splitC (even in reverse order).
    const splitC = {
        panes: [] as TrackableTerminalLike[],
        getAllTabs () { return this.panes },
        tabAdded$: new MiniSubject<TrackableTerminalLike>(),
        tabAdopted$: new MiniSubject<TrackableTerminalLike>(),
        tabRemoved$: new MiniSubject<TrackableTerminalLike>(),
    }
    const cleanupsC: Array<() => void> = []
    const stopC = observeSplitTabPanes(splitC, (pane) => {
        const dispose = bindPaneOwnership(owners, splitC, pane, p => trackTerminalSessionClose(p, closedTerminals))
        if (dispose) {
            cleanupsC.push(dispose)
        }
    })

    // Add to splitC BEFORE splitB emits tabRemoved$: ownership transfers cleanly without leaving splitB dangling.
    splitC.panes.push(pane1)
    splitC.tabAdded$.next(pane1)
    assert.equal(owners.get(pane1)?.owner, splitC)
    assert.equal(sessionClosed$.subscriberCount, 1)

    // Late tabRemoved$ on splitB must NOT clobber splitC's active binding.
    splitB.tabRemoved$.next(pane1)
    assert.equal(owners.get(pane1)?.owner, splitC)
    assert.equal(sessionClosed$.subscriberCount, 1)

    // Session drop while owned by splitC is detected accurately.
    sessionClosed$.next()
    pane1.session = null
    assert.equal(isTerminalSessionClosed(pane1, closedTerminals.has(pane1)), true)

    stopB()
    for (const fn of cleanupsB) {
        fn()
    }
    stopC()
    for (const fn of cleanupsC) {
        fn()
    }
    assert.equal(owners.has(pane1), false)
    assert.equal(sessionClosed$.subscriberCount, 0)
})

test('AI mode terminal lock blocks user input, paste, close, and hotkeys until explicit user takeover', async () => {
    assert.equal(isSpaceAiControlled({ kind: 'agent', ownership: 'agent' }), true)
    assert.equal(isSpaceAiControlled({ kind: 'agent', ownership: 'user' }), false)
    assert.equal(isSpaceAiControlled({ kind: 'agent', ownership: 'agentDelegatedToUser' }), false)
    assert.equal(isSpaceAiControlled({ kind: 'user', ownership: 'user' }), false)

    let ownership: 'agent' | 'user' | 'agentDelegatedToUser' = 'agent'
    let agentDepth = 0
    const receivedInputs: string[] = []
    let pasteCalls = 0
    let xtermBlurs = 0
    let textareaBlurs = 0

    const term: GuardableTerminalLike = {
        hasFocus: true,
        frontend: {
            xterm: {
                options: { disableStdin: false },
                textarea: { readOnly: false, tabIndex: 0, blur: () => { textareaBlurs++ } },
                blur: () => { xtermBlurs++ },
            },
        },
        sendInput (data: string | Buffer) {
            receivedInputs.push(typeof data === 'string' ? data : data.toString('utf8'))
        },
        async paste () {
            pasteCalls++
            this.sendInput('clipboard-text')
        },
    }

    const topTab = {
        canClose: async () => true,
    }

    const isLocked = () => isSpaceAiControlled({ kind: 'agent', ownership })
    const disposeTerm = guardTerminalUserControl(term, isLocked, () => agentDepth > 0)
    const disposeClose = guardTopTabUserClose(topTab, isLocked)

    // 1) Initial AI-owned state locks stdin, blurs terminal, and blocks user sendInput / paste / tab close.
    assert.equal(term.frontend?.xterm?.options?.disableStdin, true)
    assert.equal(term.frontend?.xterm?.textarea?.readOnly, true)
    assert.equal(term.frontend?.xterm?.textarea?.tabIndex, -1)
    assert.equal(term.hasFocus, false)
    assert.equal(xtermBlurs, 1)
    assert.equal(textareaBlurs, 1)

    term.sendInput('ls -la\r')
    term.sendInput('\x03')
    await term.paste?.()
    assert.deepEqual(receivedInputs, [])
    assert.equal(pasteCalls, 0)
    assert.equal(await topTab.canClose(), false)

    // 2) Programmatic AI MCP writes bypass the user lock cleanly while user writes remain blocked.
    agentDepth++
    try {
        term.sendInput('echo from-agent\r')
    } finally {
        agentDepth--
    }
    assert.deepEqual(receivedInputs, ['echo from-agent\r'])

    // 3) Clicking "직접 제어" (ownership -> 'user') unlocks full user input, paste, and tab close.
    ownership = 'user'
    syncTerminalReadOnlyLock(term, isLocked())
    assert.equal(term.frontend?.xterm?.options?.disableStdin, false)
    assert.equal(term.frontend?.xterm?.textarea?.readOnly, false)
    assert.equal(term.frontend?.xterm?.textarea?.tabIndex, 0)

    term.sendInput('whoami\r')
    await term.paste?.()
    assert.deepEqual(receivedInputs, ['echo from-agent\r', 'whoami\r', 'clipboard-text'])
    assert.equal(pasteCalls, 1)
    assert.equal(await topTab.canClose(), true)

    // 4) Returning control to AI ("에이전트에게 돌려주기", ownership -> 'agent') re-locks immediately.
    term.hasFocus = true
    ownership = 'agent'
    syncTerminalReadOnlyLock(term, isLocked())
    assert.equal(term.frontend?.xterm?.options?.disableStdin, true)
    assert.equal(term.hasFocus, false)
    term.sendInput('blocked-again\r')
    assert.deepEqual(receivedInputs, ['echo from-agent\r', 'whoami\r', 'clipboard-text'])
    assert.equal(await topTab.canClose(), false)

    // 5) Window capture key policy blocks terminal typing & shortcuts while keeping overlay chrome & drawer controls usable.
    const terminalTarget = { closest: () => null }
    const barButtonTarget = { closest: (sel: string) => (sel.includes('.ts-agent-bar') ? {} : null) }
    const hudButtonTarget = { closest: (sel: string) => (sel.includes('.ts-agent-hud') ? {} : null) }
    const drawerTarget = { closest: (sel: string) => (sel === '.ts-timeline-drawer' ? {} : null) }
    const drawerInputTarget = {
        closest: (sel: string) => (sel === '.ts-timeline-drawer' || sel.includes('.ts-timeline-drawer input') ? {} : null),
    }
    assert.equal(shouldAllowKeyInAiLockedView(terminalTarget, 'a', {}), false)
    assert.equal(shouldAllowKeyInAiLockedView(terminalTarget, 'Enter', {}), false)
    assert.equal(shouldAllowKeyInAiLockedView(terminalTarget, 'Escape', {}), false)
    assert.equal(shouldAllowKeyInAiLockedView(terminalTarget, 'Escape', {}, { timelineOpen: true }), true)
    assert.equal(shouldAllowKeyInAiLockedView(terminalTarget, 'c', { ctrlKey: true }), false)
    assert.equal(shouldAllowKeyInAiLockedView(terminalTarget, 'v', { metaKey: true }), false)
    assert.equal(shouldAllowKeyInAiLockedView(terminalTarget, 'w', { metaKey: true }), false)
    assert.equal(shouldAllowKeyInAiLockedView(barButtonTarget, 'Enter', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(barButtonTarget, ' ', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(barButtonTarget, 'Tab', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(hudButtonTarget, 'Enter', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerInputTarget, 'a', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerInputTarget, 'Backspace', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerInputTarget, 'Escape', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'c', { metaKey: true }), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'a', { ctrlKey: true }), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'ArrowDown', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'ArrowUp', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'PageDown', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'PageUp', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'Home', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'End', {}), true)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'ArrowDown', { metaKey: true }), false)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'PageDown', { ctrlKey: true }), false)
    assert.equal(shouldAllowKeyInAiLockedView(terminalTarget, 'ArrowDown', {}), false)
    assert.equal(shouldAllowKeyInAiLockedView(terminalTarget, 'PageDown', {}), false)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 't', { metaKey: true }), false)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'Tab', { ctrlKey: true }), false)
    assert.equal(shouldAllowKeyInAiLockedView(drawerInputTarget, 't', { metaKey: true }), false)
    assert.equal(shouldAllowKeyInAiLockedView(drawerInputTarget, 'Tab', { ctrlKey: true }), false)
    assert.equal(shouldAllowKeyInAiLockedView(drawerTarget, 'w', { metaKey: true }), false)
    assert.equal(shouldAllowKeyInAiLockedView(drawerInputTarget, 'w', { ctrlKey: true }), false)
    assert.equal(shouldAllowKeyInAiLockedView(terminalTarget, 'q', { metaKey: true }), true)

    // 6) Disposal restores original terminal and tab methods cleanly.
    disposeTerm()
    disposeClose()
    assert.equal(term.frontend?.xterm?.options?.disableStdin, false)
    term.sendInput('after-dispose\r')
    assert.equal(receivedInputs[receivedInputs.length - 1], 'after-dispose\r')
    assert.equal(await topTab.canClose(), true)
})

test('resolveAgentRequestedApprovalOverride blocks downgrading global approve to auto and requiresMandatoryUserApproval gates user-owned resources', () => {
    // Agent cannot self-grant 'auto' when global policy OR existing per-space override is 'approve'.
    assert.equal(resolveAgentRequestedApprovalOverride('approve', 'auto'), null)
    assert.equal(resolveAgentRequestedApprovalOverride('approve', 'approve'), 'approve')
    assert.equal(resolveAgentRequestedApprovalOverride('approve', undefined), null)
    assert.equal(resolveAgentRequestedApprovalOverride('auto', 'auto', 'approve'), null)
    assert.equal(resolveAgentRequestedApprovalOverride('auto', 'approve', 'approve'), 'approve')

    // Agent may request stricter 'approve' or matching 'auto' when effective policy is 'auto'.
    assert.equal(resolveAgentRequestedApprovalOverride('auto', 'approve'), 'approve')
    assert.equal(resolveAgentRequestedApprovalOverride('auto', 'auto'), 'auto')
    assert.equal(resolveAgentRequestedApprovalOverride('auto', undefined), null)

    // Mandatory approval gates even when global/space mode is 'auto':
    assert.equal(requiresMandatoryUserApproval({ action: 'tab_adopt', tabOrigin: 'user' }), true)
    assert.equal(requiresMandatoryUserApproval({ action: 'tab_adopt', tabOrigin: 'agent', sourceSpaceKind: 'user' }), true)
    assert.equal(requiresMandatoryUserApproval({ action: 'tab_adopt', tabOrigin: 'agent', sourceSpaceKind: 'agent', sourceSpaceOwnership: 'user' }), true)
    assert.equal(requiresMandatoryUserApproval({ action: 'tab_adopt', tabOrigin: 'agent', sourceSpaceKind: 'agent', sourceSpaceOwnership: 'agentDelegatedToUser' }), true)
    assert.equal(requiresMandatoryUserApproval({ action: 'tab_adopt', tabOrigin: 'agent', sourceSpaceKind: 'agent', sourceSpaceOwnership: 'agent' }), false)

    assert.equal(requiresMandatoryUserApproval({ action: 'space_take_over', spaceOwnership: 'user' }), true)
    assert.equal(requiresMandatoryUserApproval({ action: 'space_take_over', spaceOwnership: 'agentDelegatedToUser' }), false)
    assert.equal(requiresMandatoryUserApproval({ action: 'space_take_over', spaceOwnership: 'agent' }), false)

    assert.equal(requiresMandatoryUserApproval({
        action: 'space_select',
        activeSpaceId: 'space-main',
        targetSpaceId: 'agent-1',
    }), true)
    assert.equal(requiresMandatoryUserApproval({
        action: 'space_select',
        activeSpaceId: 'agent-1',
        targetSpaceId: 'agent-1',
    }), false)

    assert.equal(requiresMandatoryUserApproval({
        action: 'tab_select',
        focusWindow: true,
        activeSpaceId: 'space-main',
        targetSpaceId: 'agent-1',
    }), true)
    assert.equal(requiresMandatoryUserApproval({
        action: 'tab_select',
        focusWindow: false,
        activeSpaceId: 'space-main',
        targetSpaceId: 'agent-1',
    }), false)
})

test('resolveSpaceBoundTabSelection prevents space hijacking on tab close, tab cycle, adopt, and empty-space background open', () => {
    // Global app.tabs order mixing Main user tabs and background Agent Space tabs:
    // [tab-34 (Main), tab-36 (Main), tab-39 (agent-32), tab-40 (agent-33)]
    const orderedTabs = [
        { tabId: 'tab-34', spaceId: 'space-main' },
        { tabId: 'tab-36', spaceId: 'space-main' },
        { tabId: 'tab-39', spaceId: 'agent-32' },
        { tabId: 'tab-40', spaceId: 'agent-33' },
    ]

    // 1) User closes rightmost Main tab (tab-38 was after tab-36); Tabby selects adjacent tab-39 (agent-32).
    // Must stay in space-main and redirect focus to tab-36.
    assert.deepEqual(
        resolveSpaceBoundTabSelection({
            activeSpaceId: 'space-main',
            activeSpaceLastTabId: 'tab-36',
            previousTabIdInActiveSpace: 'tab-38-closed',
            candidateTabId: 'tab-39',
            orderedTabs,
        }),
        { keepSpaceId: 'space-main', redirectToTabId: 'tab-36' },
    )

    // 2) User presses Ctrl+Tab (nextTab) from tab-36 (index 1) -> Tabby selects tab-39 (index 2).
    // Must wrap forward within space-main to tab-34 (index 0).
    assert.deepEqual(
        resolveSpaceBoundTabSelection({
            activeSpaceId: 'space-main',
            activeSpaceLastTabId: 'tab-36',
            previousTabIdInActiveSpace: 'tab-36',
            candidateTabId: 'tab-39',
            orderedTabs,
        }),
        { keepSpaceId: 'space-main', redirectToTabId: 'tab-34' },
    )

    // 3) User presses Ctrl+Shift+Tab (previousTab) from tab-34 (index 0) -> Tabby wraps to tab-40 (index 3).
    // Must wrap backward within space-main to tab-36 (index 1).
    assert.deepEqual(
        resolveSpaceBoundTabSelection({
            activeSpaceId: 'space-main',
            activeSpaceLastTabId: 'tab-34',
            previousTabIdInActiveSpace: 'tab-34',
            candidateTabId: 'tab-40',
            orderedTabs,
        }),
        { keepSpaceId: 'space-main', redirectToTabId: 'tab-36' },
    )

    // 4) User is on empty Space 2 (0 tabs in space-u2) while background agent restores tab-34 (Main) or closes last tab.
    // Must keep Space 2 active with no tab redirect so Empty Space Home remains visible.
    assert.deepEqual(
        resolveSpaceBoundTabSelection({
            activeSpaceId: 'space-u2',
            activeSpaceLastTabId: null,
            previousTabIdInActiveSpace: null,
            candidateTabId: 'tab-34',
            orderedTabs,
        }),
        { keepSpaceId: 'space-u2', redirectToTabId: null },
    )

    // 5) Selecting a tab that already belongs to activeSpaceId requires no redirect.
    assert.deepEqual(
        resolveSpaceBoundTabSelection({
            activeSpaceId: 'space-main',
            activeSpaceLastTabId: 'tab-34',
            previousTabIdInActiveSpace: 'tab-34',
            candidateTabId: 'tab-36',
            orderedTabs,
        }),
        { keepSpaceId: 'space-main', redirectToTabId: null },
    )

    // 6) Non-cycling reconciliation (background agent tab_open or switchToSpace) restores activeSpaceLastTabId instead of cycling.
    assert.deepEqual(
        resolveSpaceBoundTabSelection({
            activeSpaceId: 'space-main',
            activeSpaceLastTabId: 'tab-36',
            previousTabIdInActiveSpace: 'tab-36',
            candidateTabId: 'tab-39',
            orderedTabs,
            allowCycle: false,
        }),
        { keepSpaceId: 'space-main', redirectToTabId: 'tab-36' },
    )
    assert.deepEqual(
        resolveSpaceBoundTabSelection({
            activeSpaceId: 'space-u2',
            activeSpaceLastTabId: 'tab-u2-1',
            previousTabIdInActiveSpace: 'tab-u2-1',
            candidateTabId: 'tab-34',
            orderedTabs: [
                { tabId: 'tab-u2-1', spaceId: 'space-u2' },
                { tabId: 'tab-34', spaceId: 'space-main' },
                { tabId: 'tab-u2-2', spaceId: 'space-u2' },
            ],
            allowCycle: false,
        }),
        { keepSpaceId: 'space-u2', redirectToTabId: 'tab-u2-1' },
    )
})

test('parseQuickConnectQuery blocks option/control/password injection and requires mandatory approval for quick_connect and SFTP guardrails', () => {
    const withCredsUri = ['ssh://ops', ':demo', '@10.0.0.5:22'].join('')
    const withCredsBare = ['ops', ':demo', '@10.0.0.5'].join('')
    assert.equal(parseQuickConnectQuery('-oProxyCommand=sh'), null)
    assert.equal(parseQuickConnectQuery('ssh://-oProxyCommand=sh'), null)
    assert.equal(parseQuickConnectQuery('ops@-oProxyCommand=sh'), null)
    assert.equal(parseQuickConnectQuery(withCredsUri), null)
    assert.equal(parseQuickConnectQuery(withCredsBare), null)
    assert.equal(parseQuickConnectQuery('ops@10.0.0.5\n-oProxy'), null)
    assert.equal(parseQuickConnectQuery('ops@10.0.0.5 22'), null)
    assert.deepEqual(parseQuickConnectQuery('ops@10.0.0.5:2222')?.query, 'ops@10.0.0.5:2222')
    assert.deepEqual(parseQuickConnectQuery('ssh://ops@10.0.0.5:2222')?.query, 'ops@10.0.0.5:2222')

    assert.equal(requiresMandatoryUserApproval({ action: 'quick_connect' }), true)
    assert.equal(requiresMandatoryUserApproval({ action: 'quick_connect', matchesSavedProfile: false }), true)
    assert.equal(requiresMandatoryUserApproval({ action: 'quick_connect', matchesSavedProfile: true }), false)
    assert.equal(requiresMandatoryUserApproval({ action: 'sftp_guardrail', sensitivePath: true }), true)
    assert.equal(requiresMandatoryUserApproval({ action: 'sftp_guardrail', dangerousChmod: true }), true)
    assert.equal(requiresMandatoryUserApproval({ action: 'sftp_guardrail', sensitivePath: false, dangerousChmod: false }), false)
    assert.equal(repairQuickConnectProfile({ type: 'ssh', options: { host: '10.0.0.5', port: -22 } }), null)
    assert.equal(repairQuickConnectProfile({ type: 'ssh', options: { host: '::1', port: 99999 } }), null)
    assert.equal(repairQuickConnectProfile({ type: 'ssh', options: { host: '10.0.0.5', port: 2222 } })?.options && (repairQuickConnectProfile({ type: 'ssh', options: { host: '10.0.0.5', port: 2222 } })!.options as { port: number }).port, 2222)
})

test('matchSavedProfileForQuickConnect matches registered profiles and rejects mismatched user, port, scheme, or unknown hosts', () => {
    const saved = [
        { id: 'p-ssh-alias', name: 'lab-alias', type: 'ssh', options: { host: '172.16.30.141', user: 'nurirnd', port: 22 } },
        { id: 'p-ipv6', name: 'loopback6', type: 'ssh', options: { host: '::1', user: 'ops', port: 2222 } },
    ]
    assert.equal(matchSavedProfileForQuickConnect('172.16.30.141', saved)?.id, 'p-ssh-alias')
    assert.equal(matchSavedProfileForQuickConnect('nurirnd@172.16.30.141', saved)?.id, 'p-ssh-alias')
    assert.equal(matchSavedProfileForQuickConnect('ssh://nurirnd@172.16.30.141', saved)?.id, 'p-ssh-alias')
    assert.equal(matchSavedProfileForQuickConnect('root@172.16.30.141', saved), null)
    assert.equal(matchSavedProfileForQuickConnect('172.16.30.141:2222', saved), null)
    assert.equal(matchSavedProfileForQuickConnect('telnet://172.16.30.141', saved), null)
    assert.equal(matchSavedProfileForQuickConnect('198.51.100.9', saved), null)
    assert.equal(matchSavedProfileForQuickConnect('[::1]:2222', saved)?.id, 'p-ipv6')
    assert.equal(matchSavedProfileForQuickConnect('ops@[::1]:2222', saved)?.id, 'p-ipv6')
    assert.equal(matchSavedProfileForQuickConnect('[::1]:22', saved), null)

    // Exact profile name match wins over earlier alias sharing the same host when no user is given.
    const dupHost = [
        { id: 'p-first', name: 'node-alias', type: 'ssh', options: { host: '172.16.30.141', user: 'alice', port: 22 } },
        { id: 'p-named', name: '172.16.30.141', type: 'ssh', options: { host: '172.16.30.141', user: 'bob', port: 22 } },
    ]
    assert.equal(matchSavedProfileForQuickConnect('172.16.30.141', dupHost)?.id, 'p-named')
    assert.equal(matchSavedProfileForQuickConnect('alice@172.16.30.141', dupHost)?.id, 'p-first')

    // Missing options.port uses scheme default (ssh->22, telnet->23) and fails closed for unknown schemes.
    const omittedPorts = [
        { id: 't1', name: 't1', type: 'telnet', options: { host: '10.0.0.8' } },
        { id: 's1', name: 's1', type: 'ssh', options: { host: '10.0.0.9' } },
        { id: 'x1', name: 'x1', type: 'socket', options: { host: '10.0.0.10' } },
    ]
    assert.equal(matchSavedProfileForQuickConnect('telnet://10.0.0.8:22', omittedPorts), null)
    assert.equal(matchSavedProfileForQuickConnect('telnet://10.0.0.8:23', omittedPorts)?.id, 't1')
    assert.equal(matchSavedProfileForQuickConnect('ssh://10.0.0.9:22', omittedPorts)?.id, 's1')
    assert.equal(matchSavedProfileForQuickConnect('socket://10.0.0.10:22', omittedPorts), null)
})

test('resolveQuickConnectFromProviders prefers ssh over telnet for bare host/IP queries', async () => {
    const telnetProvider: QuickConnectProviderLike<{ type: string, options: Record<string, unknown> }> = {
        id: 'telnet',
        quickConnect: (q: string) => ({ type: 'telnet', options: { host: q, port: 23 } }),
    }
    const sshProvider: QuickConnectProviderLike<{ type: string, options: Record<string, unknown> }> = {
        id: 'ssh',
        quickConnect: (q: string) => ({ type: 'ssh', options: { host: q, port: 22 } }),
    }

    const bare = await resolveQuickConnectFromProviders('172.16.30.141', [telnetProvider, sshProvider])
    assert.equal(bare?.type, 'ssh')

    const explicitTelnet = await resolveQuickConnectFromProviders('telnet://172.16.30.141', [telnetProvider, sshProvider])
    assert.equal(explicitTelnet?.type, 'telnet')
})
