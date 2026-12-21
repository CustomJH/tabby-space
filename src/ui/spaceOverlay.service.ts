import { Injectable, OnDestroy } from '@angular/core'
import { Subscription } from 'rxjs'
import { TabbySpaceBridge } from '../adapters/tabbyBridge'
import { McpServerStatus } from '../mcp/httpServer'
import { isInsideInteractiveOverlayInput, isSpaceAiControlled, shouldAllowKeyInAiLockedView } from '../core/bridgeHelpers'
import { SpaceSnapshot } from '../core/spaceManager'
import {
    ApprovalRequestInfo,
    DEFAULT_USER_SPACE_ID,
    SPACE_COLOR_PALETTE,
    SpaceRecord,
} from '../types'
import {
    AgentManipulationHudController,
    AgentTimelineDrawerController,
    formatClockTime,
    TimelineScope,
} from './agentTimeline'
import { TABBY_SPACE_CSS, TABBY_SPACE_STYLE_ID } from './styles'
import { SpaceHomeController } from './spaceHome'
import { renderTopTriggerButton, SpaceOverviewController } from './spacePopover'
import {
    createCheckSvg,
    createHistorySvg,
    createPulseSvg,
    createTerminalPromptSvg,
    createWarnTriangleSvg,
    wrapSvgIcon,
} from './icons'
import { TranslateFn } from '../i18n'
import {
    buildThemeOverrideCss,
    pickContrastCheckColor,
    TABBY_SPACE_THEME_STYLE_ID,
} from './themeSync'
import {
    AuroraColorScheme,
    AuroraVisualMode,
    AuroraWebglController,
    resolveAuroraColorScheme,
} from './auroraShader'

interface ApprovalNodeRefs {
    card: HTMLDivElement
    timerEl: HTMLSpanElement
    fillEl: HTMLDivElement
    localeKey: string
    showAllowSpace: boolean
}

interface RailButtonRefs {
    btn: HTMLButtonElement
    head: HTMLSpanElement
    dot: HTMLSpanElement
    code: HTMLSpanElement
    count: HTMLSpanElement
}

interface RailDomRefs {
    userGroup: HTMLDivElement
    addBtn: HTMLButtonElement
    divider: HTMLDivElement
    agentGroup: HTMLDivElement
    spacer: HTMLDivElement
    mcpBadge: HTMLDivElement
    mcpLed: HTMLSpanElement
    mcpLabel: HTMLSpanElement
}

@Injectable({ providedIn: 'root' })
export class SpaceOverlayService implements OnDestroy {
    private subs = new Subscription()
    private unsubSpace: (() => void) | null = null
    private unsubActivityLog: (() => void) | null = null
    private unsubApproval: (() => void) | null = null
    private unsubMcp: (() => void) | null = null
    private tabBarObserver: MutationObserver | null = null
    private mountTimer: ReturnType<typeof setInterval> | null = null
    private approvalTickTimer: ReturnType<typeof setInterval> | null = null
    private overviewRefreshTimer: ReturnType<typeof setInterval> | null = null

    private shellEl: HTMLElement | null = null
    private viewportEl: HTMLElement | null = null
    private railEl: HTMLElement | null = null
    private railDom: RailDomRefs | null = null
    private readonly railButtons = new Map<string, RailButtonRefs>()
    private fallbackAnchorEl: HTMLElement | null = null
    private topTriggerBtn: HTMLButtonElement | null = null
    private overviewEl: HTMLElement | null = null
    private overviewController: SpaceOverviewController | null = null
    private overviewOpen = false
    private agentBarEl: HTMLElement | null = null
    private shieldEl: HTMLDivElement | null = null
    private auroraEl: HTMLDivElement | null = null
    private auroraController: AuroraWebglController | null = null
    private manipCueEl: HTMLDivElement | null = null
    private agentHudEl: HTMLDivElement | null = null
    private timelineDrawerEl: HTMLElement | null = null
    private hudController: AgentManipulationHudController | null = null
    private timelineController: AgentTimelineDrawerController | null = null
    private timelineOpen = false
    private takeoverNudgeTimer: ReturnType<typeof setTimeout> | null = null
    private emptyEl: HTMLElement | null = null
    private homeController: SpaceHomeController | null = null
    private approvalStackEl: HTMLElement | null = null
    private approvalBannerEl: HTMLDivElement | null = null
    private readonly approvalNodes = new Map<string, ApprovalNodeRefs>()
    private modalEl: HTMLElement | null = null
    private modalReturnFocusEl: HTMLElement | null = null
    private themeStyleEl: HTMLStyleElement | null = null
    private colorSchemeMedia: MediaQueryList | null = null
    private readonly handleSystemThemeChange = (): void => {
        this.syncThemeVariables()
    }

    private readonly handleDocKeydown = (ev: KeyboardEvent): void => {
        if (ev.key !== 'Escape') {
            return
        }
        if (this.modalEl) {
            ev.preventDefault()
            this.closeModal(true)
            return
        }
        if (this.timelineOpen) {
            ev.preventDefault()
            this.setTimelineOpen(false)
            return
        }
        if (this.overviewOpen) {
            ev.preventDefault()
            this.setOverviewOpen(false, true)
        }
    }

    private readonly handleWindowKeyCapture = (ev: KeyboardEvent): void => {
        if (!this.shouldInterceptAiLockedInput()) {
            return
        }
        const target = ev.target as { closest?: (selector: string) => unknown } | null
        if (shouldAllowKeyInAiLockedView(target, ev.key, ev, { timelineOpen: this.timelineOpen })) {
            return
        }
        ev.preventDefault()
        ev.stopPropagation()
        ev.stopImmediatePropagation()
        if (ev.type === 'keydown') {
            this.nudgeTakeoverButton()
        }
    }

    private readonly handleWindowBlockingCapture = (ev: Event): void => {
        if (!this.shouldInterceptAiLockedInput()) {
            return
        }
        const target = ev.target as { closest?: (selector: string) => unknown } | null
        if (isInsideInteractiveOverlayInput(target)) {
            return
        }
        ev.preventDefault()
        ev.stopPropagation()
        ev.stopImmediatePropagation()
        this.nudgeTakeoverButton()
    }

    private latestSnapshot: SpaceSnapshot
    private latestApprovals: ApprovalRequestInfo[] = []
    private latestMcpStatus: McpServerStatus
    private mounted = false

    constructor (private readonly bridge: TabbySpaceBridge) {
        this.latestSnapshot = this.bridge.spaceManager.getSnapshot()
        this.latestMcpStatus = this.bridge.mcpServer.getStatus()
    }

    init (): void {
        if (typeof document === 'undefined') {
            return
        }
        if (this.subs.closed) {
            this.subs = new Subscription()
        }
        this.latestSnapshot = this.bridge.spaceManager.getSnapshot()
        this.latestMcpStatus = this.bridge.mcpServer.getStatus()
        this.injectStyles()
        this.syncThemeVariables()

        this.unsubSpace = this.bridge.spaceManager.subscribe(snapshot => {
            this.latestSnapshot = snapshot
            this.renderAll()
        })
        this.unsubActivityLog = this.bridge.activityLog?.subscribe(() => {
            if (!this.mounted) {
                return
            }
            this.renderTimelineAndHud()
            this.renderOverview()
            const active = this.latestSnapshot.spaces.find(s => s.id === this.latestSnapshot.activeSpaceId)
            if (active?.kind === 'agent' && this.agentBarEl) {
                const count = this.bridge.activityLog?.countForSpace(active.id) ?? 0
                const label = this.agentBarEl.querySelector('.ts-agent-bar-log-btn span:last-child')
                if (label) {
                    const t = this.bridge.t.bind(this.bridge)
                    label.textContent = count > 0 ? t('timeline.btnCount', { count }) : t('timeline.btnShort')
                }
            }
        }) ?? null
        this.unsubApproval = this.bridge.approvalManager.subscribe(pending => {
            this.latestApprovals = pending
            this.syncApprovalTicker()
            this.renderApprovals()
        })
        this.unsubMcp = this.bridge.mcpServer.subscribeStatus(status => {
            this.latestMcpStatus = status
            this.renderRail()
            this.renderTopTrigger()
            this.renderOverview()
            this.renderEmptyOverlay()
        })

        document.addEventListener('keydown', this.handleDocKeydown)
        this.bindAiLockWindowCapture()
        this.bindAppStreams()
        this.tryMount()
        if (!this.mounted) {
            let attempts = 0
            this.mountTimer = setInterval(() => {
                attempts++
                this.tryMount()
                if (this.mounted || attempts > 40) {
                    this.clearMountTimer()
                }
            }, 250)
        }
    }

    ngOnDestroy (): void {
        this.clearMountTimer()
        this.clearApprovalTicker()
        this.clearOverviewTicker()
        if (this.takeoverNudgeTimer) {
            clearTimeout(this.takeoverNudgeTimer)
            this.takeoverNudgeTimer = null
        }
        this.unbindAiLockWindowCapture()
        this.subs.unsubscribe()
        this.subs = new Subscription()
        this.overviewOpen = false
        this.timelineOpen = false
        this.unsubSpace?.()
        this.unsubActivityLog?.()
        this.unsubApproval?.()
        this.unsubMcp?.()
        this.tabBarObserver?.disconnect()
        this.colorSchemeMedia?.removeEventListener('change', this.handleSystemThemeChange)
        this.colorSchemeMedia = null
        this.themeStyleEl?.remove()
        this.themeStyleEl = null
        document.getElementById(TABBY_SPACE_STYLE_ID)?.remove()
        this.mounted = false
        document.removeEventListener('keydown', this.handleDocKeydown)
        this.closeModal(false)
        this.homeController?.dispose()
        this.overviewController?.dispose()
        this.homeController = null
        this.overviewController = null
        this.approvalNodes.clear()
        this.railButtons.clear()
        this.railDom = null
        this.fallbackAnchorEl?.remove()
        this.overviewEl?.remove()
        this.railEl?.remove()
        this.agentBarEl?.remove()
        this.shieldEl?.remove()
        this.shieldEl = null
        this.auroraController?.dispose()
        this.auroraController = null
        this.auroraEl?.remove()
        this.auroraEl = null
        this.hudController?.dispose()
        this.hudController = null
        this.timelineController = null
        this.manipCueEl?.remove()
        this.manipCueEl = null
        this.agentHudEl?.remove()
        this.agentHudEl = null
        this.timelineDrawerEl?.remove()
        this.timelineDrawerEl = null
        this.emptyEl?.remove()
        this.approvalStackEl?.remove()
        this.viewportEl?.classList.remove(
            'ts-host-viewport',
            'ts-home-visible',
            'ts-agent-bar-visible',
            'ts-rail-left',
            'ts-rail-right',
        )
    }

    toggleOverview (): void {
        if (!this.mounted) {
            this.tryMount()
        }
        this.setOverviewOpen(!this.overviewOpen, this.overviewOpen)
    }

    private bindAppStreams (): void {
        this.subs.add(this.bridge.app.ready$.subscribe(() => this.tryMount()))
        this.subs.add(this.bridge.app.tabsChanged$.subscribe(() => this.syncTabHeaderVisibility()))
        this.subs.add(this.bridge.app.tabOpened$.subscribe(() => {
            queueMicrotask(() => this.renderAll())
        }))
        this.subs.add(this.bridge.app.tabClosed$.subscribe(() => {
            queueMicrotask(() => this.renderAll())
        }))
        this.subs.add(this.bridge.app.activeTabChange$.subscribe(() => {
            this.renderAll()
        }))
        this.subs.add(this.bridge.config.ready$.subscribe(() => {
            this.syncThemeVariables()
            queueMicrotask(() => this.syncThemeVariables())
        }))
        this.subs.add(this.bridge.config.changed$.subscribe(() => {
            this.syncThemeVariables()
            queueMicrotask(() => this.syncThemeVariables())
            this.homeController?.invalidateProfiles()
            this.applyLayoutClasses()
            this.renderAll()
        }))
        if (this.bridge.themes?.themeChanged$) {
            this.subs.add(this.bridge.themes.themeChanged$.subscribe(() => {
                queueMicrotask(() => this.syncThemeVariables())
            }))
        }
        if (this.bridge.platform?.themeChanged$) {
            this.subs.add(this.bridge.platform.themeChanged$.subscribe(() => {
                queueMicrotask(() => this.syncThemeVariables())
            }))
        }
        if (this.bridge.locale?.localeChanged$) {
            this.subs.add(this.bridge.locale.localeChanged$.subscribe(() => {
                this.renderAll()
            }))
        }
        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            this.colorSchemeMedia = window.matchMedia('(prefers-color-scheme: dark)')
            this.colorSchemeMedia.addEventListener('change', this.handleSystemThemeChange)
        }
    }

    private injectStyles (): void {
        if (!document.getElementById(TABBY_SPACE_STYLE_ID)) {
            const style = document.createElement('style')
            style.id = TABBY_SPACE_STYLE_ID
            style.textContent = TABBY_SPACE_CSS
            document.head.appendChild(style)
        }
        const existingTheme = document.getElementById(TABBY_SPACE_THEME_STYLE_ID) as HTMLStyleElement | null
        if (existingTheme) {
            this.themeStyleEl = existingTheme
            return
        }
        const themeStyle = document.createElement('style')
        themeStyle.id = TABBY_SPACE_THEME_STYLE_ID
        document.head.appendChild(themeStyle)
        this.themeStyleEl = themeStyle
    }

    private syncThemeVariables (): void {
        if (!this.themeStyleEl) {
            return
        }
        const palette = this.bridge.getActiveThemePalette()
        const css = buildThemeOverrideCss(palette)
        if (this.themeStyleEl.textContent !== css) {
            this.themeStyleEl.textContent = css
        }
        if (this.mounted) {
            this.renderAgentSurface()
        }
    }

    private tryMount (): void {
        if (this.mounted) {
            return
        }
        const targets = this.resolveHostContainers()
        if (!targets) {
            return
        }

        this.shellEl = targets.shell
        this.viewportEl = targets.viewport
        this.viewportEl.classList.add('ts-host-viewport')
        this.createOverlayNodes(this.viewportEl)
        this.overviewController = new SpaceOverviewController()
        this.homeController = new SpaceHomeController(this.bridge, {
            onOpenOverview: () => this.setOverviewOpen(true, false),
            onCreateSpace: () => this.handleCreateSpaceRequest(),
            onEditSpace: space => this.openSpaceModal(space),
        })
        this.ensureTopTriggerMounted()

        const tabsContainer = this.shellEl.querySelector('.tab-bar > .tabs')
        if (tabsContainer) {
            this.tabBarObserver = new MutationObserver(() => {
                this.syncTabHeaderVisibility()
            })
            this.tabBarObserver.observe(tabsContainer, { childList: true })
        }

        this.mounted = true
        this.clearMountTimer()
        this.applyLayoutClasses()
        this.renderAll()
    }

    private resolveHostContainers (): { shell: HTMLElement, viewport: HTMLElement } | null {
        const tabBar = document.querySelector('app-root .tab-bar') as HTMLElement | null
        const shell = (tabBar?.parentElement
            ?? document.querySelector('app-root > .content')
            ?? document.querySelector('app-root .content')) as HTMLElement | null
        if (!shell) {
            return null
        }
        const viewport = (shell.querySelector(':scope > .content')
            ?? document.querySelector('app-root start-page')?.parentElement
            ?? document.querySelector('app-root tab-body')?.parentElement
            ?? shell) as HTMLElement
        return { shell, viewport }
    }

    private createOverlayNodes (viewport: HTMLElement): void {
        this.railEl = document.createElement('aside')
        this.railEl.className = 'ts-rail'
        this.railEl.setAttribute('aria-label', 'Tabby Spaces')
        viewport.appendChild(this.railEl)

        this.agentBarEl = document.createElement('div')
        this.agentBarEl.className = 'ts-agent-bar'
        this.agentBarEl.style.display = 'none'
        viewport.appendChild(this.agentBarEl)

        this.shieldEl = this.createAgentShieldLayer()
        viewport.appendChild(this.shieldEl)

        this.manipCueEl = document.createElement('div')
        this.manipCueEl.className = 'ts-agent-manip-cue'
        this.manipCueEl.setAttribute('aria-hidden', 'true')
        viewport.appendChild(this.manipCueEl)

        this.agentHudEl = document.createElement('div')
        this.agentHudEl.className = 'ts-agent-hud'
        this.agentHudEl.style.display = 'none'
        viewport.appendChild(this.agentHudEl)

        this.timelineDrawerEl = document.createElement('aside')
        this.timelineDrawerEl.className = 'ts-timeline-drawer'
        this.timelineDrawerEl.setAttribute('aria-label', this.bridge.t('timeline.title'))
        this.timelineDrawerEl.style.display = 'none'
        this.timelineDrawerEl.addEventListener('wheel', ev => ev.stopPropagation(), { passive: true })
        viewport.appendChild(this.timelineDrawerEl)

        this.hudController = new AgentManipulationHudController({
            onOpenTimeline: (spaceId, entryId) => this.openTimeline('space', spaceId, entryId),
        })
        this.timelineController = new AgentTimelineDrawerController({
            onClose: () => this.setTimelineOpen(false),
            onScopeChange: () => this.renderTimelineAndHud(),
            onSpaceFilterChange: () => this.renderTimelineAndHud(),
            onCopyText: text => {
                if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                    void navigator.clipboard.writeText(text)
                }
            },
        })

        const auroraLayer = createAgentAuroraLayer()
        this.auroraEl = auroraLayer.root
        this.auroraController = new AuroraWebglController(auroraLayer.canvas, {
            onSupportChange: () => {
                if (this.mounted) {
                    this.renderAgentSurface()
                }
            },
        })
        viewport.appendChild(this.auroraEl)

        this.emptyEl = document.createElement('div')
        this.emptyEl.className = 'ts-empty-space'
        this.emptyEl.style.display = 'none'
        viewport.appendChild(this.emptyEl)

        this.approvalStackEl = document.createElement('div')
        this.approvalStackEl.className = 'ts-approval-stack'
        viewport.appendChild(this.approvalStackEl)

        this.overviewEl = document.createElement('div')
        this.overviewEl.className = isMacPlatform() ? 'ts-overview ts-platform-macos' : 'ts-overview'
        this.overviewEl.setAttribute('role', 'dialog')
        this.overviewEl.setAttribute('aria-modal', 'true')
        this.overviewEl.setAttribute('aria-label', this.bridge.t('overview.dialogAria'))
        this.overviewEl.style.display = 'none'
        this.overviewEl.addEventListener('click', ev => {
            const target = ev.target as HTMLElement | null
            if (target === this.overviewEl || target?.classList.contains('ts-ov-body') || target?.classList.contains('ts-ov-grid')) {
                this.setOverviewOpen(false, true)
            }
        })
        document.body.appendChild(this.overviewEl)
    }

    private applyLayoutClasses (): void {
        if (!this.viewportEl || !this.railEl) {
            return
        }
        const cfg = this.bridge.getConfig()
        this.railEl.style.display = cfg.railVisible ? 'flex' : 'none'
        this.viewportEl.classList.toggle('ts-rail-left', cfg.railVisible && cfg.railPosition !== 'right')
        this.viewportEl.classList.toggle('ts-rail-right', cfg.railVisible && cfg.railPosition === 'right')
    }

    private renderAll (): void {
        if (!this.mounted) {
            return
        }
        this.applyLayoutClasses()
        this.ensureTopTriggerMounted()
        this.syncTabHeaderVisibility()
        this.renderTopTrigger()
        this.renderOverview()
        this.renderRail()
        this.renderAgentSurface()
        this.renderEmptyOverlay()
        this.renderApprovals()
    }

    private ensureTopTriggerMounted (): void {
        if (!this.shellEl) {
            return
        }
        const nativeMarker = this.shellEl.querySelector('.tab-bar [data-ts-space-trigger="1"]')
            ?? document.querySelector('.tab-bar [data-ts-space-trigger="1"]')
        const nativeBtn = nativeMarker?.closest('button') as HTMLButtonElement | null
        if (nativeBtn && nativeBtn.isConnected) {
            if (this.fallbackAnchorEl) {
                this.fallbackAnchorEl.remove()
                this.fallbackAnchorEl = null
            }
            this.topTriggerBtn = nativeBtn
            return
        }
        if (this.topTriggerBtn?.isConnected) {
            return
        }
        const rightGroup = this.findRightToolbarGroup(this.shellEl)
        if (!rightGroup) {
            return
        }
        const anchor = document.createElement('div')
        anchor.className = 'd-flex ts-top-anchor'
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.addEventListener('click', ev => {
            ev.stopPropagation()
            this.setOverviewOpen(!this.overviewOpen, this.overviewOpen)
        })
        anchor.appendChild(btn)
        rightGroup.insertBefore(anchor, rightGroup.firstChild)
        this.fallbackAnchorEl = anchor
        this.topTriggerBtn = btn
    }

    private findRightToolbarGroup (shell: HTMLElement): HTMLElement | null {
        const direct = shell.querySelector('.tab-bar > .btn-space ~ .btn-group.background') as HTMLElement | null
        if (direct) {
            return direct
        }
        const groups = shell.querySelectorAll('.tab-bar > .btn-group.background')
        return groups.length > 0 ? groups[groups.length - 1] as HTMLElement : null
    }

    private setOverviewOpen (open: boolean, restoreFocus = false): void {
        const changed = this.overviewOpen !== open
        this.overviewOpen = open
        if (!open) {
            this.overviewController?.closeMenus()
            if (this.timelineOpen && this.timelineDrawerEl && this.viewportEl && this.timelineDrawerEl.parentElement !== this.viewportEl) {
                this.viewportEl.appendChild(this.timelineDrawerEl)
            }
        }
        this.syncOverviewTicker()
        this.renderTopTrigger()
        this.renderOverview()
        this.renderTimelineAndHud()
        if (changed && open) {
            this.overviewController?.focusActiveTile(this.latestSnapshot.activeSpaceId)
        } else if (changed && !open && restoreFocus) {
            this.topTriggerBtn?.focus()
        }
    }

    openTimeline (scope: TimelineScope, spaceId: string | null = null, focusEntryId?: string | null): void {
        if (!this.mounted) {
            this.tryMount()
        }
        this.timelineController?.open({ scope, spaceId, focusEntryId })
        this.setTimelineOpen(true)
    }

    private setTimelineOpen (open: boolean): void {
        this.timelineOpen = open
        this.mountTimelineDrawerTarget()
        this.renderTimelineAndHud()
    }

    private mountTimelineDrawerTarget (): void {
        if (!this.timelineDrawerEl) {
            return
        }
        const host = this.overviewOpen && this.overviewEl ? this.overviewEl : this.viewportEl
        if (host && this.timelineDrawerEl.parentElement !== host) {
            host.appendChild(this.timelineDrawerEl)
        }
    }

    private renderTimelineAndHud (): void {
        if (!this.mounted) {
            return
        }
        const activityLog = this.bridge.activityLog
        if (!activityLog) {
            return
        }
        this.mountTimelineDrawerTarget()
        const active = this.latestSnapshot.spaces.find(s => s.id === this.latestSnapshot.activeSpaceId) ?? null
        const liveSpaceIds = new Set(this.latestSnapshot.spaces.map(s => s.id))
        const t = this.bridge.t.bind(this.bridge)
        if (this.agentHudEl && this.manipCueEl && this.hudController) {
            this.hudController.sync(this.agentHudEl, this.manipCueEl, {
                activeSpace: active,
                enabled: this.bridge.getConfig().activityHudVisible,
                drawerOpen: this.timelineOpen || this.overviewOpen,
                activityLog,
                t,
            })
        }
        if (this.timelineDrawerEl && this.timelineController) {
            this.timelineDrawerEl.setAttribute('aria-label', t('timeline.title'))
            this.timelineController.sync(this.timelineDrawerEl, {
                open: this.timelineOpen,
                activeSpaceId: active?.id ?? null,
                liveSpaceIds,
                activityLog,
                t,
                onRerender: () => this.renderTimelineAndHud(),
            })
        }
    }

    private renderTopTrigger (): void {
        if (!this.topTriggerBtn) {
            return
        }
        renderTopTriggerButton(
            this.topTriggerBtn,
            this.latestSnapshot,
            this.latestMcpStatus,
            this.overviewOpen,
            this.bridge.t.bind(this.bridge),
        )
    }

    private renderOverview (): void {
        if (!this.overviewEl || !this.overviewController) {
            return
        }
        this.overviewEl.setAttribute('aria-label', this.bridge.t('overview.dialogAria'))
        if (!this.overviewOpen) {
            this.overviewEl.style.display = 'none'
            return
        }
        this.overviewEl.style.display = 'flex'
        this.overviewController.sync(this.overviewEl, this.bridge, this.latestSnapshot, this.latestMcpStatus, {
            onCreateSpace: () => this.handleCreateSpaceRequest(),
            onEditSpace: space => this.openSpaceModal(space),
            onCloseOverview: () => this.setOverviewOpen(false, true),
            onOpenTimeline: spaceId => this.openTimeline(spaceId ? 'space' : 'all', spaceId ?? null),
        })
    }

    private syncOverviewTicker (): void {
        if (this.overviewOpen && !this.overviewRefreshTimer) {
            this.overviewRefreshTimer = setInterval(() => {
                if (this.overviewOpen && !this.modalEl) {
                    this.renderOverview()
                }
            }, 1500)
        } else if (!this.overviewOpen) {
            this.clearOverviewTicker()
        }
    }

    private clearOverviewTicker (): void {
        if (this.overviewRefreshTimer) {
            clearInterval(this.overviewRefreshTimer)
            this.overviewRefreshTimer = null
        }
    }

    private syncTabHeaderVisibility (): void {
        if (!this.shellEl) {
            return
        }
        const activeSpaceId = this.latestSnapshot.activeSpaceId
        const activeSpace = this.latestSnapshot.spaces.find(s => s.id === activeSpaceId)
        const aiLocked = isSpaceAiControlled(activeSpace)
        const openingBgAgentTab = this.bridge.isOpeningBackgroundAgentTab?.() ?? false
        const headers = Array.from(this.shellEl.querySelectorAll('.tab-bar > .tabs > tab-header')) as HTMLElement[]
        const tabs = this.bridge.app.tabs

        for (let i = 0; i < headers.length; i++) {
            const headerEl = headers[i]
            const tab = this.resolveTabForHeader(headerEl, tabs[i])
            if (!tab) {
                headerEl.classList.remove('tabby-space-hidden', 'tabby-space-ai-locked')
                continue
            }
            const tabId = this.bridge.getTabId(tab)
            const record = this.bridge.spaceManager.getTab(tabId)
            const belongsHere = record ? record.spaceId === activeSpaceId : !openingBgAgentTab
            headerEl.classList.toggle('tabby-space-hidden', !belongsHere)
            headerEl.classList.toggle('tabby-space-ai-locked', belongsHere && aiLocked)
        }
    }

    private resolveTabForHeader (el: HTMLElement, fallbackTab: any): any {
        const ng = (window as unknown as { ng?: { getComponent?: (node: Element) => { tab?: unknown } | null } }).ng
        const comp = ng?.getComponent?.(el)
        return comp?.tab ?? fallbackTab ?? null
    }

    private renderRail (): void {
        if (!this.railEl) {
            return
        }
        const dom = this.ensureRailDom(this.railEl)
        const { activeSpaceId, spaces, tabs } = this.latestSnapshot
        const tabCounts = new Map<string, number>()
        for (const t of tabs) {
            tabCounts.set(t.spaceId, (tabCounts.get(t.spaceId) ?? 0) + 1)
        }

        const liveIds = new Set(spaces.map(s => s.id))
        for (const [id, refs] of this.railButtons.entries()) {
            if (!liveIds.has(id)) {
                refs.btn.remove()
                this.railButtons.delete(id)
            }
        }

        const userSpaces = spaces.filter(s => s.kind === 'user')
        const agentSpaces = spaces.filter(s => s.kind === 'agent')

        this.syncRailGroupButtons(dom.userGroup, userSpaces, activeSpaceId, tabCounts, dom.addBtn)
        dom.addBtn.title = this.bridge.t('rail.addTitle')

        const showAgents = agentSpaces.length > 0
        dom.divider.style.display = showAgents ? 'block' : 'none'
        dom.agentGroup.style.display = showAgents ? 'flex' : 'none'
        if (showAgents) {
            this.syncRailGroupButtons(dom.agentGroup, agentSpaces, activeSpaceId, tabCounts, null)
        }

        this.syncRailMcpBadge(dom)
    }

    private ensureRailDom (rail: HTMLElement): RailDomRefs {
        if (this.railDom && this.railDom.userGroup.parentElement === rail) {
            return this.railDom
        }
        rail.replaceChildren()
        this.railButtons.clear()

        const userGroup = document.createElement('div')
        userGroup.className = 'ts-rail-group'

        const addBtn = document.createElement('button')
        addBtn.type = 'button'
        addBtn.className = 'ts-add-btn'
        addBtn.textContent = '+'
        addBtn.addEventListener('click', ev => {
            if (ev.detail > 0) {
                addBtn.blur()
            }
            this.handleCreateSpaceRequest()
        })
        userGroup.appendChild(addBtn)

        const divider = document.createElement('div')
        divider.className = 'ts-rail-divider'

        const agentGroup = document.createElement('div')
        agentGroup.className = 'ts-rail-group'

        const spacer = document.createElement('div')
        spacer.className = 'ts-rail-spacer'

        const mcpBadge = document.createElement('div')
        mcpBadge.className = 'ts-mcp-indicator'
        const mcpLed = document.createElement('span')
        mcpLed.className = 'ts-led'
        const mcpLabel = document.createElement('span')
        mcpLabel.textContent = 'MCP'
        mcpBadge.append(mcpLed, mcpLabel)

        rail.append(userGroup, divider, agentGroup, spacer, mcpBadge)
        this.railDom = {
            userGroup,
            addBtn,
            divider,
            agentGroup,
            spacer,
            mcpBadge,
            mcpLed,
            mcpLabel,
        }
        return this.railDom
    }

    private syncRailGroupButtons (
        groupEl: HTMLDivElement,
        spaces: SpaceRecord[],
        activeSpaceId: string,
        tabCounts: Map<string, number>,
        trailingNode: HTMLElement | null,
    ): void {
        for (let i = 0; i < spaces.length; i++) {
            const space = spaces[i]
            let refs = this.railButtons.get(space.id)
            if (!refs) {
                refs = this.createSpaceButtonRefs(space)
                this.railButtons.set(space.id, refs)
            }
            this.patchSpaceButtonRefs(refs, space, activeSpaceId === space.id, tabCounts.get(space.id) ?? 0)
            const expectedAnchor = groupEl.children[i] ?? null
            if (expectedAnchor !== refs.btn) {
                groupEl.insertBefore(refs.btn, trailingNode && expectedAnchor === trailingNode ? trailingNode : expectedAnchor)
            }
        }
        if (trailingNode && groupEl.lastElementChild !== trailingNode) {
            groupEl.appendChild(trailingNode)
        }
    }

    private syncRailMcpBadge (dom: RailDomRefs): void {
        const t = this.bridge.t.bind(this.bridge)
        const isRunning = this.latestMcpStatus.state === 'running'
        const isError = this.latestMcpStatus.state === 'port_in_use' || this.latestMcpStatus.state === 'error'
        dom.mcpBadge.classList.toggle('is-running', isRunning)
        dom.mcpBadge.classList.toggle('is-error', isError)
        if (isRunning) {
            dom.mcpBadge.title = `${t('mcp.running')}: ${this.latestMcpStatus.mcpUrl}`
        } else if (isError) {
            dom.mcpBadge.title = this.latestMcpStatus.error ?? t('mcp.error')
        } else {
            dom.mcpBadge.title = t('mcp.stopped')
        }
    }

    private createSpaceButtonRefs (space: SpaceRecord): RailButtonRefs {
        const spaceId = space.id
        const isUserSpace = space.kind === 'user'
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'ts-space-btn'

        const head = document.createElement('span')
        head.className = 'ts-space-head'
        const dot = document.createElement('span')
        dot.className = 'ts-space-dot'
        const code = document.createElement('span')
        head.append(dot, code)

        const count = document.createElement('span')
        count.className = 'ts-space-count'
        btn.append(head, count)

        btn.addEventListener('click', ev => {
            if (ev.detail > 0) {
                btn.blur()
            }
            this.bridge.switchToSpace(spaceId)
        })
        if (isUserSpace) {
            btn.addEventListener('contextmenu', ev => {
                ev.preventDefault()
                const live = this.latestSnapshot.spaces.find(s => s.id === spaceId)
                if (live) {
                    this.openSpaceModal(live)
                }
            })
        }
        return { btn, head, dot, code, count }
    }

    private patchSpaceButtonRefs (
        refs: RailButtonRefs,
        space: SpaceRecord,
        isActive: boolean,
        tabCount: number,
    ): void {
        const t = this.bridge.t.bind(this.bridge)
        const isDelegated = space.kind === 'agent' && space.ownership === 'agentDelegatedToUser'
        const isAgentBusy = space.kind === 'agent' && space.ownership === 'agent' && space.activity.busy

        refs.btn.style.setProperty('--ts-accent', space.color)
        refs.btn.classList.toggle('is-active', isActive)
        refs.btn.classList.toggle('is-delegated', isDelegated)
        refs.btn.classList.toggle('is-agent-busy', isAgentBusy)

        const statusLabel = describeSpaceRailStatus(space, t)
        const nextTitle = t('rail.tabCountTitle', { name: space.name, count: tabCount, status: statusLabel })
        if (refs.btn.title !== nextTitle) {
            refs.btn.title = nextTitle
        }

        const nextCode = space.icon
        if (refs.code.textContent !== nextCode) {
            refs.code.textContent = nextCode
        }
        if (refs.dot.parentElement !== refs.head) {
            refs.head.insertBefore(refs.dot, refs.code)
        }

        const nextSubLabel = isAgentBusy ? t('rail.busyShort') : String(tabCount)
        if (refs.count.textContent !== nextSubLabel) {
            refs.count.textContent = nextSubLabel
        }
    }

    private renderAgentSurface (): void {
        if (!this.agentBarEl) {
            return
        }
        const active = this.latestSnapshot.spaces.find(s => s.id === this.latestSnapshot.activeSpaceId)
        if (!active || active.kind !== 'agent') {
            this.viewportEl?.classList.remove('ts-agent-bar-visible')
            this.agentBarEl.style.display = 'none'
            this.syncAgentShield(null)
            this.syncAgentAurora(null)
            this.renderTimelineAndHud()
            return
        }

        this.viewportEl?.classList.add('ts-agent-bar-visible')
        const bar = this.agentBarEl
        bar.style.display = 'flex'
        bar.style.setProperty('--ts-accent', active.color)
        bar.className = resolveAgentBarClass(active)
        bar.replaceChildren(
            this.buildAgentBarLeft(active),
            this.buildAgentBarCenter(active),
            this.buildAgentBarActions(active),
        )
        this.syncAgentShield(active)
        this.syncAgentAurora(active)
        this.renderTimelineAndHud()
    }

    private syncAgentShield (active: SpaceRecord | null): void {
        if (!this.shieldEl) {
            return
        }
        const locked = isSpaceAiControlled(active)
        this.shieldEl.style.display = locked ? 'block' : 'none'
        if (locked) {
            const focusedEl = document.activeElement as HTMLElement | null
            if (focusedEl && (focusedEl.closest('tab-body') || focusedEl.closest('.ts-empty-space'))) {
                focusedEl.blur()
            }
        }
    }

    private shouldInterceptAiLockedInput (): boolean {
        if (!this.mounted || this.overviewOpen || Boolean(this.modalEl)) {
            return false
        }
        const active = this.latestSnapshot.spaces.find(s => s.id === this.latestSnapshot.activeSpaceId)
        return isSpaceAiControlled(active)
    }

    private bindAiLockWindowCapture (): void {
        if (typeof window === 'undefined') {
            return
        }
        window.addEventListener('keydown', this.handleWindowKeyCapture, true)
        window.addEventListener('keyup', this.handleWindowKeyCapture, true)
        window.addEventListener('keypress', this.handleWindowKeyCapture, true)
        window.addEventListener('beforeinput', this.handleWindowBlockingCapture, true)
        window.addEventListener('paste', this.handleWindowBlockingCapture, true)
        window.addEventListener('drop', this.handleWindowBlockingCapture, true)
    }

    private unbindAiLockWindowCapture (): void {
        if (typeof window === 'undefined') {
            return
        }
        window.removeEventListener('keydown', this.handleWindowKeyCapture, true)
        window.removeEventListener('keyup', this.handleWindowKeyCapture, true)
        window.removeEventListener('keypress', this.handleWindowKeyCapture, true)
        window.removeEventListener('beforeinput', this.handleWindowBlockingCapture, true)
        window.removeEventListener('paste', this.handleWindowBlockingCapture, true)
        window.removeEventListener('drop', this.handleWindowBlockingCapture, true)
    }

    private createAgentShieldLayer (): HTMLDivElement {
        const shield = document.createElement('div')
        shield.className = 'ts-agent-shield'
        shield.setAttribute('aria-hidden', 'true')
        shield.style.display = 'none'
        const blockPointer = (ev: Event): void => {
            ev.preventDefault()
            ev.stopPropagation()
            if (ev.type === 'mousedown' || ev.type === 'contextmenu') {
                this.nudgeTakeoverButton()
            }
        }
        for (const evt of ['mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'wheel', 'dragstart', 'dragenter', 'dragover', 'drop']) {
            shield.addEventListener(evt, blockPointer)
        }
        return shield
    }

    private nudgeTakeoverButton (): void {
        const btn = this.agentBarEl?.querySelector('.ts-takeover-btn') as HTMLButtonElement | null
        if (!btn) {
            return
        }
        btn.classList.add('is-nudge')
        if (this.takeoverNudgeTimer) {
            clearTimeout(this.takeoverNudgeTimer)
        }
        this.takeoverNudgeTimer = setTimeout(() => {
            btn.classList.remove('is-nudge')
            this.takeoverNudgeTimer = null
        }, 420)
    }

    private syncAgentAurora (active: SpaceRecord | null): void {
        if (!this.auroraEl) {
            return
        }
        if (!active || active.kind !== 'agent' || active.ownership === 'user') {
            this.auroraController?.sync({ active: false, mode: 'standby', scheme: 'dark' })
            this.auroraEl.style.display = 'none'
            this.auroraEl.className = 'ts-agent-aurora'
            return
        }
        const tabTokens = this.bridge.getActiveAuroraTokens?.() ?? null
        const palette = this.bridge.getActiveThemePalette?.() ?? null
        const hasActiveSpaceTabs = this.latestSnapshot.tabs.some(tab => tab.spaceId === active.id)
        const scheme = resolveAuroraColorScheme({
            palette,
            tabAuroraTokens: tabTokens,
            hasActiveSpaceTabs,
            fallbackScheme: typeof document !== 'undefined' && document.body?.classList.contains('theme-light') ? 'light' : 'dark',
        })
        const mode = resolveAgentAuroraMode(active)
        const webglSupported = this.auroraController?.isSupported() ?? false

        this.auroraEl.style.display = 'block'
        this.auroraEl.style.setProperty('--ts-accent', active.color)
        applyAuroraInlineTokens(this.auroraEl, hasActiveSpaceTabs ? tabTokens : null)
        this.auroraEl.className = resolveAgentAuroraClass(active, scheme, webglSupported)
        this.auroraController?.sync({ active: true, mode, scheme })
    }

    private buildAgentBarLeft (active: SpaceRecord): HTMLDivElement {
        const left = document.createElement('div')
        left.className = 'ts-agent-bar-left'

        const accent = document.createElement('span')
        accent.className = 'ts-accent-bar'
        const name = document.createElement('span')
        name.className = 'ts-agent-bar-name'
        name.textContent = active.name

        const state = document.createElement('span')
        state.className = 'ts-agent-bar-state'
        if (active.ownership === 'agentDelegatedToUser') {
            state.appendChild(wrapSvgIcon(createWarnTriangleSvg()))
        } else if (active.ownership !== 'user' && active.activity.busy) {
            state.appendChild(wrapSvgIcon(createPulseSvg()))
        } else if (active.ownership !== 'user') {
            state.appendChild(wrapSvgIcon(createTerminalPromptSvg()))
        }
        const stateText = document.createElement('span')
        stateText.textContent = describeAgentBarState(active, this.bridge.t.bind(this.bridge))
        state.appendChild(stateText)

        left.append(accent, name, state)
        return left
    }

    private buildAgentBarCenter (active: SpaceRecord): HTMLDivElement {
        const t = this.bridge.t.bind(this.bridge)
        const center = document.createElement('div')
        center.className = 'ts-agent-bar-center'
        if (active.ownership === 'agentDelegatedToUser') {
            center.textContent = active.handOffReason ?? t('agent.delegatedHint')
        } else if (active.ownership === 'user') {
            center.textContent = t('agent.pausedHint')
        } else if (active.activity.busy) {
            center.textContent = active.activity.summary ?? active.activity.tool ?? t('agent.runningHint')
        } else {
            const latest = this.bridge.activityLog?.getLatestForSpace(active.id)
            if (latest) {
                const btn = document.createElement('button')
                btn.type = 'button'
                btn.className = 'ts-agent-bar-center-btn'
                btn.title = t('timeline.btnTitle')
                btn.textContent = `${formatClockTime(latest.startedAt)} · ${latest.command || latest.path || latest.summary}`
                btn.addEventListener('click', () => this.openTimeline('space', active.id, latest.id))
                center.appendChild(btn)
            } else {
                center.textContent = ''
            }
        }
        return center
    }

    private buildAgentBarActions (active: SpaceRecord): HTMLDivElement {
        const t = this.bridge.t.bind(this.bridge)
        const actions = document.createElement('div')
        actions.className = 'ts-agent-bar-actions'

        const count = this.bridge.activityLog?.countForSpace(active.id) ?? 0
        const logBtn = document.createElement('button')
        logBtn.type = 'button'
        logBtn.className = this.timelineOpen
            ? 'ts-btn ts-btn-primary ts-agent-bar-log-btn'
            : 'ts-btn ts-btn-ghost ts-agent-bar-log-btn'
        logBtn.title = t('timeline.btnTitle')
        logBtn.appendChild(wrapSvgIcon(createHistorySvg()))
        const logLabel = document.createElement('span')
        logLabel.textContent = count > 0 ? t('timeline.btnCount', { count }) : t('timeline.btnShort')
        logBtn.appendChild(logLabel)
        logBtn.addEventListener('click', () => {
            if (this.timelineOpen) {
                this.setTimelineOpen(false)
            } else {
                this.openTimeline('space', active.id)
            }
        })
        actions.appendChild(logBtn)

        const effectiveApproval = this.bridge.getEffectiveApprovalMode(active)
        const modeBtn = document.createElement('button')
        modeBtn.type = 'button'
        modeBtn.className = effectiveApproval === 'approve'
            ? 'ts-btn ts-btn-latch is-approve'
            : 'ts-btn ts-btn-latch is-auto'
        modeBtn.textContent = effectiveApproval === 'approve'
            ? t('agent.spaceApprovalApprove')
            : t('agent.spaceApprovalAuto')
        modeBtn.title = t('agent.spaceApprovalTitle')
        modeBtn.addEventListener('click', () => {
            const next = effectiveApproval === 'approve' ? 'auto' : 'approve'
            this.bridge.spaceManager.setSpaceApprovalOverride(active.id, next)
        })
        actions.appendChild(modeBtn)

        const ctrlBtn = document.createElement('button')
        ctrlBtn.type = 'button'
        if (active.ownership === 'agent') {
            ctrlBtn.className = 'ts-btn ts-btn-warn ts-takeover-btn'
            ctrlBtn.textContent = t('overview.takeControl')
            ctrlBtn.addEventListener('click', () => this.bridge.takeControlByUser(active.id))
        } else {
            ctrlBtn.className = 'ts-btn ts-btn-primary'
            ctrlBtn.textContent = t('overview.returnAgent')
            ctrlBtn.addEventListener('click', () => this.bridge.returnControlToAgent(active.id))
        }
        actions.appendChild(ctrlBtn)
        return actions
    }

    private renderEmptyOverlay (): void {
        if (!this.emptyEl || !this.homeController) {
            return
        }
        const active = this.latestSnapshot.spaces.find(s => s.id === this.latestSnapshot.activeSpaceId)
        const tabCount = this.latestSnapshot.tabs.filter(t => t.spaceId === this.latestSnapshot.activeSpaceId).length
        if (!active || tabCount > 0) {
            this.viewportEl?.classList.remove('ts-home-visible')
            this.homeController.hide(this.emptyEl)
            return
        }

        // Prevent keystrokes from leaking into a hidden inactive space's terminal behind the empty view.
        const focusedEl = document.activeElement as HTMLElement | null
        if (focusedEl && focusedEl.closest('tab-body')) {
            focusedEl.blur()
        }

        this.viewportEl?.classList.add('ts-home-visible')
        this.emptyEl.style.display = 'flex'
        this.homeController.sync(this.emptyEl, active, this.latestSnapshot, this.latestMcpStatus)
    }

    private renderApprovals (): void {
        if (!this.approvalStackEl) {
            return
        }
        const stack = this.approvalStackEl
        const liveIds = new Set(this.latestApprovals.map(req => req.id))
        for (const [id, refs] of this.approvalNodes.entries()) {
            if (!liveIds.has(id)) {
                refs.card.remove()
                this.approvalNodes.delete(id)
            }
        }
        this.syncOtherSpaceApprovalBanner(stack)

        const now = Date.now()
        const localeKey = `${this.bridge.getResolvedLanguage()}:${this.bridge.getConfig().customLocaleJson}`
        for (const req of this.latestApprovals) {
            const showAllowSpace = this.shouldShowAllowSpace(req)
            let refs = this.approvalNodes.get(req.id)
            if (refs && (refs.localeKey !== localeKey || refs.showAllowSpace !== showAllowSpace)) {
                refs.card.remove()
                this.approvalNodes.delete(req.id)
                refs = undefined
            }
            if (!refs) {
                refs = this.createApprovalNode(req, localeKey)
                this.approvalNodes.set(req.id, refs)
                stack.appendChild(refs.card)
            }
            this.updateApprovalCountdown(refs, req, now)
        }
    }

    private shouldShowAllowSpace (req: ApprovalRequestInfo): boolean {
        const targetSpace = this.latestSnapshot.spaces.find(s => s.id === req.spaceId)
        const alreadyAuto = targetSpace ? this.bridge.getEffectiveApprovalMode(targetSpace) === 'auto' : false
        return !req.mandatory && !alreadyAuto
    }

    private syncOtherSpaceApprovalBanner (stack: HTMLElement): void {
        const activeSpaceId = this.latestSnapshot.activeSpaceId
        const others = this.latestApprovals.filter(req => req.spaceId !== activeSpaceId)
        if (others.length === 0) {
            this.approvalBannerEl?.remove()
            this.approvalBannerEl = null
            return
        }
        const names = Array.from(new Set(others.map(req => req.spaceName))).join(', ')
        if (!this.approvalBannerEl) {
            this.approvalBannerEl = document.createElement('div')
            this.approvalBannerEl.className = 'ts-approval-other-banner'
            stack.prepend(this.approvalBannerEl)
        }
        this.approvalBannerEl.textContent = this.bridge.t('approval.otherSpaces', {
            count: others.length,
            names,
        })
    }

    private createApprovalNode (req: ApprovalRequestInfo, localeKey: string): ApprovalNodeRefs {
        const t = this.bridge.t.bind(this.bridge)
        const card = document.createElement('div')
        card.className = 'ts-approval-card'

        const head = document.createElement('div')
        head.className = 'ts-approval-head'

        const meta = document.createElement('div')
        meta.className = 'ts-approval-meta'
        const warnIcon = wrapSvgIcon(createWarnTriangleSvg())
        const label = document.createElement('span')
        const spaceTag = `${req.spaceName}${req.tabLabel ? ` (${req.tabLabel})` : ''}`
        label.textContent = t(req.mandatory ? 'approval.headerMandatory' : 'approval.header', { space: spaceTag })
        const toolTag = document.createElement('span')
        toolTag.className = 'ts-approval-tool'
        toolTag.textContent = req.tool
        meta.append(warnIcon, label, toolTag)

        const timerEl = document.createElement('span')
        timerEl.className = 'ts-approval-timer'
        head.append(meta, timerEl)

        const detail = document.createElement('pre')
        detail.className = 'ts-approval-detail'
        detail.textContent = req.detail

        const actions = document.createElement('div')
        actions.className = 'ts-approval-actions'

        const decisionGroup = document.createElement('div')
        decisionGroup.className = 'ts-approval-decision-group'
        const denyBtn = document.createElement('button')
        denyBtn.type = 'button'
        denyBtn.className = 'ts-btn ts-btn-danger'
        denyBtn.textContent = t('approval.deny')
        denyBtn.addEventListener('click', () => this.bridge.decideApproval(req.id, 'deny'))

        const allowBtn = document.createElement('button')
        allowBtn.type = 'button'
        allowBtn.className = 'ts-btn ts-btn-primary'
        allowBtn.textContent = t('approval.allowOnce')
        allowBtn.addEventListener('click', () => this.bridge.decideApproval(req.id, 'allow'))
        decisionGroup.append(denyBtn, allowBtn)

        const showAllowSpace = this.shouldShowAllowSpace(req)
        actions.append(decisionGroup)
        if (showAllowSpace) {
            const policyGroup = document.createElement('div')
            policyGroup.className = 'ts-approval-policy-group'
            const allowSpaceBtn = document.createElement('button')
            allowSpaceBtn.type = 'button'
            allowSpaceBtn.className = 'ts-btn ts-btn-ghost'
            allowSpaceBtn.textContent = t('approval.allowSpace')
            allowSpaceBtn.title = t('approval.allowSpaceTitle')
            allowSpaceBtn.addEventListener('click', () => this.bridge.decideApproval(req.id, 'allow_space'))
            policyGroup.appendChild(allowSpaceBtn)
            actions.append(policyGroup)
        }

        const progress = document.createElement('div')
        progress.className = 'ts-approval-progress'
        const fillEl = document.createElement('div')
        fillEl.className = 'ts-approval-progress-fill'
        progress.appendChild(fillEl)

        card.append(head, detail, actions, progress)
        return { card, timerEl, fillEl, localeKey, showAllowSpace }
    }

    private updateApprovalCountdown (refs: ApprovalNodeRefs, req: ApprovalRequestInfo, now: number): void {
        const totalMs = Math.max(1000, req.expiresAt - req.createdAt)
        const remainingMs = Math.max(0, req.expiresAt - now)
        const remainingSec = Math.ceil(remainingMs / 1000)
        const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100))
        const urgent = remainingSec <= 15

        refs.timerEl.textContent = `${remainingSec}s`
        refs.timerEl.classList.toggle('is-urgent', urgent)
        refs.fillEl.style.width = `${pct}%`
        refs.fillEl.classList.toggle('is-urgent', urgent)
    }

    private handleCreateSpaceRequest (): void {
        if (this.bridge.getConfig().promptOnSpaceCreate) {
            this.openSpaceModal(null)
            return
        }
        this.bridge.createAutoUserSpaceAndSwitch()
        this.setOverviewOpen(false, false)
    }

    private openSpaceModal (editing: SpaceRecord | null): void {
        this.modalReturnFocusEl = document.activeElement as HTMLElement | null
        this.closeModal(false)

        const backdrop = document.createElement('div')
        backdrop.className = 'ts-modal-backdrop'
        backdrop.addEventListener('click', ev => {
            if (ev.target === backdrop) {
                this.closeModal(true)
            }
        })

        const modal = document.createElement('div')
        modal.className = 'ts-modal'
        modal.setAttribute('role', 'dialog')
        modal.setAttribute('aria-modal', 'true')
        modal.setAttribute('aria-labelledby', 'ts-modal-heading')

        let selectedColor = editing?.color ?? SPACE_COLOR_PALETTE[this.latestSnapshot.spaces.length % SPACE_COLOR_PALETTE.length]
        const header = this.buildModalHeader(editing, selectedColor)

        const body = document.createElement('div')
        body.className = 'ts-modal-body'

        const t = this.bridge.t.bind(this.bridge)
        const nameField = document.createElement('div')
        nameField.className = 'ts-modal-field'
        const nameLabel = document.createElement('label')
        nameLabel.className = 'ts-modal-label'
        nameLabel.htmlFor = 'ts-space-name-input'
        nameLabel.textContent = t('modal.nameLabel')
        const input = document.createElement('input')
        input.id = 'ts-space-name-input'
        input.type = 'text'
        input.className = 'ts-input'
        input.placeholder = t('modal.namePlaceholder')
        input.value = editing?.name ?? ''
        input.addEventListener('input', () => {
            header.nameEl.textContent = input.value.trim() || (editing ? editing.name : t('modal.newSpace'))
        })
        nameField.append(nameLabel, input)

        const colorField = document.createElement('div')
        colorField.className = 'ts-modal-field'
        const colorLabel = document.createElement('span')
        colorLabel.className = 'ts-modal-label'
        colorLabel.textContent = t('modal.colorLabel')
        const swatches = this.buildColorSwatches(selectedColor, color => {
            selectedColor = color
            header.barEl.style.backgroundColor = color
        })
        colorField.append(colorLabel, swatches)

        body.append(nameField, colorField)

        const saveAction = (): void => this.commitSpaceModal(editing, input, selectedColor)
        input.addEventListener('keydown', ev => {
            if (ev.key === 'Enter' && !ev.isComposing && ev.keyCode !== 229) {
                saveAction()
            }
        })

        modal.append(header.root, body, this.buildSpaceModalFooter(editing, saveAction))
        backdrop.appendChild(modal)
        document.body.appendChild(backdrop)
        this.modalEl = backdrop
        input.focus()
    }

    private buildModalHeader (
        editing: SpaceRecord | null,
        initialColor: string,
    ): { root: HTMLDivElement, barEl: HTMLSpanElement, nameEl: HTMLHeadingElement } {
        const root = document.createElement('div')
        root.className = 'ts-modal-head'

        const line = document.createElement('div')
        line.className = 'ts-modal-preview-line'
        const barEl = document.createElement('span')
        barEl.className = 'ts-accent-bar'
        barEl.style.backgroundColor = initialColor
        const t = this.bridge.t.bind(this.bridge)
        const nameEl = document.createElement('h4')
        nameEl.id = 'ts-modal-heading'
        nameEl.className = 'ts-modal-title'
        nameEl.textContent = editing?.name || t('modal.newSpace')
        line.append(barEl, nameEl)

        const sub = document.createElement('span')
        sub.className = 'ts-modal-subtitle'
        sub.textContent = editing ? t('modal.modeEdit') : t('modal.modeCreate')

        root.append(line, sub)
        return { root, barEl, nameEl }
    }

    private commitSpaceModal (editing: SpaceRecord | null, input: HTMLInputElement, color: string): void {
        const name = input.value.trim()
        if (!name) {
            input.focus()
            return
        }
        if (editing) {
            this.bridge.spaceManager.updateUserSpace(editing.id, { name, color })
            this.bridge.persistUserSpaces()
            this.closeModal(true)
        } else {
            const created = this.bridge.spaceManager.createUserSpace(name, { color })
            this.bridge.persistUserSpaces()
            this.bridge.switchToSpace(created.id)
            this.setOverviewOpen(false, false)
            this.closeModal(false)
        }
    }

    private buildColorSwatches (initialColor: string, onPick: (color: string) => void): HTMLDivElement {
        const t = this.bridge.t.bind(this.bridge)
        const swatches = document.createElement('div')
        swatches.className = 'ts-swatches'
        swatches.setAttribute('role', 'radiogroup')
        swatches.setAttribute('aria-label', t('modal.colorGroupAria'))
        for (const color of SPACE_COLOR_PALETTE) {
            const sw = document.createElement('button')
            sw.type = 'button'
            const selected = color === initialColor
            sw.className = selected ? 'ts-swatch is-selected' : 'ts-swatch'
            sw.setAttribute('role', 'radio')
            sw.setAttribute('aria-checked', selected ? 'true' : 'false')
            sw.setAttribute('aria-label', t('modal.colorItemAria', { color }))
            sw.style.backgroundColor = color
            sw.style.color = pickContrastCheckColor(color)
            sw.title = color
            if (selected) {
                sw.appendChild(createCheckSvg())
            }
            sw.addEventListener('click', () => {
                onPick(color)
                for (const node of Array.from(swatches.children) as HTMLElement[]) {
                    node.classList.remove('is-selected')
                    node.setAttribute('aria-checked', 'false')
                    node.replaceChildren()
                }
                sw.classList.add('is-selected')
                sw.setAttribute('aria-checked', 'true')
                sw.replaceChildren(createCheckSvg())
            })
            swatches.appendChild(sw)
        }
        return swatches
    }

    private buildSpaceModalFooter (editing: SpaceRecord | null, onSave: () => void): HTMLDivElement {
        const t = this.bridge.t.bind(this.bridge)
        const footer = document.createElement('div')
        footer.className = 'ts-modal-footer'

        const leftSide = document.createElement('div')
        if (editing && editing.id !== DEFAULT_USER_SPACE_ID) {
            const delBtn = document.createElement('button')
            delBtn.type = 'button'
            delBtn.className = 'ts-btn ts-btn-quiet-danger'
            delBtn.textContent = t('common.delete')
            delBtn.addEventListener('click', () => {
                this.bridge.deleteUserSpaceAndSwitch(editing.id)
                this.closeModal(true)
            })
            leftSide.appendChild(delBtn)
        }

        const rightSide = document.createElement('div')
        rightSide.className = 'ts-modal-footer-right'

        const cancelBtn = document.createElement('button')
        cancelBtn.type = 'button'
        cancelBtn.className = 'ts-btn ts-btn-ghost'
        cancelBtn.textContent = t('common.cancel')
        cancelBtn.addEventListener('click', () => this.closeModal(true))

        const saveBtn = document.createElement('button')
        saveBtn.type = 'button'
        saveBtn.className = 'ts-btn ts-btn-primary'
        saveBtn.textContent = editing ? t('common.save') : t('common.create')
        saveBtn.addEventListener('click', onSave)

        rightSide.append(cancelBtn, saveBtn)
        footer.append(leftSide, rightSide)
        return footer
    }

    private closeModal (restoreFocus: boolean): void {
        this.modalEl?.remove()
        this.modalEl = null
        if (restoreFocus && this.modalReturnFocusEl?.isConnected) {
            this.modalReturnFocusEl.focus()
        }
        if (restoreFocus) {
            this.modalReturnFocusEl = null
        }
    }

    private syncApprovalTicker (): void {
        if (this.latestApprovals.length > 0 && !this.approvalTickTimer) {
            this.approvalTickTimer = setInterval(() => {
                this.renderApprovals()
            }, 500)
        } else if (this.latestApprovals.length === 0) {
            this.clearApprovalTicker()
        }
    }

    private clearMountTimer (): void {
        if (this.mountTimer) {
            clearInterval(this.mountTimer)
            this.mountTimer = null
        }
    }

    private clearApprovalTicker (): void {
        if (this.approvalTickTimer) {
            clearInterval(this.approvalTickTimer)
            this.approvalTickTimer = null
        }
    }
}

const AURORA_INLINE_KEYS = [
    '--ts-aurora-1',
    '--ts-aurora-2',
    '--ts-aurora-3',
    '--ts-aurora-4',
    '--ts-aurora-wait-1',
    '--ts-aurora-wait-2',
    '--ts-aurora-veil-scale',
] as const

function applyAuroraInlineTokens (el: HTMLElement, tokens: Record<string, string> | null): void {
    for (const key of AURORA_INLINE_KEYS) {
        const val = tokens?.[key]
        if (val) {
            el.style.setProperty(key, val)
        } else {
            el.style.removeProperty(key)
        }
    }
}

function createAgentAuroraLayer (): { root: HTMLDivElement, canvas: HTMLCanvasElement } {
    const root = document.createElement('div')
    root.className = 'ts-agent-aurora'
    root.setAttribute('aria-hidden', 'true')
    root.style.display = 'none'

    const canvas = document.createElement('canvas')
    canvas.className = 'ts-aurora-canvas'
    canvas.setAttribute('aria-hidden', 'true')

    const meshFallback = document.createElement('div')
    meshFallback.className = 'ts-aurora-veil ts-aurora-mesh-fallback'

    root.append(canvas, meshFallback)
    return { root, canvas }
}

function resolveAgentAuroraMode (active: SpaceRecord): AuroraVisualMode {
    if (active.ownership === 'agentDelegatedToUser') {
        return 'delegated'
    }
    if (active.activity.busy) {
        return 'busy'
    }
    return 'standby'
}

function resolveAgentBarClass (active: SpaceRecord): string {
    if (active.ownership === 'agentDelegatedToUser') {
        return 'ts-agent-bar is-delegated'
    }
    if (active.ownership === 'user') {
        return 'ts-agent-bar is-user'
    }
    if (active.activity.busy) {
        return 'ts-agent-bar is-busy'
    }
    return 'ts-agent-bar is-standby'
}

function resolveAgentAuroraClass (
    active: SpaceRecord,
    scheme: AuroraColorScheme = 'dark',
    webglSupported = false,
): string {
    const classes = ['ts-agent-aurora']
    if (active.ownership === 'agentDelegatedToUser') {
        classes.push('is-delegated')
    } else if (active.activity.busy) {
        classes.push('is-busy')
    } else {
        classes.push('is-standby')
    }
    if (scheme === 'light') {
        classes.push('is-light')
    }
    classes.push(webglSupported ? 'is-webgl-ready' : 'is-webgl-fallback')
    return classes.join(' ')
}

function describeAgentBarState (active: SpaceRecord, t: TranslateFn): string {
    if (active.ownership === 'agentDelegatedToUser') {
        return t('agent.stateDelegated')
    }
    if (active.ownership === 'user') {
        return t('agent.stateUser')
    }
    if (active.activity.busy) {
        return t('agent.stateBusy', { tool: active.activity.tool ?? t('agent.shortTask') })
    }
    return t('agent.stateIdle')
}

function describeSpaceRailStatus (space: SpaceRecord, t: TranslateFn): string {
    if (space.kind !== 'agent') {
        return t('rail.rightClickEdit')
    }
    if (space.ownership === 'agentDelegatedToUser') {
        return t('rail.delegatedTooltip', { reason: space.handOffReason ?? t('rail.manualAction') })
    }
    if (space.ownership === 'user') {
        return t('agent.shortUser')
    }
    return space.activity.busy ? (space.activity.summary ?? t('agent.shortBusy')) : t('agent.shortIdle')
}

function isMacPlatform (): boolean {
    if (typeof process !== 'undefined' && process.platform) {
        return process.platform === 'darwin'
    }
    return typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)
}
