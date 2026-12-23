import {
    ApprovalMode,
    DEFAULT_USER_SPACE_ID,
    PersistedUserSpace,
    SPACE_COLOR_PALETTE,
    SpaceActivity,
    SpaceError,
    SpaceRecord,
    SpaceTabRecord,
    TabOrigin,
} from '../types'

export interface SpaceSnapshot {
    activeSpaceId: string
    spaces: SpaceRecord[]
    tabs: SpaceTabRecord[]
}

export interface FinishSpaceResult {
    spaceId: string
    closedTabIds: string[]
    keptTabIds: string[]
    protectedUserTabIds: string[]
    spaceClosed: boolean
}

type StateListener = (snapshot: SpaceSnapshot) => void

export class SpaceManager {
    private spaces = new Map<string, SpaceRecord>()
    private spaceOrder: string[] = []
    private tabs = new Map<string, SpaceTabRecord>()
    private activeSpaceId: string = DEFAULT_USER_SPACE_ID
    private listeners = new Set<StateListener>()
    private agentSpaceSeq = 0
    private userSpaceSeq = 0
    private tabLabelSeqBySpace = new Map<string, number>()

    constructor (initialUserSpaces?: PersistedUserSpace[]) {
        this.loadUserSpaces(initialUserSpaces)
    }

    subscribe (listener: StateListener): () => void {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    getSnapshot (): SpaceSnapshot {
        return {
            activeSpaceId: this.activeSpaceId,
            spaces: this.spaceOrder
                .map(id => this.spaces.get(id))
                .filter((s): s is SpaceRecord => Boolean(s))
                .map(s => ({ ...s, activity: { ...s.activity } })),
            tabs: Array.from(this.tabs.values()).map(t => ({ ...t })),
        }
    }

    loadUserSpaces (persisted?: PersistedUserSpace[]): void {
        const list = Array.isArray(persisted) && persisted.length > 0
            ? persisted
            : [{ id: DEFAULT_USER_SPACE_ID, name: 'Main', color: SPACE_COLOR_PALETTE[0], icon: 'M' }]

        const hasDefault = list.some(s => s.id === DEFAULT_USER_SPACE_ID)
        const normalized: PersistedUserSpace[] = hasDefault
            ? list
            : [{ id: DEFAULT_USER_SPACE_ID, name: 'Main', color: SPACE_COLOR_PALETTE[0], icon: 'M' }, ...list]

        for (const item of normalized) {
            if (!item.id || !item.name) {
                continue
            }
            const existing = this.spaces.get(item.id)
            if (existing) {
                existing.name = item.name.trim() || existing.name
                existing.color = item.color || existing.color
                existing.icon = item.icon || this.deriveIcon(existing.name)
                continue
            }
            const record: SpaceRecord = {
                id: item.id,
                name: item.name.trim(),
                kind: 'user',
                color: item.color || SPACE_COLOR_PALETTE[0],
                icon: item.icon || this.deriveIcon(item.name),
                ownership: 'user',
                controlEpoch: 1,
                handOffReason: null,
                approvalOverride: null,
                activity: this.idleActivity(),
                createdAt: Date.now(),
                lastActiveTabId: null,
            }
            this.spaces.set(record.id, record)
            this.spaceOrder.push(record.id)
        }

        if (!this.spaces.has(this.activeSpaceId)) {
            this.activeSpaceId = DEFAULT_USER_SPACE_ID
        }
        this.emit()
    }

    exportUserSpaces (): PersistedUserSpace[] {
        return this.spaceOrder
            .map(id => this.spaces.get(id))
            .filter((s): s is SpaceRecord => Boolean(s && s.kind === 'user'))
            .map(s => ({
                id: s.id,
                name: s.name,
                color: s.color,
                icon: s.icon,
            }))
    }

    getActiveSpaceId (): string {
        return this.activeSpaceId
    }

    getActiveSpace (): SpaceRecord {
        return this.requireSpace(this.activeSpaceId)
    }

    getSpace (spaceId: string): SpaceRecord | undefined {
        return this.spaces.get(spaceId)
    }

    listSpaces (): SpaceRecord[] {
        return this.spaceOrder
            .map(id => this.spaces.get(id))
            .filter((s): s is SpaceRecord => Boolean(s))
    }

    findAgentSpaceByName (name: string): SpaceRecord | undefined {
        const target = name.trim().toLowerCase()
        return this.listSpaces().find(s => s.kind === 'agent' && s.name.trim().toLowerCase() === target)
    }

    createAutoUserSpace (): SpaceRecord {
        const userSpaces = this.listSpaces().filter(s => s.kind === 'user')
        const existingNames = new Set(userSpaces.map(s => s.name.trim().toLowerCase()))
        let num = 2
        while (existingNames.has(`space ${num}`)) {
            num++
        }
        const usedColors = new Set(userSpaces.map(s => s.color.toLowerCase()))
        const color = SPACE_COLOR_PALETTE.find(c => !usedColors.has(c.toLowerCase()))
            ?? SPACE_COLOR_PALETTE[userSpaces.length % SPACE_COLOR_PALETTE.length]
        return this.createUserSpace(`Space ${num}`, { color })
    }

    createUserSpace (name: string, options?: { color?: string, icon?: string, id?: string }): SpaceRecord {
        const cleanName = name.trim()
        if (!cleanName) {
            throw new SpaceError('INVALID_PARAMS', 'Space name must not be empty')
        }
        const id = options?.id?.trim() || `space-u${++this.userSpaceSeq}-${Date.now().toString(36)}`
        if (this.spaces.has(id)) {
            throw new SpaceError('SPACE_ALREADY_EXISTS', `Space already exists: ${id}`, { spaceId: id })
        }
        const color = options?.color || SPACE_COLOR_PALETTE[this.spaces.size % SPACE_COLOR_PALETTE.length]
        const record: SpaceRecord = {
            id,
            name: cleanName,
            kind: 'user',
            color,
            icon: options?.icon?.trim() || this.deriveIcon(cleanName),
            ownership: 'user',
            controlEpoch: 1,
            handOffReason: null,
            approvalOverride: null,
            activity: this.idleActivity(),
            createdAt: Date.now(),
            lastActiveTabId: null,
        }
        this.spaces.set(id, record)
        // Insert user spaces ahead of agent spaces so the rail stays neatly grouped.
        const firstAgentIdx = this.spaceOrder.findIndex(sid => this.spaces.get(sid)?.kind === 'agent')
        if (firstAgentIdx === -1) {
            this.spaceOrder.push(id)
        } else {
            this.spaceOrder.splice(firstAgentIdx, 0, id)
        }
        this.emit()
        return record
    }

    updateUserSpace (spaceId: string, patch: { name?: string, color?: string, icon?: string }): SpaceRecord {
        const space = this.requireSpace(spaceId)
        if (space.kind !== 'user') {
            throw new SpaceError('SPACE_PROTECTED', 'Only user spaces can be edited directly', { spaceId })
        }
        if (patch.name !== undefined) {
            const clean = patch.name.trim()
            if (!clean) {
                throw new SpaceError('INVALID_PARAMS', 'Space name must not be empty')
            }
            space.name = clean
            if (patch.icon === undefined) {
                space.icon = this.deriveIcon(clean)
            }
        }
        if (patch.color) {
            space.color = patch.color
        }
        if (patch.icon !== undefined && patch.icon.trim()) {
            space.icon = patch.icon.trim().slice(0, 2).toUpperCase()
        }
        this.emit()
        return space
    }

    deleteUserSpace (spaceId: string): { movedTabIds: string[] } {
        if (spaceId === DEFAULT_USER_SPACE_ID) {
            throw new SpaceError('SPACE_PROTECTED', 'Default Main space cannot be deleted', { spaceId })
        }
        const space = this.requireSpace(spaceId)
        if (space.kind !== 'user') {
            throw new SpaceError('SPACE_PROTECTED', 'Use finishSpace to close an agent space', { spaceId })
        }
        const movedTabIds: string[] = []
        for (const tab of this.tabs.values()) {
            if (tab.spaceId === spaceId) {
                tab.spaceId = DEFAULT_USER_SPACE_ID
                tab.label = this.nextLabel(DEFAULT_USER_SPACE_ID)
                movedTabIds.push(tab.tabId)
            }
        }
        this.spaces.delete(spaceId)
        this.spaceOrder = this.spaceOrder.filter(id => id !== spaceId)
        if (this.activeSpaceId === spaceId) {
            this.activeSpaceId = DEFAULT_USER_SPACE_ID
        }
        this.emit()
        return { movedTabIds }
    }

    createAgentSpace (name: string, options?: { color?: string, approvalOverride?: ApprovalMode | null }): SpaceRecord {
        const cleanName = name.trim()
        if (!cleanName) {
            throw new SpaceError('INVALID_PARAMS', 'Agent space goal name must not be empty')
        }
        const seq = ++this.agentSpaceSeq
        const id = `agent-${seq}`
        const color = options?.color || '#a78bfa'
        const record: SpaceRecord = {
            id,
            name: cleanName,
            kind: 'agent',
            color,
            icon: `A${seq}`,
            ownership: 'agent',
            controlEpoch: 1,
            handOffReason: null,
            approvalOverride: options?.approvalOverride ?? null,
            activity: this.idleActivity(),
            createdAt: Date.now(),
            lastActiveTabId: null,
        }
        this.spaces.set(id, record)
        this.spaceOrder.push(id)
        this.emit()
        return record
    }

    selectSpace (spaceId: string): SpaceRecord {
        const space = this.requireSpace(spaceId)
        if (this.activeSpaceId !== spaceId) {
            this.activeSpaceId = spaceId
            this.emit()
        }
        return space
    }

    setLastActiveTab (spaceId: string, tabId: string | null): void {
        const space = this.spaces.get(spaceId)
        if (!space) {
            return
        }
        if (space.lastActiveTabId !== tabId) {
            space.lastActiveTabId = tabId
        }
    }

    registerTab (tabId: string, options?: { spaceId?: string, origin?: TabOrigin, label?: string }): SpaceTabRecord {
        const existing = this.tabs.get(tabId)
        if (existing) {
            return existing
        }
        const targetSpaceId = options?.spaceId && this.spaces.has(options.spaceId)
            ? options.spaceId
            : this.resolveDefaultSpaceForOrigin(options?.origin ?? 'user')
        const origin: TabOrigin = options?.origin ?? (this.spaces.get(targetSpaceId)?.kind === 'agent' ? 'agent' : 'user')
        const rawLabel = options?.label?.trim()
        if (rawLabel && this.tabs.has(rawLabel) && rawLabel !== tabId) {
            throw new SpaceError('INVALID_PARAMS', `Tab label '${rawLabel}' conflicts with an existing tabId`, { label: rawLabel })
        }
        const label = rawLabel || this.nextLabel(targetSpaceId)
        const record: SpaceTabRecord = {
            tabId,
            spaceId: targetSpaceId,
            label,
            origin,
            adoptedFromSpaceId: null,
            createdAt: Date.now(),
        }
        this.tabs.set(tabId, record)
        const space = this.spaces.get(targetSpaceId)
        if (space) {
            space.lastActiveTabId = tabId
        }
        this.emit()
        return record
    }

    unregisterTab (tabId: string): void {
        const record = this.tabs.get(tabId)
        if (!record) {
            return
        }
        this.tabs.delete(tabId)
        const space = this.spaces.get(record.spaceId)
        if (space && space.lastActiveTabId === tabId) {
            const remaining = this.getTabsInSpace(record.spaceId)
            space.lastActiveTabId = remaining[remaining.length - 1]?.tabId ?? null
        }
        this.emit()
    }

    getTab (tabId: string): SpaceTabRecord | undefined {
        return this.tabs.get(tabId)
    }

    getTabsInSpace (spaceId: string): SpaceTabRecord[] {
        return Array.from(this.tabs.values()).filter(t => t.spaceId === spaceId)
    }

    resolveTabInSpace (spaceId: string, tabRef: string): SpaceTabRecord {
        this.requireSpace(spaceId)
        const ref = tabRef.trim()
        const inSpace = this.getTabsInSpace(spaceId)
        const match = inSpace.find(t => t.tabId === ref) ?? inSpace.find(t => t.label === ref)
        if (!match) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${tabRef}' not found in space '${spaceId}'`, { spaceId, tabRef })
        }
        return match
    }

    renameTabLabel (spaceId: string, tabRef: string, nextLabel: string): SpaceTabRecord {
        const clean = nextLabel.trim()
        if (!clean) {
            throw new SpaceError('INVALID_PARAMS', 'Tab label must not be empty')
        }
        const tab = this.resolveTabInSpace(spaceId, tabRef)
        if (this.tabs.has(clean) && clean !== tab.tabId) {
            throw new SpaceError('INVALID_PARAMS', `Tab label '${clean}' conflicts with an existing tabId`, { spaceId, label: clean })
        }
        const conflict = this.getTabsInSpace(spaceId).find(t => t.tabId !== tab.tabId && (t.label === clean || t.tabId === clean))
        if (conflict) {
            throw new SpaceError('INVALID_PARAMS', `Tab label '${clean}' is already used in space '${spaceId}'`, { spaceId, label: clean })
        }
        if (tab.label !== clean) {
            tab.label = clean
            this.emit()
        }
        return tab
    }

    moveTabToSpace (tabId: string, targetSpaceId: string): SpaceTabRecord {
        const tab = this.tabs.get(tabId)
        if (!tab) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${tabId}' is not registered`, { tabId })
        }
        const target = this.requireSpace(targetSpaceId)
        if (tab.spaceId === targetSpaceId) {
            return tab
        }
        const previousSpaceId = tab.spaceId
        if (target.kind === 'agent' && tab.origin === 'user' && !tab.adoptedFromSpaceId) {
            tab.adoptedFromSpaceId = previousSpaceId
        } else if (target.kind === 'user') {
            tab.adoptedFromSpaceId = null
        }
        tab.spaceId = targetSpaceId
        tab.label = this.nextLabel(targetSpaceId)
        target.lastActiveTabId = tabId

        const prevSpace = this.spaces.get(previousSpaceId)
        if (prevSpace && prevSpace.lastActiveTabId === tabId) {
            const remaining = this.getTabsInSpace(previousSpaceId)
            prevSpace.lastActiveTabId = remaining[remaining.length - 1]?.tabId ?? null
        }
        this.emit()
        return tab
    }

    adoptTabIntoAgentSpace (tabId: string, agentSpaceId: string, label?: string): SpaceTabRecord {
        const space = this.requireAgentSpace(agentSpaceId)
        const tab = this.tabs.get(tabId)
        if (!tab) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${tabId}' is not registered`, { tabId })
        }
        if (tab.spaceId === space.id) {
            if (label?.trim()) {
                const clean = label.trim()
                if (this.tabs.has(clean) && clean !== tab.tabId) {
                    throw new SpaceError('INVALID_PARAMS', `Tab label '${clean}' conflicts with an existing tabId`, { spaceId: space.id, label: clean })
                }
                tab.label = clean
                this.emit()
            }
            return tab
        }
        const prevSpaceId = tab.spaceId
        const prevSpace = this.spaces.get(prevSpaceId)
        if (prevSpace && prevSpace.kind === 'agent' && prevSpace.ownership === 'agent') {
            throw new SpaceError(
                'SPACE_PROTECTED',
                `Tab '${tabId}' is currently owned by another active agent space '${prevSpace.name}'`,
                { tabId, spaceId: prevSpaceId },
            )
        }
        const cleanLabel = label?.trim()
        if (cleanLabel && this.tabs.has(cleanLabel) && cleanLabel !== tab.tabId) {
            throw new SpaceError('INVALID_PARAMS', `Tab label '${cleanLabel}' conflicts with an existing tabId`, { spaceId: space.id, label: cleanLabel })
        }
        if (!tab.adoptedFromSpaceId) {
            tab.adoptedFromSpaceId = prevSpaceId
        }
        tab.spaceId = space.id
        tab.label = cleanLabel || this.nextLabel(space.id)
        space.lastActiveTabId = tabId
        if (prevSpace && prevSpace.lastActiveTabId === tabId) {
            const remaining = this.getTabsInSpace(prevSpaceId)
            prevSpace.lastActiveTabId = remaining[remaining.length - 1]?.tabId ?? null
        }
        this.emit()
        return tab
    }

    releaseTabFromAgentSpace (agentSpaceId: string, tabRef: string): SpaceTabRecord {
        this.requireAgentSpace(agentSpaceId)
        const tab = this.resolveTabInSpace(agentSpaceId, tabRef)
        const destination = tab.adoptedFromSpaceId && this.spaces.has(tab.adoptedFromSpaceId)
            ? tab.adoptedFromSpaceId
            : DEFAULT_USER_SPACE_ID
        return this.moveTabToSpace(tab.tabId, destination)
    }

    /** Enforces ego-browser ownership contract before any agent mutation or command runs. */
    assertAgentControl (spaceId: string): SpaceRecord {
        const space = this.requireSpace(spaceId)
        if (space.kind !== 'agent') {
            throw new SpaceError(
                'SPACE_NOT_AGENT',
                `Space '${spaceId}' is a user space. Create an agent space or ask the user to share a tab via tab_adopt.`,
                { spaceId, kind: space.kind },
            )
        }
        if (space.ownership === 'user') {
            throw new SpaceError(
                'SPACE_USER_TAKEN_OVER',
                `User currently holds control of space '${space.name}' (${spaceId}). Wait for the user or call space_take_over / space_claim after confirmation.`,
                { spaceId, ownership: space.ownership },
            )
        }
        if (space.ownership === 'agentDelegatedToUser') {
            throw new SpaceError(
                'SPACE_DELEGATED_TO_USER',
                `Space '${space.name}' (${spaceId}) is delegated to the user (${space.handOffReason ?? 'manual action'}). Call space_take_over once the user finishes.`,
                { spaceId, ownership: space.ownership, handOffReason: space.handOffReason },
            )
        }
        return space
    }

    handOffToUser (spaceId: string, reason: string): SpaceRecord {
        const space = this.assertAgentControl(spaceId)
        space.ownership = 'agentDelegatedToUser'
        space.controlEpoch += 1
        space.handOffReason = reason.trim() || 'Manual user action required'
        space.activity = this.idleActivity()
        this.emit()
        return space
    }

    takeControlByUser (spaceId: string): SpaceRecord {
        const space = this.requireAgentSpace(spaceId)
        space.ownership = 'user'
        space.controlEpoch += 1
        space.handOffReason = null
        space.activity = this.idleActivity()
        this.emit()
        return space
    }

    returnControlToAgent (spaceId: string): SpaceRecord {
        const space = this.requireAgentSpace(spaceId)
        space.ownership = 'agent'
        space.controlEpoch += 1
        space.handOffReason = null
        this.emit()
        return space
    }

    claimOrTakeOverByAgent (spaceId: string): SpaceRecord {
        const space = this.requireAgentSpace(spaceId)
        space.ownership = 'agent'
        space.controlEpoch += 1
        space.handOffReason = null
        this.emit()
        return space
    }

    setSpaceApprovalOverride (
        spaceId: string,
        mode: ApprovalMode | null,
        globalApprovalMode: ApprovalMode = 'auto',
    ): SpaceRecord {
        const space = this.requireSpace(spaceId)
        const prevOverride = space.approvalOverride
        const prevEffective: ApprovalMode = prevOverride ?? globalApprovalMode
        const nextEffective: ApprovalMode = mode ?? globalApprovalMode
        if ((nextEffective === 'approve' && prevEffective !== 'approve') || (mode === null && prevOverride === 'auto')) {
            space.controlEpoch += 1
        }
        space.approvalOverride = mode
        this.emit()
        return space
    }

    notifyGlobalApprovalModeChanged (prevGlobal: ApprovalMode, nextGlobal: ApprovalMode): void {
        if (prevGlobal === 'approve' || nextGlobal !== 'approve') {
            return
        }
        let changed = false
        for (const space of this.spaces.values()) {
            if (space.approvalOverride === null) {
                space.controlEpoch += 1
                changed = true
            }
        }
        if (changed) {
            this.emit()
        }
    }

    setActivity (spaceId: string, activity: Partial<SpaceActivity>): void {
        const space = this.spaces.get(spaceId)
        if (!space) {
            return
        }
        space.activity = {
            busy: activity.busy ?? space.activity.busy,
            tool: activity.tool !== undefined ? activity.tool : space.activity.tool,
            summary: activity.summary !== undefined ? activity.summary : space.activity.summary,
            updatedAt: Date.now(),
        }
        this.emit()
    }

    /**
     * Plans closure of an agent space following ego-browser semantics:
     * agent-origin tabs not in `keep` are marked to close, while user-origin tabs are protected.
     */
    planFinishAgentSpace (spaceId: string, keepRefs: string[] = []): FinishSpaceResult {
        const space = this.requireAgentSpace(spaceId)
        const keepSet = new Set(keepRefs.map(r => r.trim()).filter(Boolean))
        const inSpace = this.getTabsInSpace(spaceId)

        const closedTabIds: string[] = []
        const keptTabIds: string[] = []
        const protectedUserTabIds: string[] = []

        for (const tab of inSpace) {
            const explicitlyKept = keepSet.has(tab.label) || keepSet.has(tab.tabId)
            if (tab.origin === 'user') {
                protectedUserTabIds.push(tab.tabId)
                keptTabIds.push(tab.tabId)
            } else if (explicitlyKept) {
                keptTabIds.push(tab.tabId)
            } else {
                closedTabIds.push(tab.tabId)
            }
        }

        const spaceClosed = keptTabIds.length === 0
        if (!spaceClosed) {
            // Kept tabs remain visible under user ownership until reclaimed or closed manually.
            space.ownership = 'user'
            space.controlEpoch += 1
            space.handOffReason = null
            space.activity = this.idleActivity()
        } else {
            this.spaces.delete(spaceId)
            this.spaceOrder = this.spaceOrder.filter(id => id !== spaceId)
            if (this.activeSpaceId === spaceId) {
                this.activeSpaceId = DEFAULT_USER_SPACE_ID
            }
        }
        this.emit()

        return {
            spaceId,
            closedTabIds,
            keptTabIds,
            protectedUserTabIds,
            spaceClosed,
        }
    }

    assertCanCloseTabByAgent (spaceId: string, tabRef: string): SpaceTabRecord {
        this.assertAgentControl(spaceId)
        const tab = this.resolveTabInSpace(spaceId, tabRef)
        if (tab.origin === 'user') {
            throw new SpaceError(
                'TAB_PROTECTED_USER_ORIGIN',
                `Tab '${tab.label}' was created by the user and cannot be closed by an agent. Use tab_release to return it instead.`,
                { spaceId, tabLabel: tab.label, tabId: tab.tabId },
            )
        }
        return tab
    }

    private resolveDefaultSpaceForOrigin (origin: TabOrigin): string {
        if (origin === 'user') {
            const active = this.spaces.get(this.activeSpaceId)
            // When the user clicks "+" while viewing an agent space under user control, place it there;
            // otherwise route user-created tabs to their active user space or Main.
            if (active && (active.kind === 'user' || active.ownership !== 'agent')) {
                return active.id
            }
            return DEFAULT_USER_SPACE_ID
        }
        return this.activeSpaceId
    }

    private requireSpace (spaceId: string): SpaceRecord {
        const space = this.spaces.get(spaceId)
        if (!space) {
            throw new SpaceError('SPACE_NOT_FOUND', `Space '${spaceId}' not found`, { spaceId })
        }
        return space
    }

    private requireAgentSpace (spaceId: string): SpaceRecord {
        const space = this.requireSpace(spaceId)
        if (space.kind !== 'agent') {
            throw new SpaceError('SPACE_NOT_AGENT', `Space '${spaceId}' is not an agent space`, { spaceId })
        }
        return space
    }

    private nextLabel (spaceId: string): string {
        const next = (this.tabLabelSeqBySpace.get(spaceId) ?? 0) + 1
        this.tabLabelSeqBySpace.set(spaceId, next)
        return `t${next}`
    }

    private deriveIcon (name: string): string {
        const trimmed = name.trim()
        if (!trimmed) {
            return 'S'
        }
        const first = Array.from(trimmed)[0]
        return first.toUpperCase()
    }

    private idleActivity (): SpaceActivity {
        return {
            busy: false,
            tool: null,
            summary: null,
            updatedAt: Date.now(),
        }
    }

    private emit (): void {
        const snap = this.getSnapshot()
        for (const listener of this.listeners) {
            listener(snap)
        }
    }
}

/**
 * Filters persisted/startup user spaces according to `persistSpacesOnExit`.
 * When disabled, only the default Main space carries across Tabby restarts.
 */
export function resolvePersistedUserSpaces (
    spaces: PersistedUserSpace[] | undefined,
    persistSpacesOnExit: boolean,
): PersistedUserSpace[] {
    const fallback: PersistedUserSpace = {
        id: DEFAULT_USER_SPACE_ID,
        name: 'Main',
        color: SPACE_COLOR_PALETTE[0],
        icon: 'M',
    }
    const list = Array.isArray(spaces) && spaces.length > 0 ? spaces : [fallback]
    if (persistSpacesOnExit) {
        return list.map(s => ({ ...s }))
    }
    const defaultSpace = list.find(s => s.id === DEFAULT_USER_SPACE_ID) ?? fallback
    return [{ ...defaultSpace }]
}
