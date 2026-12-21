import { TabbySpaceBridge } from '../adapters/tabbyBridge'
import { SpaceSnapshot } from '../core/spaceManager'
import { TranslateFn } from '../i18n'
import { McpServerStatus } from '../mcp/httpServer'
import { DEFAULT_USER_SPACE_ID, LanguageSetting, SpacePreviewData, SpaceRecord } from '../types'
import { createHistorySvg, createPlusSvg, createSpacesGridSvg, SPACE_TRIGGER_SVG, wrapSvgIcon } from './icons'

export { SPACE_TRIGGER_SVG }

export interface SpaceOverviewCallbacks {
    onCreateSpace: () => void
    onEditSpace: (space: SpaceRecord) => void
    onCloseOverview: () => void
    onOpenTimeline: (spaceId?: string) => void
}

interface TileRefs {
    root: HTMLDivElement
    accentBar: HTMLSpanElement
    nameEl: HTMLSpanElement
    currentTag: HTMLSpanElement
    actionsEl: HTMLDivElement
    openBtn: HTMLButtonElement
    screenEl: HTMLDivElement
    footTabEl: HTMLSpanElement
    footMetaEl: HTMLSpanElement
    lastLinesKey: string
    lastActionsKey: string
}

export function renderTopTriggerButton (
    btn: HTMLButtonElement,
    snapshot: SpaceSnapshot,
    mcpStatus: McpServerStatus,
    overviewOpen: boolean,
    t: TranslateFn,
): void {
    const active = snapshot.spaces.find(s => s.id === snapshot.activeSpaceId)
    const agentSpaces = snapshot.spaces.filter(s => s.kind === 'agent')
    const anyDelegated = agentSpaces.some(s => s.ownership === 'agentDelegatedToUser')
    const anyBusy = agentSpaces.some(s => s.ownership === 'agent' && s.activity.busy)

    btn.className = 'btn btn-secondary btn-tab-bar ts-top-trigger'
    if (overviewOpen) {
        btn.classList.add('is-open')
    }
    if (anyDelegated) {
        btn.classList.add('is-delegated')
    } else if (anyBusy) {
        btn.classList.add('is-busy')
    }
    if (active) {
        btn.style.setProperty('--ts-accent', active.color)
    }

    const mcpHint = mcpStatus.state === 'running' ? `MCP :${mcpStatus.port}` : t('toolbar.mcpOff')
    btn.title = t('toolbar.tooltip', {
        count: snapshot.spaces.length,
        name: active?.name ?? 'Main',
        mcp: mcpHint,
    })

    const iconWrap = document.createElement('span')
    iconWrap.className = 'ts-top-icon'
    iconWrap.setAttribute('data-ts-space-trigger', '1')
    iconWrap.appendChild(createSpacesGridSvg())

    if (anyDelegated || anyBusy || active?.kind === 'agent') {
        const dot = document.createElement('span')
        dot.className = 'ts-top-dot'
        if (anyDelegated) {
            dot.classList.add('is-delegated')
        } else if (anyBusy) {
            dot.classList.add('is-busy')
        } else {
            dot.style.backgroundColor = active?.color ?? 'var(--ts-state-run)'
        }
        iconWrap.appendChild(dot)
    }

    btn.replaceChildren(iconWrap)
}

export class SpaceOverviewController {
    private headerEl: HTMLElement | null = null
    private mcpStatusEl: HTMLSpanElement | null = null
    private registerAiBtnEl: HTMLButtonElement | null = null
    private countEl: HTMLSpanElement | null = null
    private logBtnEl: HTMLButtonElement | null = null
    private logBtnLabelEl: HTMLSpanElement | null = null
    private menuBtnEl: HTMLButtonElement | null = null
    private closeBtnEl: HTMLButtonElement | null = null
    private menuPopEl: HTMLDivElement | null = null
    private gridEl: HTMLDivElement | null = null
    private addTileEl: HTMLButtonElement | null = null
    private addLabelEl: HTMLSpanElement | null = null
    private readonly tiles = new Map<string, TileRefs>()

    private menuOpen = false
    private aiSynced = false
    private aiSyncTimer: ReturnType<typeof setTimeout> | null = null
    private docListenerBound = false
    private latestBridge: TabbySpaceBridge | null = null
    private latestCallbacks: SpaceOverviewCallbacks | null = null

    private readonly handleDocClick = (ev: MouseEvent): void => {
        if (!this.menuOpen || !this.menuPopEl) {
            return
        }
        const target = ev.target as Node | null
        if (target && !this.menuPopEl.parentElement?.contains(target)) {
            this.setMenuOpen(false)
        }
    }

    sync (
        container: HTMLElement,
        bridge: TabbySpaceBridge,
        snapshot: SpaceSnapshot,
        mcpStatus: McpServerStatus,
        callbacks: SpaceOverviewCallbacks,
    ): void {
        this.latestBridge = bridge
        this.latestCallbacks = callbacks
        this.ensureShell(container)
        this.updateHeader(bridge, snapshot, mcpStatus)
        this.syncTiles(bridge, snapshot, callbacks)
    }

    focusActiveTile (activeSpaceId: string): void {
        const target = this.tiles.get(activeSpaceId)?.openBtn ?? this.addTileEl
        target?.focus()
    }

    closeMenus (): void {
        this.setMenuOpen(false)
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
        this.tiles.clear()
    }

    private ensureShell (container: HTMLElement): void {
        if (this.gridEl && this.headerEl && this.headerEl.parentElement === container) {
            return
        }
        if (!this.docListenerBound) {
            document.addEventListener('click', this.handleDocClick)
            this.docListenerBound = true
        }

        const header = this.buildHeaderShell()
        const body = document.createElement('div')
        body.className = 'ts-ov-body'

        const grid = document.createElement('div')
        grid.className = 'ts-ov-grid'
        grid.addEventListener('keydown', ev => this.handleGridKeydown(ev))

        const addTile = this.buildAddTile()
        grid.appendChild(addTile)
        body.appendChild(grid)

        this.headerEl = header
        this.gridEl = grid
        this.addTileEl = addTile
        this.tiles.clear()
        container.replaceChildren(header, body)
    }

    private buildHeaderShell (): HTMLElement {
        const header = document.createElement('header')
        header.className = 'ts-ov-header'

        const left = document.createElement('div')
        left.className = 'ts-ov-header-left'
        const mcpStatus = document.createElement('span')
        mcpStatus.className = 'ts-mcp-status'
        this.mcpStatusEl = mcpStatus
        const registerAiBtn = document.createElement('button')
        registerAiBtn.type = 'button'
        registerAiBtn.className = 'ts-btn ts-ai-sync-btn ts-ov-register-btn'
        registerAiBtn.addEventListener('click', () => this.triggerRegisterAi())
        this.registerAiBtnEl = registerAiBtn
        left.append(mcpStatus, registerAiBtn)

        const center = document.createElement('div')
        center.className = 'ts-ov-header-center'
        const count = document.createElement('span')
        count.className = 'ts-ov-count'
        this.countEl = count
        center.appendChild(count)

        const right = document.createElement('div')
        right.className = 'ts-ov-header-right'

        const logBtn = document.createElement('button')
        logBtn.type = 'button'
        logBtn.className = 'ts-btn ts-agent-bar-log-btn'
        logBtn.appendChild(wrapSvgIcon(createHistorySvg()))
        const logBtnLabel = document.createElement('span')
        logBtn.appendChild(logBtnLabel)
        logBtn.addEventListener('click', () => this.latestCallbacks?.onOpenTimeline())
        this.logBtnEl = logBtn
        this.logBtnLabelEl = logBtnLabel

        const menuWrap = document.createElement('div')
        menuWrap.className = 'ts-menu-wrap'
        const menuBtn = document.createElement('button')
        menuBtn.type = 'button'
        menuBtn.className = 'ts-btn'
        menuBtn.setAttribute('aria-haspopup', 'menu')
        menuBtn.addEventListener('click', ev => {
            ev.stopPropagation()
            this.setMenuOpen(!this.menuOpen)
        })
        this.menuBtnEl = menuBtn
        const menuPop = document.createElement('div')
        menuPop.className = 'ts-menu-pop'
        menuPop.setAttribute('role', 'menu')
        menuPop.style.display = 'none'
        this.menuPopEl = menuPop
        menuWrap.append(menuBtn, menuPop)

        const closeBtn = document.createElement('button')
        closeBtn.type = 'button'
        closeBtn.className = 'ts-btn'
        closeBtn.appendChild(createSpacesGridSvg())
        closeBtn.addEventListener('click', () => this.latestCallbacks?.onCloseOverview())
        this.closeBtnEl = closeBtn

        right.append(logBtn, menuWrap, closeBtn)
        header.append(left, center, right)
        return header
    }

    private updateHeader (
        bridge: TabbySpaceBridge,
        snapshot: SpaceSnapshot,
        mcpStatus: McpServerStatus,
    ): void {
        const t = bridge.t.bind(bridge)
        if (this.countEl) {
            this.countEl.textContent = t('home.spacesCount', { count: snapshot.spaces.length })
        }
        if (this.logBtnEl && this.logBtnLabelEl) {
            const totalLogs = bridge.activityLog?.getTotalCount() ?? 0
            this.logBtnLabelEl.textContent = totalLogs > 0
                ? t('timeline.btnCount', { count: totalLogs })
                : t('timeline.btnShort')
            this.logBtnEl.title = t('timeline.btnTitle')
        }
        if (this.menuBtnEl) {
            this.menuBtnEl.textContent = t('common.manage')
        }
        if (this.closeBtnEl) {
            this.closeBtnEl.title = t('overview.closeTitle')
            this.closeBtnEl.setAttribute('aria-label', t('overview.closeAria'))
        }
        if (this.addTileEl) {
            this.addTileEl.title = t('overview.addTitle')
        }
        if (this.addLabelEl) {
            this.addLabelEl.textContent = t('overview.newSpace')
        }
        if (this.mcpStatusEl) {
            this.mcpStatusEl.className = 'ts-mcp-status'
            const sq = document.createElement('span')
            sq.className = 'ts-status-sq'
            const text = document.createElement('span')
            if (mcpStatus.state === 'running') {
                this.mcpStatusEl.classList.add('is-live')
                text.textContent = `MCP :${mcpStatus.port}`
                this.mcpStatusEl.title = mcpStatus.mcpUrl
            } else if (mcpStatus.state === 'port_in_use' || mcpStatus.state === 'error') {
                this.mcpStatusEl.classList.add('is-err')
                text.textContent = t('mcp.error')
                this.mcpStatusEl.title = mcpStatus.error ?? ''
            } else {
                text.textContent = t('mcp.stopped')
            }
            this.mcpStatusEl.replaceChildren(sq, text)
        }
        if (this.registerAiBtnEl) {
            this.registerAiBtnEl.textContent = this.aiSynced ? t('mcp.registerAiDone') : t('mcp.registerAiBtn')
            this.registerAiBtnEl.title = t('mcp.registerAiTitle')
            this.registerAiBtnEl.classList.toggle('is-synced', this.aiSynced)
        }
        this.renderManageMenu(bridge, snapshot)
    }

    private triggerRegisterAi (): void {
        if (!this.latestBridge) {
            return
        }
        const res = this.latestBridge.registerAllDetectedAiClients()
        if (res.installed.length > 0 && res.failed.length === 0) {
            this.aiSynced = true
            this.syncRegisterAiButton()
            if (this.aiSyncTimer) {
                clearTimeout(this.aiSyncTimer)
            }
            this.aiSyncTimer = setTimeout(() => {
                this.aiSynced = false
                this.syncRegisterAiButton()
            }, 1800)
        }
    }

    private syncRegisterAiButton (): void {
        if (!this.latestBridge || !this.registerAiBtnEl) {
            return
        }
        this.registerAiBtnEl.textContent = this.aiSynced
            ? this.latestBridge.t('mcp.registerAiDone')
            : this.latestBridge.t('mcp.registerAiBtn')
        this.registerAiBtnEl.classList.toggle('is-synced', this.aiSynced)
    }

    private renderManageMenu (bridge: TabbySpaceBridge, snapshot: SpaceSnapshot): void {
        if (!this.menuPopEl) {
            return
        }
        const cfg = bridge.getConfig()
        const t = bridge.t.bind(bridge)
        const langOrder: LanguageSetting[] = ['auto', 'ko', 'en']
        const nextLang = langOrder[(langOrder.indexOf(cfg.language) + 1) % langOrder.length]
        const langLabel = cfg.language === 'ko'
            ? t('settings.langKo')
            : cfg.language === 'en' ? t('settings.langEn') : t('settings.langAuto')
        const item = (label: string, val: string, action: () => void) =>
            createOverviewMenuItem(label, val, () => {
                action()
                this.setMenuOpen(false)
            })
        const items: HTMLElement[] = [
            item(t('timeline.title'), String(bridge.activityLog?.getTotalCount() ?? 0), () => {
                this.latestCallbacks?.onOpenTimeline()
            }),
            item(t('overview.menuRegisterAi'), t('common.run'), () => {
                this.triggerRegisterAi()
            }),
            item(
                t('overview.menuApproval'),
                cfg.approvalMode === 'approve' ? t('approval.modeApprove') : t('approval.modeAuto'),
                () => bridge.updateConfig({ approvalMode: cfg.approvalMode === 'approve' ? 'auto' : 'approve' }, false),
            ),
            item(t('overview.menuRail'), cfg.railVisible ? t('common.show') : t('common.hide'), () => bridge.toggleRail()),
            item(
                t('overview.menuPromptCreate'),
                cfg.promptOnSpaceCreate ? t('settings.promptCreateOn') : t('settings.promptCreateOff'),
                () => bridge.updateConfig({ promptOnSpaceCreate: !cfg.promptOnSpaceCreate }, false),
            ),
            item(
                t('overview.menuPersistSpaces'),
                cfg.persistSpacesOnExit ? t('settings.persistSpacesOn') : t('settings.persistSpacesOff'),
                () => bridge.updateConfig({ persistSpacesOnExit: !cfg.persistSpacesOnExit }, false),
            ),
            item(
                t('overview.menuColorSync'),
                cfg.syncColorScheme ? t('settings.colorSyncOn') : t('settings.colorSyncOff'),
                () => bridge.updateConfig({ syncColorScheme: !cfg.syncColorScheme }, false),
            ),
            item(t('overview.menuLanguage'), langLabel, () => bridge.updateConfig({ language: nextLang }, false)),
        ]
        if (snapshot.spaces.some(s => s.kind === 'agent')) {
            items.push(item(t('overview.menuSweepAgents'), t('common.run'), () => {
                void bridge.sweepIdleAgentSpaces()
            }))
        }
        this.menuPopEl.replaceChildren(...items)
    }

    private syncTiles (
        bridge: TabbySpaceBridge,
        snapshot: SpaceSnapshot,
        callbacks: SpaceOverviewCallbacks,
    ): void {
        if (!this.gridEl || !this.addTileEl) {
            return
        }
        const liveIds = new Set(snapshot.spaces.map(s => s.id))
        for (const [id, refs] of this.tiles.entries()) {
            if (!liveIds.has(id)) {
                refs.root.remove()
                this.tiles.delete(id)
            }
        }

        for (const space of snapshot.spaces) {
            const preview = bridge.getSpacePreview(space.id, 13)
            let refs = this.tiles.get(space.id)
            if (!refs) {
                refs = this.createTile(space)
                this.tiles.set(space.id, refs)
                this.gridEl.insertBefore(refs.root, this.addTileEl)
            }
            this.patchTile(refs, space, snapshot.activeSpaceId === space.id, preview, bridge, callbacks)
        }

        if (this.gridEl.lastElementChild !== this.addTileEl) {
            this.gridEl.appendChild(this.addTileEl)
        }
    }

    private createTile (space: SpaceRecord): TileRefs {
        const root = document.createElement('div')
        root.className = 'ts-ov-tile'
        root.dataset.spaceId = space.id

        const head = document.createElement('div')
        head.className = 'ts-ov-tile-head'

        const titleBtn = document.createElement('button')
        titleBtn.type = 'button'
        titleBtn.className = 'ts-ov-tile-title-btn'
        titleBtn.tabIndex = -1

        const accentBar = document.createElement('span')
        accentBar.className = 'ts-accent-bar'
        const nameEl = document.createElement('span')
        nameEl.className = 'ts-ov-tile-name'
        const currentTag = document.createElement('span')
        currentTag.className = 'ts-ov-current-tag'
        currentTag.textContent = '현재'
        titleBtn.append(accentBar, nameEl, currentTag)
        titleBtn.addEventListener('click', () => {
            this.latestBridge?.switchToSpace(space.id)
            this.latestCallbacks?.onCloseOverview()
        })

        const actionsEl = document.createElement('div')
        actionsEl.className = 'ts-ov-tile-actions'
        head.append(titleBtn, actionsEl)

        const openBtn = document.createElement('button')
        openBtn.type = 'button'
        openBtn.className = 'ts-ov-tile-open'
        openBtn.addEventListener('click', () => {
            this.latestBridge?.switchToSpace(space.id)
            this.latestCallbacks?.onCloseOverview()
        })

        const screenEl = document.createElement('div')
        screenEl.className = 'ts-ov-screen'

        const foot = document.createElement('div')
        foot.className = 'ts-ov-tile-foot'
        const footTabEl = document.createElement('span')
        footTabEl.className = 'ts-ov-foot-tab'
        const footMetaEl = document.createElement('span')
        footMetaEl.className = 'ts-ov-foot-meta'
        foot.append(footTabEl, footMetaEl)

        openBtn.append(screenEl, foot)
        root.append(head, openBtn)

        return {
            root,
            accentBar,
            nameEl,
            currentTag,
            actionsEl,
            openBtn,
            screenEl,
            footTabEl,
            footMetaEl,
            lastLinesKey: '__init__',
            lastActionsKey: '__init__',
        }
    }

    private patchTile (
        refs: TileRefs,
        space: SpaceRecord,
        isActive: boolean,
        preview: SpacePreviewData,
        bridge: TabbySpaceBridge,
        callbacks: SpaceOverviewCallbacks,
    ): void {
        const t = bridge.t.bind(bridge)
        const localeKey = `${bridge.getResolvedLanguage()}:${bridge.getConfig().customLocaleJson}`
        refs.root.style.setProperty('--ts-accent', space.color)
        refs.root.classList.toggle('is-active', isActive)
        refs.root.classList.toggle('is-busy', space.kind === 'agent' && space.ownership === 'agent' && space.activity.busy)
        refs.root.classList.toggle('is-agent-standby', space.kind === 'agent' && space.ownership === 'agent' && !space.activity.busy)
        refs.root.classList.toggle('is-delegated', space.kind === 'agent' && space.ownership === 'agentDelegatedToUser')

        refs.accentBar.style.backgroundColor = space.color
        refs.nameEl.textContent = space.name
        refs.currentTag.textContent = t('common.current')
        refs.currentTag.style.display = isActive ? 'inline-block' : 'none'
        refs.openBtn.setAttribute('aria-label', t('overview.switchAria', { name: space.name }))

        const actionsKey = `${localeKey}:${space.kind}:${space.ownership}:${space.id}`
        if (refs.lastActionsKey !== actionsKey) {
            refs.lastActionsKey = actionsKey
            refs.actionsEl.replaceChildren(...buildTileActions(space, bridge, callbacks))
        }

        const linesKey = `${localeKey}:${preview.tabs.length}:${preview.terminalLines.join('\n')}`
        if (refs.lastLinesKey !== linesKey) {
            refs.lastLinesKey = linesKey
            renderTileScreen(refs.screenEl, preview, t)
        }

        const tabCount = preview.tabs.length
        refs.footTabEl.textContent = tabCount === 0
            ? t('overview.zeroTabs')
            : t('overview.tabMeta', {
                title: preview.activeTabTitle || preview.tabs[tabCount - 1].label,
                count: tabCount,
            })

        refs.footMetaEl.className = 'ts-ov-foot-meta'
        if (space.kind === 'agent') {
            if (space.ownership === 'agentDelegatedToUser') {
                refs.footMetaEl.classList.add('is-delegated')
                refs.footMetaEl.textContent = `▲ ${t('agent.shortDelegated')}`
            } else if (space.ownership === 'user') {
                refs.footMetaEl.classList.add('is-user')
                refs.footMetaEl.textContent = t('agent.shortUser')
            } else if (space.activity.busy) {
                refs.footMetaEl.classList.add('is-busy')
                refs.footMetaEl.textContent = `■ ${space.activity.tool ?? t('agent.shortBusy')}`
            } else {
                refs.footMetaEl.textContent = t('agent.shortIdle')
            }
        } else {
            refs.footMetaEl.textContent = 'USER'
        }
    }

    private buildAddTile (): HTMLButtonElement {
        const card = document.createElement('button')
        card.type = 'button'
        card.className = 'ts-ov-add-tile'

        const plus = document.createElement('span')
        plus.className = 'ts-svg'
        plus.setAttribute('aria-hidden', 'true')
        plus.appendChild(createPlusSvg())

        const label = document.createElement('span')
        this.addLabelEl = label
        card.append(plus, label)
        card.addEventListener('click', () => this.latestCallbacks?.onCreateSpace())
        return card
    }

    private handleGridKeydown (ev: KeyboardEvent): void {
        if (!this.gridEl) {
            return
        }
        const focusables = Array.from(
            this.gridEl.querySelectorAll<HTMLButtonElement>('.ts-ov-tile-open, .ts-ov-add-tile'),
        )
        const currentIdx = focusables.indexOf(document.activeElement as HTMLButtonElement)
        if (currentIdx < 0) {
            return
        }
        const cols = Math.max(1, getComputedStyle(this.gridEl).gridTemplateColumns.split(' ').length)
        let nextIdx = currentIdx
        if (ev.key === 'ArrowRight') {
            nextIdx = Math.min(focusables.length - 1, currentIdx + 1)
        } else if (ev.key === 'ArrowLeft') {
            nextIdx = Math.max(0, currentIdx - 1)
        } else if (ev.key === 'ArrowDown') {
            nextIdx = Math.min(focusables.length - 1, currentIdx + cols)
        } else if (ev.key === 'ArrowUp') {
            nextIdx = Math.max(0, currentIdx - cols)
        } else {
            return
        }
        ev.preventDefault()
        focusables[nextIdx]?.focus()
    }

    private setMenuOpen (open: boolean): void {
        this.menuOpen = open
        if (this.menuPopEl) {
            this.menuPopEl.style.display = open ? 'flex' : 'none'
        }
    }
}

function buildTileActions (
    space: SpaceRecord,
    bridge: TabbySpaceBridge,
    callbacks: SpaceOverviewCallbacks,
): HTMLButtonElement[] {
    const t = bridge.t.bind(bridge)
    const list: HTMLButtonElement[] = []
    if (space.kind === 'user') {
        list.push(createTileActionBtn(t('common.edit'), t('overview.editSpaceTitle'), '', () => callbacks.onEditSpace(space)))
    } else {
        list.push(createTileActionBtn(
            t('timeline.btnShort'),
            t('timeline.openSpaceHistory'),
            '',
            () => callbacks.onOpenTimeline(space.id),
        ))
        const isAgent = space.ownership === 'agent'
        list.push(createTileActionBtn(
            isAgent ? t('overview.takeControlShort') : t('overview.returnAgentShort'),
            isAgent ? t('overview.takeControl') : t('overview.returnAgent'),
            '',
            () => {
                if (isAgent) {
                    bridge.takeControlByUser(space.id)
                } else {
                    bridge.returnControlToAgent(space.id)
                }
            },
        ))
    }
    if (space.id !== DEFAULT_USER_SPACE_ID) {
        list.push(createTileActionBtn(
            '×',
            space.kind === 'agent' ? t('overview.finishAgentTitle') : t('overview.deleteSpaceTitle'),
            'is-close',
            () => {
                void bridge.closeSpaceFromUi(space.id)
            },
        ))
    }
    return list
}

function createTileActionBtn (
    label: string,
    title: string,
    extraClass: string,
    onClick: () => void,
): HTMLButtonElement {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = extraClass ? `ts-ov-act-btn ${extraClass}` : 'ts-ov-act-btn'
    btn.textContent = label
    btn.title = title
    btn.setAttribute('aria-label', title)
    btn.addEventListener('click', ev => {
        ev.stopPropagation()
        onClick()
    })
    return btn
}

function renderTileScreen (screenEl: HTMLDivElement, preview: SpacePreviewData, t: TranslateFn): void {
    if (preview.terminalLines.length > 0) {
        const wrap = document.createElement('div')
        wrap.className = 'ts-ov-code'
        for (const line of preview.terminalLines) {
            const row = document.createElement('div')
            row.className = `ts-ov-line ${classifyTerminalLine(line)}`
            row.textContent = line || ' '
            wrap.appendChild(row)
        }
        screenEl.replaceChildren(wrap)
        return
    }
    const empty = document.createElement('div')
    empty.className = 'ts-ov-empty'
    empty.textContent = preview.tabs.length === 0 ? t('overview.emptyNoTabs') : t('overview.emptyNoPreview')
    screenEl.replaceChildren(empty)
}

function classifyTerminalLine (line: string): string {
    const trimmed = line.trim()
    if (!trimmed) {
        return ''
    }
    if (/(^|\s)(error|err:|fatal|failed|exception|denied)\b/i.test(trimmed)) {
        return 'is-err'
    }
    if (/(^[✓✔]|(\b(pass|passed|ready|listening|done|ok)\b))/i.test(trimmed)) {
        return 'is-ok'
    }
    if (/^([#$%❯➜]|[\w.-]+@[\w.-]+[:\s]|~\s[%$#])/.test(trimmed)) {
        return 'is-prompt'
    }
    return ''
}

function createOverviewMenuItem (
    label: string,
    value: string,
    onClick: () => void,
): HTMLButtonElement {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'ts-ov-menu-item'
    btn.setAttribute('role', 'menuitem')
    const left = document.createElement('span')
    left.textContent = label
    const right = document.createElement('span')
    right.className = 'ts-menu-val'
    right.textContent = value
    btn.append(left, right)
    btn.addEventListener('click', onClick)
    return btn
}
