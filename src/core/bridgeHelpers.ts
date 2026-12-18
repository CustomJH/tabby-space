import { ApprovalMode, SpaceKind, SpaceOwnership, TabOrigin } from '../types'

export interface SubscribableLike<T = unknown> {
    subscribe (observer: (value: T) => void): { unsubscribe (): void }
}

export interface TerminalSessionLike {
    open?: boolean
    closed$?: SubscribableLike<unknown>
    destroyed$?: SubscribableLike<unknown>
}

export interface TerminalSessionSnapshotLike {
    session?: TerminalSessionLike | null
    reconnectOffered?: boolean
    activeKIPrompt?: unknown
    spinnerActive?: boolean
}

export interface TrackableTerminalLike extends TerminalSessionSnapshotLike {
    sessionChanged$?: SubscribableLike<TerminalSessionLike | null>
}

export interface SplitTabObservableLike<T = unknown> {
    getAllTabs (): T[]
    tabAdded$?: SubscribableLike<T>
    tabAdopted$?: SubscribableLike<T>
    tabRemoved$?: SubscribableLike<T>
    initialized$?: SubscribableLike<unknown>
}

export interface PaneOwnershipEntry<Owner extends object> {
    owner: Owner
    dispose: () => void
}

/**
 * Binds an observer to `pane` under `owner`, releasing any stale binding from a prior owner
 * and removing ownership automatically when the returned `dispose()` runs.
 */
export function bindPaneOwnership<Owner extends object, Pane extends object> (
    registry: WeakMap<object, PaneOwnershipEntry<Owner>>,
    owner: Owner,
    pane: Pane,
    attach: (pane: Pane) => () => void,
): (() => void) | null {
    const existing = registry.get(pane)
    if (existing) {
        if (existing.owner === owner) {
            return null
        }
        existing.dispose()
    }
    let disposed = false
    const rawDispose = attach(pane)
    const entry: PaneOwnershipEntry<Owner> = {
        owner,
        dispose: () => {
            if (disposed) {
                return
            }
            disposed = true
            if (registry.get(pane) === entry) {
                registry.delete(pane)
            }
            rawDispose()
        },
    }
    registry.set(pane, entry)
    return entry.dispose
}

/** Observes child panes across live splits, drag-adopted/removed tabs, and async tab recovery (`initialized$`). */
export function observeSplitTabPanes<T> (
    splitTab: SplitTabObservableLike<T>,
    onPane: (pane: T) => void,
    onPaneRemoved?: (pane: T) => void,
): () => void {
    const scanAll = (): void => {
        for (const pane of splitTab.getAllTabs()) {
            onPane(pane)
        }
    }
    scanAll()

    const subs: Array<{ unsubscribe (): void }> = []
    if (splitTab.tabAdded$ && typeof splitTab.tabAdded$.subscribe === 'function') {
        subs.push(splitTab.tabAdded$.subscribe(pane => onPane(pane)))
    }
    if (splitTab.tabAdopted$ && typeof splitTab.tabAdopted$.subscribe === 'function') {
        subs.push(splitTab.tabAdopted$.subscribe(pane => onPane(pane)))
    }
    if (onPaneRemoved && splitTab.tabRemoved$ && typeof splitTab.tabRemoved$.subscribe === 'function') {
        subs.push(splitTab.tabRemoved$.subscribe(pane => onPaneRemoved(pane)))
    }
    if (splitTab.initialized$ && typeof splitTab.initialized$.subscribe === 'function') {
        subs.push(splitTab.initialized$.subscribe(() => scanAll()))
    }
    return () => {
        for (const sub of subs) {
            sub.unsubscribe()
        }
    }
}

export interface QuickConnectProviderLike<P = unknown> {
    id?: string
    quickConnect?: (query: string) => P | null
}

export interface ParsedQuickConnectQuery {
    scheme: string | null
    query: string
    restrictToProviderId: string | null
    excludeProviderIds: readonly string[]
    allowFallback: boolean
}

export function isTerminalSessionClosed (
    term: TerminalSessionSnapshotLike,
    hasClosedSessionHistory: boolean,
): boolean {
    if (term.session?.open) {
        return false
    }
    if (term.activeKIPrompt || term.spinnerActive) {
        return false
    }
    if (term.reconnectOffered) {
        return true
    }
    if (term.session) {
        return term.session.open === false
    }
    return hasClosedSessionHistory
}

/** Tracks real session open-to-closed transitions without misclassifying initial SSH handshakes or MFA prompts. */
export function trackTerminalSessionClose (
    term: TrackableTerminalLike,
    closedTerminals: WeakSet<object>,
): () => void {
    let sawSession = false
    let sessionSubs: Array<{ unsubscribe (): void }> = []

    const clearSessionSubs = (): void => {
        for (const sub of sessionSubs) {
            sub.unsubscribe()
        }
        sessionSubs = []
    }

    const attachSession = (session: TerminalSessionLike | null | undefined): void => {
        clearSessionSubs()
        if (session) {
            sawSession = true
            if (session.open === false) {
                closedTerminals.add(term)
            } else {
                closedTerminals.delete(term)
            }
            if (session.closed$ && typeof session.closed$.subscribe === 'function') {
                sessionSubs.push(session.closed$.subscribe(() => {
                    closedTerminals.add(term)
                }))
            }
            if (session.destroyed$ && typeof session.destroyed$.subscribe === 'function') {
                sessionSubs.push(session.destroyed$.subscribe(() => {
                    closedTerminals.add(term)
                }))
            }
            return
        }
        if (sawSession) {
            closedTerminals.add(term)
        }
    }

    if (term.session) {
        attachSession(term.session)
    }

    const changedSub = term.sessionChanged$ && typeof term.sessionChanged$.subscribe === 'function'
        ? term.sessionChanged$.subscribe(next => attachSession(next))
        : null

    return () => {
        clearSessionSubs()
        changedSub?.unsubscribe()
    }
}

export function parseQuickConnectQuery (raw: string): ParsedQuickConnectQuery | null {
    const trimmed = raw.trim()
    if (!trimmed) {
        return null
    }
    const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(trimmed)
    if (!schemeMatch) {
        return {
            scheme: null,
            query: trimmed,
            restrictToProviderId: null,
            excludeProviderIds: [],
            allowFallback: true,
        }
    }

    const scheme = schemeMatch[1].toLowerCase()
    const rest = schemeMatch[2].trim()
    if (!rest.replace(/\/+$/, '')) {
        return null
    }

    if (scheme === 'ssh') {
        return {
            scheme: 'ssh',
            query: rest.replace(/\/+$/, ''),
            restrictToProviderId: 'ssh',
            excludeProviderIds: [],
            allowFallback: false,
        }
    }

    // Preserve non-SSH URI schemes (e.g. telnet://, socket://) and exclude SSHProfilesService, which parses any string.
    return {
        scheme,
        query: `${scheme}://${rest}`,
        restrictToProviderId: null,
        excludeProviderIds: ['ssh'],
        allowFallback: false,
    }
}

export function repairQuickConnectProfile<P extends { type?: string, options?: unknown }> (profile: P): P {
    if (profile.type === 'ssh' && profile.options && typeof profile.options === 'object') {
        const opts = profile.options as Record<string, unknown>
        if (typeof opts.port === 'number' && !Number.isFinite(opts.port)) {
            opts.port = 22
        }
    }
    return profile
}

export async function resolveQuickConnectFromProviders<P extends { type?: string, options?: unknown }> (
    rawQuery: string,
    providers: ReadonlyArray<QuickConnectProviderLike<P>>,
    fallbackQuickConnect?: ((query: string) => Promise<P | null>) | null,
): Promise<P | null> {
    const parsed = parseQuickConnectQuery(rawQuery)
    if (!parsed) {
        return null
    }

    const candidates = providers.filter(provider => {
        if (typeof provider.quickConnect !== 'function') {
            return false
        }
        if (parsed.restrictToProviderId) {
            return provider.id === parsed.restrictToProviderId
        }
        if (provider.id && parsed.excludeProviderIds.includes(provider.id)) {
            return false
        }
        return true
    })

    if (parsed.scheme && !parsed.restrictToProviderId) {
        candidates.sort((a, b) => (a.id === parsed.scheme ? -1 : b.id === parsed.scheme ? 1 : 0))
    }

    for (const provider of candidates) {
        try {
            const profile = provider.quickConnect!(parsed.query)
            if (profile) {
                return repairQuickConnectProfile(profile)
            }
        } catch {
            // Continue to next quick-connect provider.
        }
    }

    if (parsed.allowFallback && typeof fallbackQuickConnect === 'function') {
        try {
            const fallback = await fallbackQuickConnect(parsed.query)
            return fallback ? repairQuickConnectProfile(fallback) : null
        } catch {
            return null
        }
    }

    return null
}

export interface SpaceOwnershipLike {
    kind?: string
    ownership?: string
}

export interface XtermLockTargetLike {
    options?: { disableStdin?: boolean }
    textarea?: { readOnly?: boolean, tabIndex?: number, blur?: () => void } | null
    blur?: () => void
}

export interface GuardableTerminalLike {
    frontend?: { xterm?: XtermLockTargetLike } | null
    element?: { nativeElement?: { contains?: (node: unknown) => boolean } | null } | null
    hasFocus?: boolean
    sendInput (data: string | Buffer): void
    paste?: () => Promise<void>
}

export interface ClosableTabLike {
    canClose?: () => Promise<boolean>
}

/** True while an Agent Space is owned by the AI (`직접 제어` has not been clicked and not handed off). */
export function isSpaceAiControlled (space: SpaceOwnershipLike | null | undefined): boolean {
    return Boolean(space && space.kind === 'agent' && space.ownership === 'agent')
}

/** Synchronizes xterm stdin lock and removes terminal focus while AI owns the space. */
export function syncTerminalReadOnlyLock (term: GuardableTerminalLike, locked: boolean): void {
    const xterm = term.frontend?.xterm
    if (xterm?.options) {
        xterm.options.disableStdin = locked
    }
    if (xterm?.textarea) {
        xterm.textarea.readOnly = locked
        xterm.textarea.tabIndex = locked ? -1 : 0
    }
    if (!locked) {
        return
    }
    xterm?.blur?.()
    xterm?.textarea?.blur?.()
    if (term.hasFocus) {
        term.hasFocus = false
    }
    if (typeof document !== 'undefined') {
        const activeEl = document.activeElement as { blur?: () => void } | null
        const root = term.element?.nativeElement
        if (activeEl && root && typeof root.contains === 'function' && root.contains(activeEl)) {
            activeEl.blur?.()
        }
    }
}

/** Blocks user `sendInput` and `paste` on AI-owned terminals while letting MCP programmatic writes pass. */
export function guardTerminalUserControl (
    term: GuardableTerminalLike,
    isLocked: () => boolean,
    isAgentAllowed: () => boolean,
): () => void {
    const origSendInput = term.sendInput
    const origPaste = typeof term.paste === 'function' ? term.paste : null

    const wrappedSendInput = function (this: GuardableTerminalLike, data: string | Buffer): void {
        if (isLocked() && !isAgentAllowed()) {
            return
        }
        origSendInput.call(this, data)
    }
    term.sendInput = wrappedSendInput

    let wrappedPaste: (() => Promise<void>) | null = null
    if (origPaste) {
        wrappedPaste = function (this: GuardableTerminalLike): Promise<void> {
            if (isLocked() && !isAgentAllowed()) {
                return Promise.resolve()
            }
            return origPaste.call(this)
        }
        term.paste = wrappedPaste
    }

    syncTerminalReadOnlyLock(term, isLocked())

    return () => {
        if (term.sendInput === wrappedSendInput) {
            term.sendInput = origSendInput
        }
        if (origPaste && wrappedPaste && term.paste === wrappedPaste) {
            term.paste = origPaste
        }
        syncTerminalReadOnlyLock(term, false)
    }
}

/** Prevents user-initiated `closeTab(tab, true)` (`×`, middle-click, `Cmd+W`) while AI owns the space. */
export function guardTopTabUserClose (tab: ClosableTabLike, isLocked: () => boolean): () => void {
    const origCanClose = typeof tab.canClose === 'function' ? tab.canClose : null
    if (!origCanClose) {
        return () => undefined
    }
    const wrappedCanClose = function (this: ClosableTabLike): Promise<boolean> {
        if (isLocked()) {
            return Promise.resolve(false)
        }
        return origCanClose.call(this)
    }
    tab.canClose = wrappedCanClose
    return () => {
        if (tab.canClose === wrappedCanClose) {
            tab.canClose = origCanClose
        }
    }
}

export interface KeyModifierState {
    ctrlKey?: boolean
    metaKey?: boolean
    altKey?: boolean
}

const AI_LOCK_ALLOWED_CONTROL_SELECTOR = '.ts-agent-bar, .ts-approval-stack, .ts-rail, .ts-top-anchor'

/** Allows only app-quit (`Meta+Q`) and keyboard activation on overlay chrome controls while AI mode is active. */
export function shouldAllowKeyInAiLockedView (
    target: { closest?: (selector: string) => unknown } | null | undefined,
    key: string,
    modifiers: KeyModifierState,
): boolean {
    if (modifiers.metaKey && !modifiers.ctrlKey && !modifiers.altKey && key.toLowerCase() === 'q') {
        return true
    }
    if (modifiers.ctrlKey || modifiers.metaKey || modifiers.altKey) {
        return false
    }
    if (key !== 'Tab' && key !== 'Enter' && key !== ' ') {
        return false
    }
    return Boolean(target && typeof target.closest === 'function' && target.closest(AI_LOCK_ALLOWED_CONTROL_SELECTOR))
}

/**
 * Prevents MCP agents from downgrading a global or per-space `approve` policy to `auto` via `space_create`.
 */
export function resolveAgentRequestedApprovalOverride (
    globalMode: ApprovalMode,
    requestedMode: ApprovalMode | null | undefined,
    existingOverride: ApprovalMode | null = null,
): ApprovalMode | null {
    if (!requestedMode) {
        return null
    }
    const currentEffective: ApprovalMode = existingOverride ?? globalMode
    if (currentEffective === 'approve' && requestedMode === 'auto') {
        return null
    }
    return requestedMode
}

export type MandatoryApprovalContext =
    | {
        action: 'tab_adopt'
        tabOrigin: TabOrigin
        sourceSpaceKind?: SpaceKind
        sourceSpaceOwnership?: SpaceOwnership
    }
    | { action: 'space_take_over', spaceOwnership: SpaceOwnership }
    | { action: 'space_select', activeSpaceId: string, targetSpaceId: string }
    | { action: 'tab_select', focusWindow: boolean, activeSpaceId: string, targetSpaceId: string }

/**
 * Operations that seize a user-owned tab, reclaim a user-controlled space, or switch the user's visible space
 * always require explicit Tabby approval regardless of `auto` approval mode.
 */
export function requiresMandatoryUserApproval (ctx: MandatoryApprovalContext): boolean {
    switch (ctx.action) {
        case 'tab_adopt':
            return ctx.tabOrigin === 'user'
                || ctx.sourceSpaceKind === 'user'
                || ctx.sourceSpaceOwnership === 'user'
                || ctx.sourceSpaceOwnership === 'agentDelegatedToUser'
        case 'space_take_over':
            return ctx.spaceOwnership === 'user'
        case 'space_select':
            return ctx.activeSpaceId !== ctx.targetSpaceId
        case 'tab_select':
            return ctx.focusWindow && ctx.activeSpaceId !== ctx.targetSpaceId
    }
}

export interface OrderedSpaceTabEntry {
    tabId: string
    spaceId: string
}

export interface SpaceBoundTabSelectionInput {
    activeSpaceId: string
    activeSpaceLastTabId: string | null
    previousTabIdInActiveSpace: string | null
    candidateTabId: string | null
    orderedTabs: ReadonlyArray<OrderedSpaceTabEntry>
    allowCycle?: boolean
}

export interface SpaceBoundTabSelectionResult {
    keepSpaceId: string
    redirectToTabId: string | null
}

/**
 * Keeps Tabby's global `app.tabs` selection confined to `activeSpaceId` when tabs close, cycle (`Ctrl+Tab`),
 * get adopted into an Agent Space, or restore after background tab creation.
 */
export function resolveSpaceBoundTabSelection (
    input: SpaceBoundTabSelectionInput,
): SpaceBoundTabSelectionResult {
    const {
        activeSpaceId,
        activeSpaceLastTabId,
        previousTabIdInActiveSpace,
        candidateTabId,
        orderedTabs,
        allowCycle = true,
    } = input

    const tabsInActive = orderedTabs.filter(t => t.spaceId === activeSpaceId)
    if (tabsInActive.length === 0) {
        return { keepSpaceId: activeSpaceId, redirectToTabId: null }
    }
    if (candidateTabId !== null && tabsInActive.some(t => t.tabId === candidateTabId)) {
        return { keepSpaceId: activeSpaceId, redirectToTabId: null }
    }

    if (
        allowCycle
        && previousTabIdInActiveSpace !== null
        && candidateTabId !== null
        && tabsInActive.some(t => t.tabId === previousTabIdInActiveSpace)
    ) {
        const prevIdx = orderedTabs.findIndex(t => t.tabId === previousTabIdInActiveSpace)
        const candIdx = orderedTabs.findIndex(t => t.tabId === candidateTabId)
        if (prevIdx >= 0 && candIdx >= 0 && orderedTabs.length > 1) {
            const isBackward = candIdx === prevIdx - 1 || (prevIdx === 0 && candIdx === orderedTabs.length - 1)
            const step = isBackward ? -1 : 1
            const len = orderedTabs.length
            for (let offset = 0; offset < len; offset++) {
                const idx = (candIdx + offset * step + len * 2) % len
                if (orderedTabs[idx].spaceId === activeSpaceId) {
                    return { keepSpaceId: activeSpaceId, redirectToTabId: orderedTabs[idx].tabId }
                }
            }
        }
    }

    const fallback = (activeSpaceLastTabId && tabsInActive.some(t => t.tabId === activeSpaceLastTabId))
        ? activeSpaceLastTabId
        : tabsInActive[tabsInActive.length - 1].tabId
    return { keepSpaceId: activeSpaceId, redirectToTabId: fallback }
}
