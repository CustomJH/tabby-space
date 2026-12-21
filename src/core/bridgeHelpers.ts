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

const QUICK_CONNECT_CONTROL_RE = /[\x00-\x1f\x7f]/

function isSafeQuickConnectAuthority (target: string, allowUserinfo: boolean): boolean {
    if (!target || target.startsWith('-') || /[/?#\s]/.test(target)) {
        return false
    }
    const atIdx = target.lastIndexOf('@')
    if (atIdx >= 0) {
        if (!allowUserinfo) {
            return false
        }
        const userinfo = target.slice(0, atIdx)
        const hostPart = target.slice(atIdx + 1)
        if (!userinfo || !hostPart || userinfo.startsWith('-') || hostPart.startsWith('-') || userinfo.includes(':')) {
            return false
        }
        return true
    }
    return true
}

export function parseQuickConnectQuery (raw: string): ParsedQuickConnectQuery | null {
    if (typeof raw !== 'string' || QUICK_CONNECT_CONTROL_RE.test(raw)) {
        return null
    }
    const trimmed = raw.trim()
    if (!trimmed || /\s/.test(trimmed) || trimmed.startsWith('-')) {
        return null
    }
    const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(trimmed)
    if (!schemeMatch) {
        if (!isSafeQuickConnectAuthority(trimmed, true)) {
            return null
        }
        return {
            scheme: null,
            query: trimmed,
            restrictToProviderId: null,
            excludeProviderIds: [],
            allowFallback: true,
        }
    }

    const scheme = schemeMatch[1].toLowerCase()
    const rest = schemeMatch[2].trim().replace(/\/+$/, '')
    if (!rest) {
        return null
    }

    if (scheme === 'ssh') {
        if (!isSafeQuickConnectAuthority(rest, true)) {
            return null
        }
        return {
            scheme: 'ssh',
            query: rest,
            restrictToProviderId: 'ssh',
            excludeProviderIds: [],
            allowFallback: false,
        }
    }

    // Preserve non-SSH URI schemes (e.g. telnet://, socket://) and exclude SSHProfilesService, which parses any string.
    if (!isSafeQuickConnectAuthority(rest, false)) {
        return null
    }
    return {
        scheme,
        query: `${scheme}://${rest}`,
        restrictToProviderId: null,
        excludeProviderIds: ['ssh'],
        allowFallback: false,
    }
}

export function repairQuickConnectProfile<P extends { type?: string, options?: unknown }> (profile: P): P | null {
    if (profile.type === 'ssh' && profile.options && typeof profile.options === 'object') {
        const opts = profile.options as Record<string, unknown>
        if (typeof opts.host === 'string') {
            const host = opts.host.trim()
            if (!host || host.startsWith('-') || QUICK_CONNECT_CONTROL_RE.test(host) || /\s/.test(host)) {
                return null
            }
            opts.host = host
        }
        if (typeof opts.user === 'string') {
            const user = opts.user.trim()
            if (user.startsWith('-') || QUICK_CONNECT_CONTROL_RE.test(user) || /\s/.test(user)) {
                return null
            }
            opts.user = user
        }
        if (typeof opts.port === 'number') {
            if (!Number.isFinite(opts.port)) {
                opts.port = 22
            } else if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) {
                return null
            }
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
    } else if (!parsed.scheme && !parsed.restrictToProviderId) {
        candidates.sort((a, b) => (a.id === b.id ? 0 : a.id === 'ssh' ? -1 : b.id === 'ssh' ? 1 : 0))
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

interface ParsedQuickConnectTarget {
    scheme: string | null
    user: string | null
    host: string
    port: number | null
}

function parseQuickConnectTarget (parsed: ParsedQuickConnectQuery): ParsedQuickConnectTarget | null {
    let authority = parsed.query
    if (parsed.scheme && authority.toLowerCase().startsWith(`${parsed.scheme}://`)) {
        authority = authority.slice(parsed.scheme.length + 3)
    }

    let user: string | null = null
    let hostPort = authority
    const atIdx = authority.lastIndexOf('@')
    if (atIdx >= 0) {
        user = authority.slice(0, atIdx)
        hostPort = authority.slice(atIdx + 1)
    }

    let host = hostPort
    let port: number | null = null
    if (hostPort.startsWith('[')) {
        const closeIdx = hostPort.indexOf(']')
        if (closeIdx < 0) {
            return null
        }
        host = hostPort.slice(1, closeIdx)
        const rest = hostPort.slice(closeIdx + 1)
        if (rest.startsWith(':')) {
            const portStr = rest.slice(1)
            if (!/^\d{1,5}$/.test(portStr)) {
                return null
            }
            port = Number(portStr)
            if (port < 1 || port > 65535) {
                return null
            }
        } else if (rest.length > 0) {
            return null
        }
    } else {
        const firstColon = hostPort.indexOf(':')
        const lastColon = hostPort.lastIndexOf(':')
        if (firstColon >= 0 && firstColon === lastColon) {
            const portStr = hostPort.slice(lastColon + 1)
            if (!/^\d{1,5}$/.test(portStr)) {
                return null
            }
            host = hostPort.slice(0, lastColon)
            port = Number(portStr)
            if (port < 1 || port > 65535) {
                return null
            }
        }
    }

    if (!host) {
        return null
    }
    return { scheme: parsed.scheme, user, host, port }
}

/** Matches a quick-connect query against saved user profiles so registered hosts do not trigger ad-hoc approval. */
export function matchSavedProfileForQuickConnect<P extends { id?: string, name?: string, type?: string, options?: unknown }> (
    rawQuery: string,
    savedProfiles: ReadonlyArray<P>,
): P | null {
    const parsed = parseQuickConnectQuery(rawQuery)
    if (!parsed) {
        return null
    }
    const target = parseQuickConnectTarget(parsed)
    if (!target) {
        return null
    }

    const requiredType = target.scheme ?? 'ssh'
    const hostLower = target.host.toLowerCase()
    const rawLower = rawQuery.trim().toLowerCase()
    let firstMatch: P | null = null

    for (const profile of savedProfiles) {
        if (profile.type?.toLowerCase() !== requiredType) {
            continue
        }
        const opts = (profile.options && typeof profile.options === 'object')
            ? profile.options as Record<string, unknown>
            : {}
        const optHost = typeof opts.host === 'string' ? opts.host.trim().toLowerCase() : ''
        const profileName = typeof profile.name === 'string' ? profile.name.trim().toLowerCase() : ''
        const hostMatches = optHost === hostLower || (!target.user && target.port === null && !target.scheme && profileName === hostLower)
        if (!hostMatches) {
            continue
        }
        if (target.user !== null) {
            const optUser = typeof opts.user === 'string' ? opts.user : ''
            if (optUser !== target.user) {
                continue
            }
        }
        if (target.port !== null) {
            const defaultPort = requiredType === 'ssh' ? 22 : (requiredType === 'telnet' ? 23 : null)
            const optPort = typeof opts.port === 'number' ? opts.port : defaultPort
            if (optPort === null || optPort !== target.port) {
                continue
            }
        }
        if (!target.user && profileName === rawLower) {
            return profile
        }
        if (!firstMatch) {
            firstMatch = profile
        }
    }

    return firstMatch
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

const AI_LOCK_ALLOWED_CONTROL_SELECTOR = '.ts-agent-bar, .ts-approval-stack, .ts-rail, .ts-top-anchor, .ts-agent-hud, .ts-timeline-drawer'
const OVERLAY_INPUT_SELECTOR = '.ts-timeline-drawer'

/** True when an event target lives inside an interactive overlay drawer that owns its own input handling. */
export function isInsideInteractiveOverlayInput (
    target: { closest?: (selector: string) => unknown } | null | undefined,
): boolean {
    return Boolean(target && typeof target.closest === 'function' && target.closest(OVERLAY_INPUT_SELECTOR))
}

const OVERLAY_TEXT_INPUT_SELECTOR = '.ts-timeline-drawer input, .ts-timeline-drawer select, .ts-timeline-drawer textarea'

/** Allows app-quit (`Meta+Q`), closing the drawer (`Escape`), drawer text/copy, and overlay chrome activation while AI mode is active. */
export function shouldAllowKeyInAiLockedView (
    target: { closest?: (selector: string) => unknown } | null | undefined,
    key: string,
    modifiers: KeyModifierState,
    options?: { timelineOpen?: boolean },
): boolean {
    const lower = key.toLowerCase()
    if (modifiers.metaKey && !modifiers.ctrlKey && !modifiers.altKey && lower === 'q') {
        return true
    }
    if (options?.timelineOpen && key === 'Escape' && !modifiers.ctrlKey && !modifiers.metaKey && !modifiers.altKey) {
        return true
    }
    const inDrawer = isInsideInteractiveOverlayInput(target)
    if (inDrawer) {
        if (key === 'Escape' && !modifiers.ctrlKey && !modifiers.metaKey && !modifiers.altKey) {
            return true
        }
        const isCopyOrSelect = (modifiers.metaKey || modifiers.ctrlKey)
            && !modifiers.altKey
            && (lower === 'c' || lower === 'a')
        if (isCopyOrSelect) {
            return true
        }
        const inTextInput = Boolean(target && typeof target.closest === 'function' && target.closest(OVERLAY_TEXT_INPUT_SELECTOR))
        if (inTextInput) {
            // Allow plain typing/editing/navigation and clipboard paste/cut inside drawer inputs, while blocking app shortcuts.
            if (modifiers.metaKey || modifiers.ctrlKey) {
                return !modifiers.altKey && (lower === 'v' || lower === 'x' || lower === 'z')
            }
            return true
        }
        if (modifiers.ctrlKey || modifiers.metaKey || modifiers.altKey) {
            return false
        }
        return key === 'Tab'
            || key === 'Enter'
            || key === ' '
            || key === 'ArrowUp'
            || key === 'ArrowDown'
            || key === 'PageUp'
            || key === 'PageDown'
            || key === 'Home'
            || key === 'End'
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
    | { action: 'quick_connect', matchesSavedProfile?: boolean }
    | { action: 'sftp_guardrail', sensitivePath?: boolean, dangerousChmod?: boolean }

/**
 * Operations that seize a user-owned tab, reclaim a user-controlled space, switch the user's visible space,
 * open an unregistered quick-connect host, or touch sensitive SFTP paths / dangerous chmod bits always require
 * explicit Tabby approval regardless of `auto` approval mode.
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
        case 'quick_connect':
            return !ctx.matchesSavedProfile
        case 'sftp_guardrail':
            return Boolean(ctx.sensitivePath || ctx.dangerousChmod)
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
