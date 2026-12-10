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
