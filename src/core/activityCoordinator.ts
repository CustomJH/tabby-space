import { SpaceActivity } from '../types'

export interface ActivityCoordinatorOptions {
    holdMs?: number
    setTimer?: (fn: () => void, delayMs: number) => ReturnType<typeof setTimeout>
    clearTimer?: (handle: ReturnType<typeof setTimeout>) => void
}

interface ActiveOpEntry {
    token: number
    tool: string
    summary: string
}

interface SpaceActivitySlot {
    ops: ActiveOpEntry[]
    releaseTimer: ReturnType<typeof setTimeout> | null
}

const DEFAULT_ACTIVITY_HOLD_MS = 550

/**
 * Reference-counts concurrent agent tool runs per space and holds `busy=true` briefly
 * across back-to-back calls so sidebar indicators stay steady instead of blinking.
 */
export class AgentActivityCoordinator {
    private readonly slots = new Map<string, SpaceActivitySlot>()
    private readonly holdMs: number
    private readonly setTimer: (fn: () => void, delayMs: number) => ReturnType<typeof setTimeout>
    private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void
    private nextToken = 1
    private disposed = false

    constructor (
        private readonly applyActivity: (spaceId: string, patch: Partial<SpaceActivity>) => void,
        options: ActivityCoordinatorOptions = {},
    ) {
        const rawHold = options.holdMs
        this.holdMs = typeof rawHold === 'number' && Number.isFinite(rawHold)
            ? Math.max(0, rawHold)
            : DEFAULT_ACTIVITY_HOLD_MS
        this.setTimer = options.setTimer ?? ((fn, delayMs) => setTimeout(fn, delayMs))
        this.clearTimer = options.clearTimer ?? (handle => clearTimeout(handle))
    }

    async run<T> (spaceId: string, tool: string, summary: string, fn: () => Promise<T>): Promise<T> {
        if (this.disposed) {
            return fn()
        }
        const token = this.begin(spaceId, tool, summary)
        try {
            return await fn()
        } finally {
            this.end(spaceId, token)
        }
    }

    clearSpace (spaceId: string): void {
        const slot = this.slots.get(spaceId)
        if (!slot) {
            return
        }
        if (slot.releaseTimer !== null) {
            this.clearTimer(slot.releaseTimer)
            slot.releaseTimer = null
        }
        slot.ops.length = 0
        this.slots.delete(spaceId)
        if (!this.disposed) {
            this.applyActivity(spaceId, { busy: false, tool: null, summary: null })
        }
    }

    dispose (): void {
        this.disposed = true
        for (const slot of this.slots.values()) {
            if (slot.releaseTimer !== null) {
                this.clearTimer(slot.releaseTimer)
                slot.releaseTimer = null
            }
        }
        this.slots.clear()
    }

    private begin (spaceId: string, tool: string, summary: string): number {
        let slot = this.slots.get(spaceId)
        if (!slot) {
            slot = { ops: [], releaseTimer: null }
            this.slots.set(spaceId, slot)
        }
        if (slot.releaseTimer !== null) {
            this.clearTimer(slot.releaseTimer)
            slot.releaseTimer = null
        }
        const token = this.nextToken++
        slot.ops.push({ token, tool, summary })
        this.applyActivity(spaceId, { busy: true, tool, summary })
        return token
    }

    private end (spaceId: string, token: number): void {
        if (this.disposed) {
            return
        }
        const slot = this.slots.get(spaceId)
        if (!slot) {
            return
        }
        const idx = slot.ops.findIndex(entry => entry.token === token)
        if (idx < 0) {
            // Stale completion from an op cancelled by clearSpace() before a newer slot began.
            return
        }
        slot.ops.splice(idx, 1)
        if (slot.ops.length > 0) {
            const current = slot.ops[slot.ops.length - 1]
            this.applyActivity(spaceId, { busy: true, tool: current.tool, summary: current.summary })
            return
        }
        if (this.holdMs <= 0) {
            this.slots.delete(spaceId)
            this.applyActivity(spaceId, { busy: false, tool: null, summary: null })
            return
        }
        if (slot.releaseTimer !== null) {
            this.clearTimer(slot.releaseTimer)
        }
        slot.releaseTimer = this.setTimer(() => {
            const live = this.slots.get(spaceId)
            if (!live || live.ops.length > 0 || this.disposed) {
                return
            }
            live.releaseTimer = null
            this.slots.delete(spaceId)
            this.applyActivity(spaceId, { busy: false, tool: null, summary: null })
        }, this.holdMs)
    }
}

export interface TabLikeForFocusPulse {
    topmostParent?: TabLikeForFocusPulse | null
    parent?: TabLikeForFocusPulse | null
    emitFocused?: () => void
    emitBlurred?: () => void
}

export interface FocusableDomLike {
    isConnected?: boolean
    focus?: (options?: { preventScroll?: boolean }) => void
}

interface SelectTabGuardSlot {
    originalSelectTab: (tab: any) => void
    policies: Set<(candidate: unknown) => boolean>
}

const activeSelectTabGuards = new WeakMap<object, SelectTabGuardSlot>()

/**
 * Runs a Tabby tab-creation callback while blocking `app.selectTab` from hijacking
 * the user's active tab when opening into a background Agent Space, then pulses
 * `emitFocused`/`emitBlurred` on the background tab and restores user DOM focus.
 */
export async function runWithoutStealingTabSelection<TTab extends TabLikeForFocusPulse> (params: {
    app: {
        readonly activeTab: unknown
        selectTab: (tab: any) => void
    }
    isBackgroundSpace: boolean
    openFn: () => Promise<TTab | null>
    canSelectDuringOpen?: (candidate: unknown) => boolean
    getActiveElement?: () => FocusableDomLike | null
    afterOpenTick?: () => void
}): Promise<TTab | null> {
    if (!params.isBackgroundSpace) {
        return params.openFn()
    }

    const readActiveEl = params.getActiveElement ?? (() => (
        typeof document !== 'undefined' ? (document.activeElement as FocusableDomLike | null) : null
    ))
    const prevFocusedEl = readActiveEl()
    const prevActiveTab = params.app.activeTab
    const policy = (candidate: unknown): boolean => (
        candidate === prevActiveTab || Boolean(params.canSelectDuringOpen?.(candidate))
    )

    let guard = activeSelectTabGuards.get(params.app)
    if (!guard) {
        const originalSelectTab = params.app.selectTab
        const policies = new Set<(candidate: unknown) => boolean>()
        guard = { originalSelectTab, policies }
        activeSelectTabGuards.set(params.app, guard)
        params.app.selectTab = function guardedSelectTab (candidate: unknown): void {
            for (const check of policies) {
                if (!check(candidate)) {
                    return
                }
            }
            originalSelectTab.call(params.app, candidate)
        }
    }
    guard.policies.add(policy)

    let opened: TTab | null = null
    try {
        opened = await params.openFn()
    } finally {
        guard.policies.delete(policy)
        if (guard.policies.size === 0) {
            params.app.selectTab = guard.originalSelectTab
            activeSelectTabGuards.delete(params.app)
        }
        restoreFocusIfStolen(prevFocusedEl, readActiveEl)
    }

    if (opened) {
        const pulseTarget = opened.topmostParent ?? opened.parent ?? opened
        pulseTarget.emitFocused?.()
        pulseTarget.emitBlurred?.()
        params.afterOpenTick?.()
        restoreFocusIfStolen(prevFocusedEl, readActiveEl)
    }

    return opened
}

export function restoreFocusIfStolen (
    prevFocusedEl: FocusableDomLike | null,
    readActiveEl: () => FocusableDomLike | null,
): void {
    if (!prevFocusedEl || prevFocusedEl.isConnected === false || typeof prevFocusedEl.focus !== 'function') {
        return
    }
    const current = readActiveEl()
    if (current !== prevFocusedEl) {
        try {
            prevFocusedEl.focus({ preventScroll: true })
        } catch {
            // Ignore focus restoration errors on non-focusable host elements.
        }
    }
}
