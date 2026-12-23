import { SpaceError } from '../types'
import { SpaceManager } from './spaceManager'

export interface TabTargetState {
    tabId: string
    paneRef: string | null
    fingerprint: string
}

export interface ReferenceMonitorTicket {
    readonly action: string
    readonly spaceId: string
    readonly requireAgentOwnership: boolean
    readonly expectedControlEpoch: number
    readonly expectedTabId: string | null
    readonly requestedTabRef: string | null
    readonly expectedSourceSpaceId: string | null
    readonly expectedPaneRef: string | null
    readonly expectedTargetFingerprint: string | null
}

/** Builds a canonical target fingerprint for SSH/profile identity verification across approval windows. */
export function buildTargetFingerprint (info: {
    profileId?: string | null
    sshHost?: string | null
    sshUser?: string | null
    sshPort?: number | null
}): string {
    const profileId = (info.profileId ?? '').trim()
    const host = (info.sshHost ?? '').trim().toLowerCase()
    const user = (info.sshUser ?? '').trim()
    const port = typeof info.sshPort === 'number' && Number.isFinite(info.sshPort) ? String(info.sshPort) : ''
    return JSON.stringify([profileId, host, user, port])
}

/** Builds a canonical fingerprint covering every pane in a single or split tab (ordered). */
export function buildMultiPaneFingerprint (
    panes: ReadonlyArray<{
        paneRef?: string | null
        profileId?: string | null
        sshHost?: string | null
        sshUser?: string | null
        sshPort?: number | null
    }>,
): string {
    return JSON.stringify(panes.map(p => [p.paneRef ?? '', buildTargetFingerprint(p)]))
}

/**
 * AI-independent reference monitor enforcing monotonic controlEpoch fencing,
 * TOCTOU target verification across async approval gaps, and deadlock-free per-resource locks.
 */
export class ReferenceMonitor {
    private readonly lockChains = new Map<string, Promise<void>>()

    issueSpaceTicket (
        spaceManager: SpaceManager,
        params: {
            action: string
            spaceId: string
            requireAgentOwnership: boolean
        },
    ): ReferenceMonitorTicket {
        const space = params.requireAgentOwnership
            ? spaceManager.assertAgentControl(params.spaceId)
            : spaceManager.getSpace(params.spaceId)
        if (!space) {
            throw new SpaceError('SPACE_NOT_FOUND', `Space '${params.spaceId}' not found`, { spaceId: params.spaceId })
        }
        return {
            action: params.action,
            spaceId: space.id,
            requireAgentOwnership: params.requireAgentOwnership,
            expectedControlEpoch: space.controlEpoch,
            expectedTabId: null,
            requestedTabRef: null,
            expectedSourceSpaceId: null,
            expectedPaneRef: null,
            expectedTargetFingerprint: null,
        }
    }

    issueTabTicket (
        spaceManager: SpaceManager,
        params: {
            action: string
            spaceId: string
            requestedTabRef: string
            resolveTarget: (tabId: string) => TabTargetState
        },
    ): ReferenceMonitorTicket {
        const space = spaceManager.assertAgentControl(params.spaceId)
        const tab = spaceManager.resolveTabInSpace(space.id, params.requestedTabRef)
        const target = params.resolveTarget(tab.tabId)
        return {
            action: params.action,
            spaceId: space.id,
            requireAgentOwnership: true,
            expectedControlEpoch: space.controlEpoch,
            expectedTabId: tab.tabId,
            requestedTabRef: params.requestedTabRef.trim(),
            expectedSourceSpaceId: space.id,
            expectedPaneRef: target.paneRef,
            expectedTargetFingerprint: target.fingerprint,
        }
    }

    issueAdoptTicket (
        spaceManager: SpaceManager,
        params: {
            spaceId: string
            tabId: string
            fingerprint: string
        },
    ): ReferenceMonitorTicket {
        const space = spaceManager.assertAgentControl(params.spaceId)
        const tab = spaceManager.getTab(params.tabId)
        if (!tab) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${params.tabId}' not found`, { tabId: params.tabId })
        }
        return {
            action: 'tab_adopt',
            spaceId: space.id,
            requireAgentOwnership: true,
            expectedControlEpoch: space.controlEpoch,
            expectedTabId: tab.tabId,
            requestedTabRef: null,
            expectedSourceSpaceId: tab.spaceId,
            expectedPaneRef: null,
            expectedTargetFingerprint: params.fingerprint,
        }
    }

    verifyCommit (
        spaceManager: SpaceManager,
        ticket: ReferenceMonitorTicket,
        inspectLiveTarget?: (tabId: string) => TabTargetState,
    ): void {
        const space = ticket.requireAgentOwnership
            ? spaceManager.assertAgentControl(ticket.spaceId)
            : spaceManager.getSpace(ticket.spaceId)
        if (!space) {
            throw new SpaceError('SPACE_NOT_FOUND', `Space '${ticket.spaceId}' no longer exists`, { spaceId: ticket.spaceId })
        }
        if (space.controlEpoch !== ticket.expectedControlEpoch) {
            throw new SpaceError(
                'STATE_CHANGED',
                `Space '${space.name}' control state changed during ${ticket.action}; aborting stale commit`,
                {
                    spaceId: space.id,
                    action: ticket.action,
                    expectedControlEpoch: ticket.expectedControlEpoch,
                    actualControlEpoch: space.controlEpoch,
                },
            )
        }

        if (ticket.expectedTabId === null) {
            return
        }

        const liveTab = spaceManager.getTab(ticket.expectedTabId)
        if (!liveTab) {
            throw new SpaceError(
                'TAB_NOT_FOUND',
                `Tab '${ticket.expectedTabId}' no longer exists`,
                { tabId: ticket.expectedTabId, action: ticket.action },
            )
        }

        if (ticket.action === 'tab_adopt') {
            if (ticket.expectedSourceSpaceId !== null && liveTab.spaceId !== ticket.expectedSourceSpaceId) {
                throw new SpaceError(
                    'STATE_CHANGED',
                    `Tab '${ticket.expectedTabId}' moved spaces during tab_adopt; aborting stale commit`,
                    {
                        tabId: ticket.expectedTabId,
                        expectedSourceSpaceId: ticket.expectedSourceSpaceId,
                        actualSourceSpaceId: liveTab.spaceId,
                    },
                )
            }
        } else {
            if (liveTab.spaceId !== ticket.spaceId) {
                throw new SpaceError(
                    'STATE_CHANGED',
                    `Tab '${ticket.expectedTabId}' left space '${ticket.spaceId}' during ${ticket.action}`,
                    {
                        tabId: ticket.expectedTabId,
                        expectedSpaceId: ticket.spaceId,
                        actualSpaceId: liveTab.spaceId,
                    },
                )
            }
            if (ticket.requestedTabRef !== null) {
                let resolvedRefId: string
                try {
                    resolvedRefId = spaceManager.resolveTabInSpace(ticket.spaceId, ticket.requestedTabRef).tabId
                } catch {
                    throw new SpaceError(
                        'STATE_CHANGED',
                        `Tab reference '${ticket.requestedTabRef}' changed during ${ticket.action}; aborting stale commit`,
                        {
                            spaceId: ticket.spaceId,
                            requestedTabRef: ticket.requestedTabRef,
                            expectedTabId: ticket.expectedTabId,
                        },
                    )
                }
                if (resolvedRefId !== ticket.expectedTabId) {
                    throw new SpaceError(
                        'STATE_CHANGED',
                        `Tab reference '${ticket.requestedTabRef}' was rebound during ${ticket.action}; aborting stale commit`,
                        {
                            spaceId: ticket.spaceId,
                            requestedTabRef: ticket.requestedTabRef,
                            expectedTabId: ticket.expectedTabId,
                            actualTabId: resolvedRefId,
                        },
                    )
                }
            }
        }

        if (!inspectLiveTarget) {
            return
        }
        const liveTarget = inspectLiveTarget(ticket.expectedTabId)
        if (liveTarget.tabId !== ticket.expectedTabId) {
            throw new SpaceError(
                'STATE_CHANGED',
                `Target tab identity changed during ${ticket.action}; aborting stale commit`,
                {
                    expectedTabId: ticket.expectedTabId,
                    actualTabId: liveTarget.tabId,
                },
            )
        }
        if (ticket.expectedPaneRef !== null && liveTarget.paneRef !== ticket.expectedPaneRef) {
            throw new SpaceError(
                'STATE_CHANGED',
                `Target pane changed during ${ticket.action}; aborting stale commit`,
                {
                    tabId: ticket.expectedTabId,
                    expectedPaneRef: ticket.expectedPaneRef,
                    actualPaneRef: liveTarget.paneRef,
                },
            )
        }
        if (ticket.expectedTargetFingerprint !== null && liveTarget.fingerprint !== ticket.expectedTargetFingerprint) {
            throw new SpaceError(
                'STATE_CHANGED',
                `Target session identity changed during ${ticket.action}; aborting stale commit`,
                {
                    tabId: ticket.expectedTabId,
                    action: ticket.action,
                },
            )
        }
    }

    /** Acquires sorted, deduplicated async mutexes and returns an idempotent release function. */
    async acquireLocks (keys: readonly string[]): Promise<() => void> {
        const sortedKeys = Array.from(new Set(keys.filter(Boolean))).sort()
        const releases: Array<() => void> = []
        try {
            for (const key of sortedKeys) {
                releases.push(await this.acquireLock(key))
            }
        } catch (err) {
            for (let i = releases.length - 1; i >= 0; i--) {
                releases[i]()
            }
            throw err
        }
        let released = false
        return () => {
            if (released) {
                return
            }
            released = true
            for (let i = releases.length - 1; i >= 0; i--) {
                releases[i]()
            }
        }
    }

    /** Acquires sorted, deduplicated async mutexes to serialize conflicting mutations without deadlocks. */
    async withLocks<T> (keys: readonly string[], fn: () => Promise<T>): Promise<T> {
        const release = await this.acquireLocks(keys)
        try {
            return await fn()
        } finally {
            release()
        }
    }

    getActiveLockCount (): number {
        return this.lockChains.size
    }

    private async acquireLock (key: string): Promise<() => void> {
        const previous = this.lockChains.get(key) ?? Promise.resolve()
        let releaseGate!: () => void
        const current = new Promise<void>((resolve) => {
            releaseGate = resolve
        })
        const tail = previous.then(() => current, () => current)
        this.lockChains.set(key, tail)

        await previous
        let released = false
        return () => {
            if (released) {
                return
            }
            released = true
            releaseGate()
            if (this.lockChains.get(key) === tail) {
                this.lockChains.delete(key)
            }
        }
    }
}
