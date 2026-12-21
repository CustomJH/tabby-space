import { TabbySpaceBridge } from '../adapters/tabbyBridge'
import {
    collectProfileGroups,
    filterProfiles,
    flattenVisibleGroupedProfiles,
    formatProfileTarget,
    groupFilterKey,
    groupProfilesIntoSections,
    isSameGroupFilter,
    normalizeProfileGroup,
    ProfileFilterKind,
    ProfileGroupFilter,
    ProfileGroupSection,
    ProfileViewMode,
    sortProfiles,
} from '../core/profileGrouping'
import { SpaceSnapshot } from '../core/spaceManager'
import { McpServerStatus } from '../mcp/httpServer'
import { ProfileSummary, SpaceRecord } from '../types'
import { createSearchSvg, createSpacesGridSvg, wrapSvgIcon } from './icons'

export interface SpaceHomeCallbacks {
    onOpenOverview: () => void
    onCreateSpace: () => void
    onEditSpace: (space: SpaceRecord) => void
}

export class SpaceHomeController {
    private shellEl: HTMLDivElement | null = null
    private headerEl: HTMLElement | null = null
    private agentStripEl: HTMLDivElement | null = null
    private searchInputEl: HTMLInputElement | null = null
    private countEl: HTMLSpanElement | null = null
    private clearBtnEl: HTMLButtonElement | null = null
    private filterRowEl: HTMLDivElement | null = null
    private groupBarEl: HTMLDivElement | null = null
    private groupChipsEl: HTMLDivElement | null = null
    private viewToggleEl: HTMLDivElement | null = null
    private defaultBtnEl: HTMLButtonElement | null = null
    private moreBtnEl: HTMLButtonElement | null = null
    private pickerItemEl: HTMLButtonElement | null = null
    private registerAiItemEl: HTMLButtonElement | null = null
    private createItemEl: HTMLButtonElement | null = null
    private tableHeadCells: HTMLSpanElement[] = []
    private menuPopEl: HTMLDivElement | null = null
    private listEl: HTMLDivElement | null = null

    private profiles: ProfileSummary[] | null = null
    private loadFailed = false
    private loadingProfiles = false
    private visible = false
    private docListenerBound = false
    private lastSpaceId: string | null = null
    private lastLocaleKey = ''
    private query = ''
    private filterKind: ProfileFilterKind = 'all'
    private groupFilter: ProfileGroupFilter = { kind: 'all' }
    private viewMode: ProfileViewMode = 'list'
    private readonly collapsedGroups = new Set<string>()
    private focusedIndex = 0
    private visibleProfiles: ProfileSummary[] = []
    private menuOpen = false
    private aiSynced = false
    private aiSyncTimer: ReturnType<typeof setTimeout> | null = null

    private activeSpace: SpaceRecord | null = null
    private snapshot: SpaceSnapshot | null = null
    private mcpStatus: McpServerStatus | null = null

    private readonly handleDocClick = (ev: MouseEvent): void => {
        if (!this.menuOpen || !this.menuPopEl) {
            return
        }
        const target = ev.target as Node | null
        if (target && !this.menuPopEl.parentElement?.contains(target)) {
            this.setMenuOpen(false)
        }
    }

    constructor (
        private readonly bridge: TabbySpaceBridge,
        private readonly callbacks: SpaceHomeCallbacks,
    ) {}

    sync (
        container: HTMLElement,
        active: SpaceRecord,
        snapshot: SpaceSnapshot,
        mcpStatus: McpServerStatus,
    ): void {
        const spaceChanged = this.lastSpaceId !== active.id
        const becameVisible = !this.visible

        this.activeSpace = active
        this.snapshot = snapshot
        this.mcpStatus = mcpStatus
        this.visible = true
        this.lastSpaceId = active.id

        container.style.setProperty('--ts-accent', active.color)
        this.ensureShell(container)
        this.applyStaticLocale()

        if (spaceChanged) {
            this.resetSearchState()
            this.groupFilter = { kind: 'all' }
            this.setMenuOpen(false)
        }
        if (becameVisible || (this.profiles === null && !this.loadFailed)) {
            void this.refreshProfiles()
        }

        this.renderHeader()
        this.renderAgentStrip()
        this.renderFilterRow()
        this.renderGroupBar()
        this.renderProfileList()

        if (becameVisible || spaceChanged) {
            queueMicrotask(() => {
                if (this.visible && this.searchInputEl && document.activeElement !== this.searchInputEl) {
                    this.searchInputEl.focus()
                }
            })
        }
    }

    hide (container: HTMLElement): void {
        this.visible = false
        this.setMenuOpen(false)
        container.style.display = 'none'
    }

    dispose (): void {
        if (this.docListenerBound) {
            document.removeEventListener('click', this.handleDocClick)
            this.docListenerBound = false
        }
        if (this.aiSyncTimer) {
            clearTimeout(this.aiSyncTimer)
            this.aiSyncTimer = null
        }
    }

    invalidateProfiles (): void {
        this.profiles = null
        this.loadFailed = false
        if (this.visible) {
            void this.refreshProfiles()
        }
    }

    private ensureShell (container: HTMLElement): void {
        if (this.shellEl && this.shellEl.parentElement === container) {
            return
        }
        if (!this.docListenerBound) {
            document.addEventListener('click', this.handleDocClick)
            this.docListenerBound = true
        }

        const shell = document.createElement('div')
        shell.className = 'ts-home-shell'

        const header = document.createElement('header')
        header.className = 'ts-home-header'

        const agentStrip = document.createElement('div')
        agentStrip.className = 'ts-home-agent-strip'
        agentStrip.style.display = 'none'

        const toolbar = this.buildToolbar()
        const groupBar = this.buildGroupBar()
        const tableWrap = this.buildTableShell()

        shell.append(header, agentStrip, toolbar, groupBar, tableWrap)
        container.replaceChildren(shell)

        this.shellEl = shell
        this.headerEl = header
        this.agentStripEl = agentStrip
    }

    private buildToolbar (): HTMLDivElement {
        const bar = document.createElement('div')
        bar.className = 'ts-home-toolbar'

        const searchBox = this.buildSearchBox()
        const filterRow = document.createElement('div')
        filterRow.className = 'ts-home-filters'
        filterRow.setAttribute('role', 'group')
        filterRow.setAttribute('aria-label', '프로필 유형 필터')
        this.filterRowEl = filterRow

        const actions = document.createElement('div')
        actions.className = 'ts-home-toolbar-actions'

        const defaultBtn = document.createElement('button')
        defaultBtn.type = 'button'
        defaultBtn.className = 'ts-btn ts-btn-primary'
        defaultBtn.textContent = this.bridge.t('home.defaultTerminal')
        defaultBtn.addEventListener('click', () => {
            void this.bridge.openDefaultTerminalInActiveSpace()
        })
        this.defaultBtnEl = defaultBtn

        actions.append(defaultBtn, this.buildMoreMenu())
        bar.append(searchBox, filterRow, actions)
        return bar
    }

    private buildGroupBar (): HTMLDivElement {
        const bar = document.createElement('div')
        bar.className = 'ts-home-group-bar'
        bar.style.display = 'none'

        const chips = document.createElement('div')
        chips.className = 'ts-home-groups'
        chips.setAttribute('role', 'group')
        chips.setAttribute('aria-label', this.bridge.t('home.groupFilterAria'))
        chips.addEventListener('wheel', ev => {
            if (chips.scrollWidth <= chips.clientWidth || Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) {
                return
            }
            ev.preventDefault()
            chips.scrollLeft += ev.deltaY
        }, { passive: false })

        const viewToggle = document.createElement('div')
        viewToggle.className = 'ts-home-filters ts-home-view-toggle'
        viewToggle.setAttribute('role', 'group')
        viewToggle.setAttribute('aria-label', this.bridge.t('home.viewModeAria'))

        this.groupBarEl = bar
        this.groupChipsEl = chips
        this.viewToggleEl = viewToggle
        bar.append(chips, viewToggle)
        return bar
    }

    private buildSearchBox (): HTMLDivElement {
        const box = document.createElement('div')
        box.className = 'ts-home-search-box'

        const input = document.createElement('input')
        input.type = 'text'
        input.className = 'ts-home-search'
        input.placeholder = this.bridge.t('home.searchPlaceholder')
        input.setAttribute('aria-label', this.bridge.t('home.searchAria'))
        input.setAttribute('role', 'combobox')
        input.setAttribute('aria-expanded', 'true')
        input.setAttribute('aria-controls', 'ts-profile-listbox')
        input.autocomplete = 'off'
        input.spellcheck = false

        const count = document.createElement('span')
        count.className = 'ts-home-count'

        const clearBtn = document.createElement('button')
        clearBtn.type = 'button'
        clearBtn.className = 'ts-home-search-clear'
        clearBtn.textContent = this.bridge.t('common.clear')
        clearBtn.style.display = 'none'

        input.addEventListener('input', () => {
            this.query = input.value
            this.focusedIndex = 0
            clearBtn.style.display = this.query ? 'inline-flex' : 'none'
            this.renderGroupBar()
            this.renderProfileList()
        })
        input.addEventListener('keydown', ev => this.handleSearchKeydown(ev))
        clearBtn.addEventListener('click', () => {
            this.resetSearchState()
            this.renderGroupBar()
            this.renderProfileList()
            input.focus()
        })

        this.searchInputEl = input
        this.countEl = count
        this.clearBtnEl = clearBtn
        box.append(wrapSvgIcon(createSearchSvg(), 'ts-home-search-icon'), input, count, clearBtn)
        return box
    }

    private buildMoreMenu (): HTMLDivElement {
        const wrap = document.createElement('div')
        wrap.className = 'ts-menu-wrap'

        const toggleBtn = document.createElement('button')
        toggleBtn.type = 'button'
        toggleBtn.className = 'ts-btn'
        toggleBtn.textContent = this.bridge.t('common.more')
        toggleBtn.setAttribute('aria-haspopup', 'menu')
        toggleBtn.addEventListener('click', ev => {
            ev.stopPropagation()
            this.setMenuOpen(!this.menuOpen)
        })
        this.moreBtnEl = toggleBtn

        const pop = document.createElement('div')
        pop.className = 'ts-menu-pop'
        pop.setAttribute('role', 'menu')
        pop.style.display = 'none'

        const pickerItem = createMenuItem(this.bridge.t('home.openProfilePicker'), () => {
            this.setMenuOpen(false)
            void this.bridge.openProfileSelectorInActiveSpace()
        })
        const registerAiItem = createMenuItem(this.bridge.t('overview.menuRegisterAi'), () => {
            this.setMenuOpen(false)
            this.triggerRegisterAi()
        })
        const createItem = createMenuItem(this.bridge.t('home.createSpace'), () => {
            this.setMenuOpen(false)
            this.callbacks.onCreateSpace()
        })
        this.pickerItemEl = pickerItem
        this.registerAiItemEl = registerAiItem
        this.createItemEl = createItem

        pop.append(pickerItem, registerAiItem, createItem)
        this.menuPopEl = pop
        wrap.append(toggleBtn, pop)
        return wrap
    }

    private buildTableShell (): HTMLDivElement {
        const wrap = document.createElement('div')
        wrap.className = 'ts-home-table-wrap'

        const head = document.createElement('div')
        head.className = 'ts-home-table-head'
        const cols = [
            this.bridge.t('home.colName'),
            this.bridge.t('home.colType'),
            this.bridge.t('home.colTarget'),
            this.bridge.t('home.colGroup'),
        ]
        this.tableHeadCells = cols.map(col => {
            const cell = document.createElement('span')
            cell.textContent = col
            head.appendChild(cell)
            return cell
        })

        const list = document.createElement('div')
        list.id = 'ts-profile-listbox'
        list.className = 'ts-home-list'
        list.setAttribute('role', 'listbox')
        list.setAttribute('aria-label', this.bridge.t('home.listAria'))

        this.listEl = list
        wrap.append(head, list)
        return wrap
    }

    private applyStaticLocale (): void {
        const key = `${this.bridge.getResolvedLanguage()}:${this.bridge.getConfig().customLocaleJson}`
        if (this.lastLocaleKey === key) {
            return
        }
        this.lastLocaleKey = key
        const t = this.bridge.t.bind(this.bridge)
        this.filterRowEl?.setAttribute('aria-label', t('home.filterAria'))
        this.groupChipsEl?.setAttribute('aria-label', t('home.groupFilterAria'))
        this.viewToggleEl?.setAttribute('aria-label', t('home.viewModeAria'))
        if (this.defaultBtnEl) this.defaultBtnEl.textContent = t('home.defaultTerminal')
        if (this.searchInputEl) {
            this.searchInputEl.placeholder = t('home.searchPlaceholder')
            this.searchInputEl.setAttribute('aria-label', t('home.searchAria'))
        }
        if (this.clearBtnEl) this.clearBtnEl.textContent = t('common.clear')
        if (this.moreBtnEl) this.moreBtnEl.textContent = t('common.more')
        if (this.pickerItemEl) this.pickerItemEl.textContent = t('home.openProfilePicker')
        if (this.registerAiItemEl) this.registerAiItemEl.textContent = t('overview.menuRegisterAi')
        if (this.createItemEl) this.createItemEl.textContent = t('home.createSpace')
        this.listEl?.setAttribute('aria-label', t('home.listAria'))
        const colLabels = [t('home.colName'), t('home.colType'), t('home.colTarget'), t('home.colGroup')]
        for (let i = 0; i < this.tableHeadCells.length; i++) {
            this.tableHeadCells[i].textContent = colLabels[i] ?? ''
        }
    }

    private handleSearchKeydown (ev: KeyboardEvent): void {
        if (ev.isComposing || ev.keyCode === 229) {
            return
        }
        if (ev.key === 'ArrowDown' && this.visibleProfiles.length > 0) {
            ev.preventDefault()
            this.moveFocusIndex(1)
            return
        }
        if (ev.key === 'ArrowUp' && this.visibleProfiles.length > 0) {
            ev.preventDefault()
            this.moveFocusIndex(-1)
            return
        }
        if (ev.key === 'Enter') {
            ev.preventDefault()
            const target = this.visibleProfiles[this.focusedIndex]
            if (target) {
                void this.bridge.openProfileByIdInActiveSpace(target.id, target.name)
            } else if (
                !this.query.trim()
                && this.filterKind === 'all'
                && this.groupFilter.kind === 'all'
                && (this.profiles?.length ?? 0) === 0
            ) {
                void this.bridge.openDefaultTerminalInActiveSpace()
            }
            return
        }
        if (ev.key === 'Escape') {
            if (this.menuOpen) {
                ev.preventDefault()
                ev.stopPropagation()
                this.setMenuOpen(false)
            } else if (this.query) {
                ev.preventDefault()
                ev.stopPropagation()
                this.resetSearchState()
                this.renderGroupBar()
                this.renderProfileList()
            } else if (this.filterKind !== 'all' || this.groupFilter.kind !== 'all') {
                ev.preventDefault()
                ev.stopPropagation()
                this.resetAllFilters()
            }
        }
    }

    private moveFocusIndex (delta: number): void {
        const count = this.visibleProfiles.length
        if (count === 0) {
            return
        }
        this.focusedIndex = (this.focusedIndex + delta + count) % count
        this.syncFocusedRowClass()
    }

    private syncFocusedRowClass (): void {
        if (!this.listEl) {
            return
        }
        const rows = Array.from(this.listEl.querySelectorAll<HTMLElement>('.ts-home-row'))
        let activeId = ''
        for (let i = 0; i < rows.length; i++) {
            const active = i === this.focusedIndex
            rows[i].classList.toggle('is-focused', active)
            rows[i].setAttribute('aria-selected', active ? 'true' : 'false')
            if (active) {
                activeId = rows[i].id
                rows[i].scrollIntoView({ block: 'nearest' })
            }
        }
        if (this.searchInputEl) {
            if (activeId) {
                this.searchInputEl.setAttribute('aria-activedescendant', activeId)
            } else {
                this.searchInputEl.removeAttribute('aria-activedescendant')
            }
        }
    }

    private renderHeader (): void {
        if (!this.headerEl || !this.activeSpace || !this.snapshot || !this.mcpStatus) {
            return
        }
        const space = this.activeSpace
        const left = document.createElement('div')
        left.className = 'ts-home-identity'

        const bar = document.createElement('span')
        bar.className = 'ts-accent-bar'

        const title = document.createElement('h1')
        title.className = 'ts-home-title'
        title.textContent = space.name

        left.append(bar, title)

        if (space.kind === 'user') {
            title.title = this.bridge.t('home.editHint')
            title.addEventListener('dblclick', () => this.callbacks.onEditSpace(space))
            const editBtn = document.createElement('button')
            editBtn.type = 'button'
            editBtn.className = 'ts-btn ts-btn-ghost'
            editBtn.textContent = this.bridge.t('common.edit')
            editBtn.addEventListener('click', () => this.callbacks.onEditSpace(space))
            left.appendChild(editBtn)
        } else {
            const kind = document.createElement('span')
            kind.className = 'ts-home-space-kind'
            kind.textContent = 'AGENT'
            left.appendChild(kind)
        }

        const right = document.createElement('div')
        right.className = 'ts-home-telemetry'
        right.append(
            this.buildMcpStatus(this.mcpStatus),
            this.buildOverviewButton(this.snapshot.spaces.length),
        )
        this.headerEl.replaceChildren(left, right)
    }

    private buildMcpStatus (status: McpServerStatus): HTMLSpanElement {
        const el = document.createElement('span')
        el.className = 'ts-mcp-status'
        const sq = document.createElement('span')
        sq.className = 'ts-status-sq'
        const text = document.createElement('span')

        if (status.state === 'running') {
            el.classList.add('is-live')
            text.textContent = `MCP :${status.port}`
            el.title = status.mcpUrl
        } else if (status.state === 'port_in_use' || status.state === 'error') {
            el.classList.add('is-err')
            text.textContent = this.bridge.t('mcp.error')
            el.title = status.error ?? this.bridge.t('mcp.serverError')
        } else {
            text.textContent = this.bridge.t('mcp.stopped')
        }
        el.append(sq, text)
        return el
    }

    private triggerRegisterAi (): void {
        const res = this.bridge.registerAllDetectedAiClients()
        if (res.installed.length > 0 && res.failed.length === 0) {
            this.aiSynced = true
            if (this.registerAiItemEl) {
                this.registerAiItemEl.textContent = this.bridge.t('mcp.registerAiDone')
            }
            if (this.aiSyncTimer) {
                clearTimeout(this.aiSyncTimer)
            }
            this.aiSyncTimer = setTimeout(() => {
                this.aiSynced = false
                if (this.registerAiItemEl) {
                    this.registerAiItemEl.textContent = this.bridge.t('overview.menuRegisterAi')
                }
            }, 1800)
        }
    }

    private buildOverviewButton (spaceCount: number): HTMLButtonElement {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'ts-btn'
        btn.title = this.bridge.t('home.openOverview')
        const label = document.createElement('span')
        label.className = 'ts-mono'
        label.textContent = this.bridge.t('home.spacesCount', { count: spaceCount })
        btn.append(wrapSvgIcon(createSpacesGridSvg()), label)
        btn.addEventListener('click', () => this.callbacks.onOpenOverview())
        return btn
    }

    private renderAgentStrip (): void {
        if (!this.agentStripEl || !this.activeSpace || !this.snapshot) {
            return
        }
        const otherAgents = this.snapshot.spaces.filter(
            s => s.kind === 'agent' && s.id !== this.activeSpace!.id,
        )
        const isCurrentAgent = this.activeSpace.kind === 'agent'
        if (!isCurrentAgent && otherAgents.length === 0) {
            this.agentStripEl.style.display = 'none'
            return
        }

        this.agentStripEl.style.display = 'flex'
        this.agentStripEl.classList.toggle(
            'is-delegated',
            isCurrentAgent && this.activeSpace.ownership === 'agentDelegatedToUser',
        )

        const nodes: HTMLElement[] = []
        if (isCurrentAgent) {
            const msg = document.createElement('span')
            msg.textContent = this.activeSpace.ownership === 'agentDelegatedToUser'
                ? this.bridge.t('home.delegatedBanner', {
                    reason: this.activeSpace.handOffReason ?? this.bridge.t('home.delegatedFallback'),
                })
                : this.bridge.t('home.emptyAgentNotice')
            nodes.push(msg)
        } else {
            const label = document.createElement('span')
            label.textContent = this.bridge.t('home.activeAgents', { count: otherAgents.length })
            nodes.push(label)
        }

        if (otherAgents.length > 0) {
            const links = document.createElement('div')
            links.className = 'ts-home-agent-links'
            for (const agent of otherAgents) {
                links.appendChild(this.buildAgentJumpButton(agent))
            }
            nodes.push(links)
        }
        this.agentStripEl.replaceChildren(...nodes)
    }

    private buildAgentJumpButton (agent: SpaceRecord): HTMLButtonElement {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'ts-home-agent-link'
        btn.style.setProperty('--ts-accent', agent.color)

        const bar = document.createElement('span')
        bar.className = 'ts-home-agent-bar'
        const name = document.createElement('span')
        name.textContent = agent.name
        const state = document.createElement('span')
        state.className = 'ts-home-agent-state'
        if (agent.ownership === 'agentDelegatedToUser') {
            state.classList.add('is-delegated')
            state.textContent = this.bridge.t('agent.shortDelegated')
        } else if (agent.ownership === 'user') {
            state.textContent = this.bridge.t('agent.shortUser')
        } else if (agent.activity.busy) {
            state.classList.add('is-busy')
            state.textContent = agent.activity.tool ?? this.bridge.t('agent.shortBusy')
        } else {
            state.textContent = this.bridge.t('agent.shortIdle')
        }

        btn.append(bar, name, state)
        btn.addEventListener('click', () => this.bridge.switchToSpace(agent.id))
        return btn
    }

    private renderFilterRow (): void {
        if (!this.filterRowEl || this.profiles === null) {
            return
        }
        const all = this.profiles
        const hasSsh = all.some(p => p.type.toLowerCase() === 'ssh')
        const hasLocal = all.some(p => p.type.toLowerCase() === 'local')
        if (!hasSsh || !hasLocal) {
            this.filterKind = 'all'
            this.filterRowEl.replaceChildren()
            return
        }

        const options: Array<{ id: ProfileFilterKind, label: string }> = [
            { id: 'all', label: this.bridge.t('common.all') },
            { id: 'ssh', label: 'SSH' },
            { id: 'local', label: 'Local' },
        ]
        const buttons = options.map(opt => {
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.className = this.filterKind === opt.id ? 'ts-home-filter is-active' : 'ts-home-filter'
            btn.textContent = opt.label
            btn.addEventListener('click', () => {
                this.filterKind = opt.id
                this.focusedIndex = 0
                this.renderFilterRow()
                this.renderGroupBar()
                this.renderProfileList()
            })
            return btn
        })
        this.filterRowEl.replaceChildren(...buttons)
    }

    private renderGroupBar (): void {
        if (!this.groupBarEl || !this.groupChipsEl || !this.viewToggleEl || this.profiles === null) {
            return
        }
        const summary = collectProfileGroups(
            this.profiles,
            this.query,
            this.filterKind,
            this.groupFilter,
        )
        if (!summary.hasNamedGroups) {
            this.groupFilter = { kind: 'all' }
            this.groupBarEl.style.display = 'none'
            return
        }
        this.groupBarEl.style.display = 'flex'

        const chips: HTMLButtonElement[] = [
            this.buildGroupChip(this.bridge.t('common.all'), summary.totalCount, { kind: 'all' }),
        ]
        for (const bucket of summary.buckets) {
            const label = bucket.name ?? this.bridge.t('home.groupUngrouped')
            chips.push(this.buildGroupChip(label, bucket.count, bucket.filter, bucket.key))
        }
        this.groupChipsEl.replaceChildren(...chips)
        this.renderViewModeToggle()
    }

    private buildGroupChip (
        label: string,
        count: number,
        filter: ProfileGroupFilter,
        sectionKey?: string,
    ): HTMLButtonElement {
        const key = groupFilterKey(filter)
        const active = isSameGroupFilter(this.groupFilter, filter)
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.dataset.groupKey = key
        btn.className = active ? 'ts-home-group-chip is-active' : 'ts-home-group-chip'
        btn.setAttribute('aria-pressed', active ? 'true' : 'false')
        btn.title = `${label} (${count})`

        const nameEl = document.createElement('span')
        nameEl.className = 'ts-home-group-chip-label'
        nameEl.textContent = label
        const countEl = document.createElement('span')
        countEl.className = 'ts-home-group-chip-count'
        countEl.textContent = String(count)
        btn.append(nameEl, countEl)

        btn.addEventListener('click', ev => {
            if (filter.kind === 'all' || active) {
                this.groupFilter = { kind: 'all' }
            } else {
                this.groupFilter = filter
                if (sectionKey) this.collapsedGroups.delete(sectionKey)
            }
            this.focusedIndex = 0
            this.renderGroupBar()
            this.renderProfileList()
            const chips = Array.from(this.groupChipsEl?.querySelectorAll<HTMLButtonElement>('.ts-home-group-chip') ?? [])
            if (ev.detail === 0) {
                const targetKey = groupFilterKey(this.groupFilter)
                chips.find(el => el.dataset.groupKey === targetKey)?.focus()
            }
            chips.find(el => el.classList.contains('is-active'))
                ?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
        })
        return btn
    }

    private renderViewModeToggle (): void {
        if (!this.viewToggleEl) {
            return
        }
        const modes: Array<{ id: ProfileViewMode, label: string }> = [
            { id: 'list', label: this.bridge.t('home.viewList') },
            { id: 'grouped', label: this.bridge.t('home.viewGrouped') },
        ]
        const buttons = modes.map(mode => {
            const active = this.viewMode === mode.id
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.dataset.viewMode = mode.id
            btn.className = active ? 'ts-home-filter is-active' : 'ts-home-filter'
            btn.setAttribute('aria-pressed', active ? 'true' : 'false')
            btn.textContent = mode.label
            btn.addEventListener('click', ev => {
                if (this.viewMode === mode.id) return
                this.viewMode = mode.id
                this.focusedIndex = 0
                this.renderViewModeToggle()
                this.renderProfileList()
                if (ev.detail === 0) {
                    const toggles = Array.from(this.viewToggleEl?.querySelectorAll<HTMLButtonElement>('button') ?? [])
                    toggles.find(el => el.dataset.viewMode === mode.id)?.focus()
                }
            })
            return btn
        })
        this.viewToggleEl.replaceChildren(...buttons)
    }

    private async refreshProfiles (): Promise<void> {
        if (this.loadingProfiles) {
            return
        }
        this.loadingProfiles = true
        this.loadFailed = false
        try {
            const { profiles } = await this.bridge.listProfiles()
            this.profiles = sortProfiles(profiles)
        } catch {
            this.profiles = null
            this.loadFailed = true
        } finally {
            this.loadingProfiles = false
            if (this.visible) {
                this.renderFilterRow()
                this.renderGroupBar()
                this.renderProfileList()
            }
        }
    }

    private renderProfileList (): void {
        if (!this.listEl || !this.countEl) {
            return
        }
        if (this.loadFailed) {
            this.visibleProfiles = []
            this.searchInputEl?.removeAttribute('aria-activedescendant')
            this.countEl.textContent = this.bridge.t('common.error')
            this.listEl.replaceChildren(this.buildStateRow(
                this.bridge.t('home.loadError'),
                this.bridge.t('common.retry'),
                true,
                () => {
                    void this.refreshProfiles()
                },
            ))
            return
        }
        if (this.profiles === null) {
            this.visibleProfiles = []
            this.searchInputEl?.removeAttribute('aria-activedescendant')
            this.countEl.textContent = this.bridge.t('common.loading')
            this.listEl.replaceChildren(this.buildStateRow(this.bridge.t('home.loadingList'), null, false))
            return
        }

        const matched = filterProfiles(this.profiles, this.query, this.filterKind, this.groupFilter)
        const hasQuery = Boolean(this.query.trim())
        const hasStructuredFilter = this.filterKind !== 'all' || this.groupFilter.kind !== 'all'
        const hasAnyFilter = hasQuery || hasStructuredFilter

        this.countEl.textContent = hasAnyFilter
            ? `${matched.length} / ${this.profiles.length}`
            : `${this.profiles.length}`

        if (matched.length === 0) {
            this.visibleProfiles = []
            this.focusedIndex = 0
            this.renderEmptyMatchState(hasQuery, hasStructuredFilter)
            return
        }

        const useGrouped = this.viewMode === 'grouped'
            && this.profiles.some(p => normalizeProfileGroup(p.group) !== null)
        if (useGrouped) {
            this.renderGroupedRows(matched, hasQuery)
            return
        }

        this.visibleProfiles = matched
        if (this.focusedIndex >= matched.length) {
            this.focusedIndex = 0
        }
        const rows = matched.map((profile, idx) => this.buildProfileRow(profile, idx))
        this.listEl.replaceChildren(...rows)
        this.syncFocusedRowClass()
    }

    private renderEmptyMatchState (hasQuery: boolean, hasStructuredFilter: boolean): void {
        if (!this.listEl) {
            return
        }
        this.searchInputEl?.removeAttribute('aria-activedescendant')
        const msg = hasQuery
            ? this.bridge.t('home.noMatch', { query: this.query.trim() })
            : hasStructuredFilter
                ? this.bridge.t('home.noMatchFilter')
                : this.bridge.t('home.noProfiles')
        const actionLabel = hasStructuredFilter
            ? this.bridge.t('home.clearFilters')
            : hasQuery
                ? this.bridge.t('home.clearSearch')
                : null
        this.listEl.replaceChildren(this.buildStateRow(
            msg,
            actionLabel,
            false,
            () => {
                this.resetAllFilters()
                this.searchInputEl?.focus()
            },
        ))
    }

    private renderGroupedRows (matched: ProfileSummary[], forceExpandAll: boolean): void {
        if (!this.listEl) {
            return
        }
        const sections = groupProfilesIntoSections(matched)
        this.visibleProfiles = flattenVisibleGroupedProfiles(sections, this.collapsedGroups, forceExpandAll)
        if (this.focusedIndex >= this.visibleProfiles.length) {
            this.focusedIndex = 0
        }

        const nodes: HTMLElement[] = []
        let rowIdx = 0
        for (const section of sections) {
            const expanded = forceExpandAll || !this.collapsedGroups.has(section.key)
            nodes.push(this.buildGroupSectionHeader(section, expanded, forceExpandAll))
            if (!expanded) {
                continue
            }
            for (const profile of section.profiles) {
                nodes.push(this.buildProfileRow(profile, rowIdx++))
            }
        }
        this.listEl.replaceChildren(...nodes)
        this.syncFocusedRowClass()
    }

    private buildGroupSectionHeader (
        section: ProfileGroupSection,
        expanded: boolean,
        lockedOpen: boolean,
    ): HTMLButtonElement {
        const label = section.name ?? this.bridge.t('home.groupUngrouped')
        const head = document.createElement('button')
        head.type = 'button'
        head.dataset.sectionKey = section.key
        head.className = expanded ? 'ts-home-group-head is-expanded' : 'ts-home-group-head is-collapsed'
        if (lockedOpen) {
            head.classList.add('is-locked')
            head.setAttribute('aria-disabled', 'true')
        }
        head.setAttribute('aria-expanded', expanded ? 'true' : 'false')
        head.title = `${label} (${section.profiles.length})`

        const chev = document.createElement('span')
        chev.className = 'ts-home-group-chevron'
        chev.textContent = expanded ? '▾' : '▸'

        const nameEl = document.createElement('span')
        nameEl.className = 'ts-home-group-head-name'
        nameEl.textContent = label

        const countEl = document.createElement('span')
        countEl.className = 'ts-home-group-head-count'
        countEl.textContent = String(section.profiles.length)

        head.append(chev, nameEl, countEl)
        head.addEventListener('click', ev => {
            if (lockedOpen) {
                return
            }
            if (this.collapsedGroups.has(section.key)) {
                this.collapsedGroups.delete(section.key)
            } else {
                this.collapsedGroups.add(section.key)
            }
            this.renderProfileList()
            if (ev.detail === 0) {
                const headers = Array.from(this.listEl?.querySelectorAll<HTMLButtonElement>('.ts-home-group-head') ?? [])
                headers.find(el => el.dataset.sectionKey === section.key)?.focus()
            }
        })
        return head
    }

    private buildProfileRow (profile: ProfileSummary, index: number): HTMLButtonElement {
        const row = document.createElement('button')
        row.type = 'button'
        row.id = `ts-profile-opt-${index}`
        row.className = index === this.focusedIndex ? 'ts-home-row is-focused' : 'ts-home-row'
        row.setAttribute('role', 'option')
        row.setAttribute('aria-selected', index === this.focusedIndex ? 'true' : 'false')

        const name = document.createElement('span')
        name.className = 'ts-row-name'
        name.textContent = profile.name

        const normalizedType = profile.type.toLowerCase()
        const type = document.createElement('span')
        type.className = normalizedType === 'ssh' ? 'ts-row-type is-ssh' : 'ts-row-type'
        type.textContent = normalizedType.toUpperCase()

        const targetText = formatProfileTarget(profile, this.bridge.t('home.localShell'))
        const target = document.createElement('span')
        target.className = 'ts-row-target'
        target.textContent = targetText

        const group = document.createElement('span')
        group.className = 'ts-row-group'
        group.textContent = normalizeProfileGroup(profile.group) ?? '-'

        row.append(name, type, target, group)
        row.title = `${profile.name} (${targetText})`
        row.addEventListener('mouseenter', () => {
            if (this.focusedIndex !== index) {
                this.focusedIndex = index
                this.syncFocusedRowClass()
            }
        })
        row.addEventListener('click', () => {
            void this.bridge.openProfileByIdInActiveSpace(profile.id, profile.name)
        })
        return row
    }

    private buildStateRow (
        message: string,
        actionLabel: string | null,
        isError: boolean,
        onAction?: () => void,
    ): HTMLDivElement {
        const row = document.createElement('div')
        row.className = isError ? 'ts-home-state-row is-err' : 'ts-home-state-row'
        const text = document.createElement('span')
        text.textContent = message
        row.appendChild(text)
        if (actionLabel && onAction) {
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.className = 'ts-btn'
            btn.textContent = actionLabel
            btn.addEventListener('click', onAction)
            row.appendChild(btn)
        }
        return row
    }

    private setMenuOpen (open: boolean): void {
        this.menuOpen = open
        if (this.menuPopEl) {
            this.menuPopEl.style.display = open ? 'flex' : 'none'
        }
    }

    private resetSearchState (): void {
        this.query = ''
        this.focusedIndex = 0
        if (this.searchInputEl) {
            this.searchInputEl.value = ''
        }
        if (this.clearBtnEl) {
            this.clearBtnEl.style.display = 'none'
        }
    }

    private resetAllFilters (): void {
        this.resetSearchState()
        this.filterKind = 'all'
        this.groupFilter = { kind: 'all' }
        this.renderFilterRow()
        this.renderGroupBar()
        this.renderProfileList()
    }
}

function createMenuItem (label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'ts-home-menu-item'
    btn.setAttribute('role', 'menuitem')
    btn.textContent = label
    btn.addEventListener('click', onClick)
    return btn
}
