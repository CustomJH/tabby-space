import { ApplicationRef, Injectable, NgZone, OnDestroy, Optional } from '@angular/core'
import { Subscription } from 'rxjs'
import {
    AppService,
    BaseTabComponent,
    ConfigService,
    LocaleService,
    Logger,
    LogService,
    NotificationsService,
    PartialProfile,
    PlatformService,
    Profile,
    ProfilesService,
    SplitTabComponent,
    ThemesService,
} from 'tabby-core'
import { BaseTerminalTabComponent } from 'tabby-terminal'
import type { SFTPSession } from 'tabby-ssh'
import {
    createTranslator,
    CustomLocaleParseResult,
    MessageKey,
    parseCustomLocalePatch,
    ResolvedLanguage,
    resolveLanguage,
} from '../i18n'

interface SshSessionLike {
    open: boolean
    openSFTP (): Promise<SFTPSession>
}

interface SshTabLike extends BaseTerminalTabComponent<any> {
    sshSession: SshSessionLike | null
    openSFTP (): Promise<void>
}
import { ApprovalManager } from '../core/approvalManager'
import { CommandRunner, paginateLines, TerminalIoChannel } from '../core/commandRunner'
import { resolvePersistedUserSpaces, SpaceManager } from '../core/spaceManager'
import { McpHttpServer, McpServerStatus } from '../mcp/httpServer'
import { McpProtocolHandler, McpToolBackend } from '../mcp/protocol'
import {
    deriveThemePalette,
    readDomSurfaceOverride,
    resolveActiveTabbyScheme,
    ResolvedThemePalette,
} from '../ui/themeSync'
import {
    ApprovalDecision,
    ApprovalMode,
    BufferReadResult,
    DEFAULT_TABBY_SPACE_CONFIG,
    DEFAULT_USER_SPACE_ID,
    ExecCommandResult,
    parseMcpPort,
    ProfileSummary,
    SftpEntry,
    SpaceError,
    SpacePreviewData,
    SpaceRecord,
    TabbySpaceConfig,
    TabSnapshot,
} from '../types'

interface PendingAgentOpen {
    spaceId: string
    label?: string
    prevActiveTab: BaseTabComponent | null
    prevSpaceId: string
}

// Ignore xterm focus-in/out report escape sequences when detecting human typing.
const FOCUS_REPORT_IN = '\x1b[I'
const FOCUS_REPORT_OUT = '\x1b[O'
const DEFAULT_SFTP_MAX_BYTES = 256 * 1024
const HARD_SFTP_MAX_BYTES = 4 * 1024 * 1024
const SFTP_OPEN_READ = 1
const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

@Injectable({ providedIn: 'root' })
export class TabbySpaceBridge implements McpToolBackend, OnDestroy {
    readonly spaceManager: SpaceManager
    readonly approvalManager: ApprovalManager
    readonly commandRunner: CommandRunner
    readonly mcpProtocol: McpProtocolHandler
    readonly mcpServer: McpHttpServer

    private readonly logger: Logger
    private readonly subs = new Subscription()
    private readonly tabIds = new WeakMap<BaseTabComponent, string>()
    private readonly tabsById = new Map<string, BaseTabComponent>()
    private readonly inputSubsByTabId = new Map<string, Subscription>()
    private readonly boundTerminals = new WeakSet<object>()
    private readonly sftpCache = new WeakMap<object, Promise<SFTPSession>>()
    private tabSeq = 0
    private pendingAgentOpen: PendingAgentOpen | null = null
    private openTabQueue: Promise<unknown> = Promise.resolve()
    private reconcileQueue: Promise<unknown> = Promise.resolve()
    private bgBootstrapCount = 0
    private cachedLocaleRaw: string | null = null
    private cachedLocaleParsed: CustomLocaleParseResult = { entries: {}, count: 0, error: null }
    private initialized = false

    constructor (
        readonly app: AppService,
        readonly profiles: ProfilesService,
        readonly config: ConfigService,
        private readonly notifications: NotificationsService,
        log: LogService,
        private readonly zone: NgZone,
        private readonly appRef: ApplicationRef,
        @Optional() readonly themes?: ThemesService,
        @Optional() readonly platform?: PlatformService,
        @Optional() readonly locale?: LocaleService,
    ) {
        this.logger = log.create('tabby-space')
        this.spaceManager = new SpaceManager()
        this.approvalManager = new ApprovalManager()
        this.commandRunner = new CommandRunner()
        this.mcpProtocol = new McpProtocolHandler(this)
        this.mcpServer = new McpHttpServer(this.mcpProtocol, {
            port: DEFAULT_TABBY_SPACE_CONFIG.mcpPort,
            enableLegacySse: DEFAULT_TABBY_SPACE_CONFIG.mcpEnableLegacySse,
            authToken: DEFAULT_TABBY_SPACE_CONFIG.mcpAuthToken,
        })
    }

    init (): void {
        if (this.initialized) {
            return
        }
        this.initialized = true

        this.subs.add(
            this.config.ready$.subscribe(() => {
                this.syncFromConfig()
                this.registerExistingTabs()
                void this.reconcileMcpServer()
            }),
        )

        this.subs.add(
            this.app.ready$.subscribe(() => {
                this.registerExistingTabs()
            }),
        )

        this.subs.add(
            this.app.tabOpened$.subscribe(tab => {
                this.handleTabOpened(tab)
            }),
        )

        this.subs.add(
            this.app.tabClosed$.subscribe(tab => {
                this.handleTabRemoved(tab)
            }),
        )

        this.subs.add(
            this.app.tabRemoved$.subscribe(tab => {
                this.handleTabRemoved(tab)
            }),
        )

        this.subs.add(
            this.app.activeTabChange$.subscribe(tab => {
                if (!tab) {
                    return
                }
                const top = this.resolveTopTab(tab)
                const tabId = this.ensureTabId(top)
                const meta = this.spaceManager.getTab(tabId)
                if (meta) {
                    this.spaceManager.setLastActiveTab(meta.spaceId, tabId)
                    if (!this.pendingAgentOpen && meta.spaceId !== this.spaceManager.getActiveSpaceId()) {
                        this.spaceManager.selectSpace(meta.spaceId)
                    }
                }
            }),
        )

        if (this.config.store?.tabbySpace) {
            this.syncFromConfig()
            this.registerExistingTabs()
            void this.reconcileMcpServer()
        }
    }

    ngOnDestroy (): void {
        this.subs.unsubscribe()
        for (const sub of this.inputSubsByTabId.values()) {
            sub.unsubscribe()
        }
        this.inputSubsByTabId.clear()
        this.approvalManager.dispose()
        void this.mcpServer.stop()
    }

    getConfig (): TabbySpaceConfig {
        const raw = this.config.store?.tabbySpace ?? {}
        const rawPort = parseMcpPort(raw.mcpPort) ?? DEFAULT_TABBY_SPACE_CONFIG.mcpPort
        const rawTimeout = Number.isFinite(raw.approvalTimeoutSec)
            ? Math.min(86_400, Math.max(10, Math.floor(raw.approvalTimeoutSec)))
            : DEFAULT_TABBY_SPACE_CONFIG.approvalTimeoutSec
        const rawLanguage = raw.language === 'en' || raw.language === 'ko' ? raw.language : 'auto'
        return {
            mcpEnabled: raw.mcpEnabled ?? DEFAULT_TABBY_SPACE_CONFIG.mcpEnabled,
            mcpPort: rawPort,
            mcpEnableLegacySse: raw.mcpEnableLegacySse ?? DEFAULT_TABBY_SPACE_CONFIG.mcpEnableLegacySse,
            mcpAuthToken: typeof raw.mcpAuthToken === 'string' ? raw.mcpAuthToken : '',
            approvalMode: raw.approvalMode === 'approve' ? 'approve' : 'auto',
            approvalTimeoutSec: rawTimeout,
            railVisible: raw.railVisible ?? DEFAULT_TABBY_SPACE_CONFIG.railVisible,
            railPosition: raw.railPosition === 'right' ? 'right' : 'left',
            promptOnSpaceCreate: raw.promptOnSpaceCreate ?? DEFAULT_TABBY_SPACE_CONFIG.promptOnSpaceCreate,
            persistSpacesOnExit: raw.persistSpacesOnExit ?? DEFAULT_TABBY_SPACE_CONFIG.persistSpacesOnExit,
            syncColorScheme: raw.syncColorScheme ?? DEFAULT_TABBY_SPACE_CONFIG.syncColorScheme,
            language: rawLanguage,
            customLocaleJson: typeof raw.customLocaleJson === 'string' ? raw.customLocaleJson : '',
            autoTakeoverOnUserInput: raw.autoTakeoverOnUserInput ?? DEFAULT_TABBY_SPACE_CONFIG.autoTakeoverOnUserInput,
            defaultUserSpaceId: raw.defaultUserSpaceId || DEFAULT_USER_SPACE_ID,
            userSpaces: Array.isArray(raw.userSpaces) && raw.userSpaces.length > 0
                ? raw.userSpaces
                : DEFAULT_TABBY_SPACE_CONFIG.userSpaces.map(s => ({ ...s })),
        }
    }

    updateConfig (patch: Partial<TabbySpaceConfig>, restartServer = false): void {
        if (!this.config.store) {
            return
        }
        if (!this.config.store.tabbySpace || typeof this.config.store.tabbySpace !== 'object') {
            this.config.store.tabbySpace = {
                ...DEFAULT_TABBY_SPACE_CONFIG,
                userSpaces: DEFAULT_TABBY_SPACE_CONFIG.userSpaces.map(s => ({ ...s })),
            }
        }
        const target = this.config.store.tabbySpace as Record<string, unknown>
        for (const [key, value] of Object.entries(patch)) {
            if (value === undefined) {
                continue
            }
            if (key === 'mcpPort') {
                const parsedPort = parseMcpPort(value)
                if (parsedPort !== null) {
                    target.mcpPort = parsedPort
                }
                continue
            }
            target[key] = value
        }
        if (patch.persistSpacesOnExit !== undefined) {
            target.userSpaces = resolvePersistedUserSpaces(
                this.spaceManager.exportUserSpaces(),
                Boolean(patch.persistSpacesOnExit),
            )
        }
        void this.config.save()
        if (restartServer) {
            void this.reconcileMcpServer(true)
        }
    }

    getResolvedLanguage (): ResolvedLanguage {
        const cfg = this.getConfig()
        let tabbyLocale: string | null = null
        try {
            tabbyLocale = this.locale?.getLocale?.() ?? this.config.store?.language ?? null
        } catch {
            tabbyLocale = this.config.store?.language ?? null
        }
        const browserLang = typeof navigator !== 'undefined' ? navigator.language : null
        return resolveLanguage(cfg.language, tabbyLocale, browserLang)
    }

    getCustomLocalePatch (): CustomLocaleParseResult {
        const raw = this.getConfig().customLocaleJson
        if (this.cachedLocaleRaw !== raw) {
            this.cachedLocaleRaw = raw
            this.cachedLocaleParsed = parseCustomLocalePatch(raw)
        }
        return this.cachedLocaleParsed
    }

    t (key: MessageKey, vars?: Record<string, string | number>): string {
        const patch = this.getCustomLocalePatch()
        const translate = createTranslator(this.getResolvedLanguage(), patch.error ? undefined : patch.entries)
        return translate(key, vars)
    }

    persistUserSpaces (): void {
        const cfg = this.getConfig()
        const nextSpaces = resolvePersistedUserSpaces(
            this.spaceManager.exportUserSpaces(),
            cfg.persistSpacesOnExit,
        )
        this.updateConfig({ userSpaces: nextSpaces }, false)
    }

    getActiveThemePalette (): ResolvedThemePalette | null {
        if (!this.getConfig().syncColorScheme) {
            return null
        }
        const prefersLight = typeof window !== 'undefined'
            && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-color-scheme: light)').matches
        const scheme = resolveActiveTabbyScheme({
            configStore: this.config.store,
            themes: this.themes,
            platform: this.platform,
            prefersLight,
        })
        const surfaceOverride = readDomSurfaceOverride(this.themes)
        return deriveThemePalette(scheme, surfaceOverride)
    }

    getActiveColorSchemeName (): string {
        const prefersLight = typeof window !== 'undefined'
            && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-color-scheme: light)').matches
        const scheme = resolveActiveTabbyScheme({
            configStore: this.config.store,
            themes: this.themes,
            platform: this.platform,
            prefersLight,
        })
        return scheme?.name?.trim() || this.t('bridge.defaultScheme')
    }

    reconcileMcpServer (forceRestart = false): Promise<McpServerStatus> {
        const next = this.reconcileQueue
            .catch(() => this.mcpServer.getStatus())
            .then(() => this.runReconcileMcpServer(forceRestart))
        this.reconcileQueue = next
        return next
    }

    private async runReconcileMcpServer (forceRestart: boolean): Promise<McpServerStatus> {
        const cfg = this.getConfig()
        if (!cfg.mcpEnabled) {
            await this.mcpServer.stop()
            return this.mcpServer.getStatus()
        }
        const current = this.mcpServer.getStatus()
        if (!forceRestart && current.state === 'running' && current.port === cfg.mcpPort) {
            return current
        }
        const status = await this.mcpServer.start({
            port: cfg.mcpPort,
            enableLegacySse: cfg.mcpEnableLegacySse,
            authToken: cfg.mcpAuthToken,
        })
        if (status.state === 'running') {
            this.logger.info(`MCP server listening at ${status.mcpUrl}`)
        } else if (status.state === 'port_in_use') {
            this.logger.warn(status.error ?? 'MCP port already in use')
        } else if (status.error) {
            this.logger.error('MCP server failed to start:', status.error)
        }
        return status
    }

    getEffectiveApprovalMode (space: SpaceRecord): ApprovalMode {
        return space.approvalOverride ?? this.getConfig().approvalMode
    }

    getTabId (tab: BaseTabComponent): string {
        return this.ensureTabId(this.resolveTopTab(tab))
    }

    getTabById (tabId: string): BaseTabComponent | undefined {
        return this.tabsById.get(tabId)
    }

    switchToSpace (spaceId: string): SpaceRecord {
        const space = this.spaceManager.selectSpace(spaceId)
        const tabsInSpace = this.spaceManager.getTabsInSpace(space.id)
        if (tabsInSpace.length > 0) {
            const preferredId = space.lastActiveTabId && tabsInSpace.some(t => t.tabId === space.lastActiveTabId)
                ? space.lastActiveTabId
                : tabsInSpace[tabsInSpace.length - 1].tabId
            const targetTab = this.tabsById.get(preferredId)
            if (targetTab && this.app.tabs.includes(targetTab)) {
                this.app.selectTab(targetTab)
            }
        }
        return space
    }

    async openDefaultTerminalInActiveSpace (): Promise<void> {
        const profiles = await this.profiles.getProfiles({ includeBuiltin: true })
        const preferred = profiles.find(p => p.id === 'local:default')
            ?? profiles.find(p => p.type === 'local' && p.isBuiltin)
            ?? profiles.find(p => p.type === 'local')
            ?? profiles[0]
        if (!preferred) {
            await this.openProfileSelectorInActiveSpace()
            return
        }
        await this.runInZoneAsync(() => this.profiles.openNewTabForProfile(preferred))
    }

    async openProfileSelectorInActiveSpace (): Promise<void> {
        const profile = await this.runInZoneAsync(() => this.profiles.showProfileSelector())
        if (profile) {
            await this.runInZoneAsync(() => this.profiles.openNewTabForProfile(profile))
        }
    }

    async openProfileByIdInActiveSpace (profileId: string, fallbackName?: string): Promise<void> {
        const all = await this.profiles.getProfiles({ includeBuiltin: true })
        const target = (profileId ? all.find(p => p.id === profileId) : undefined)
            ?? (fallbackName ? all.find(p => p.name === fallbackName) : undefined)
        if (!target) {
            await this.openProfileSelectorInActiveSpace()
            return
        }
        await this.runInZoneAsync(() => this.profiles.openNewTabForProfile(target))
    }

    takeControlByUser (spaceId: string): void {
        this.spaceManager.takeControlByUser(spaceId)
        this.approvalManager.denyAllForSpace(spaceId, 'User took control of the space')
    }

    returnControlToAgent (spaceId: string): void {
        this.spaceManager.returnControlToAgent(spaceId)
    }

    decideApproval (approvalId: string, decision: ApprovalDecision): void {
        if (decision === 'allow_space') {
            const req = this.approvalManager.getPending().find(item => item.id === approvalId)
            if (req) {
                this.spaceManager.setSpaceApprovalOverride(req.spaceId, 'auto')
            }
        }
        this.approvalManager.decide(approvalId, decision)
    }

    toggleRail (): void {
        const current = this.getConfig().railVisible
        this.updateConfig({ railVisible: !current }, false)
    }

    createAutoUserSpaceAndSwitch (): SpaceRecord {
        const created = this.spaceManager.createAutoUserSpace()
        this.persistUserSpaces()
        this.switchToSpace(created.id)
        return created
    }

    getSpacePreview (spaceId: string, maxLines = 13): SpacePreviewData {
        const space = this.spaceManager.getSpace(spaceId)
        const tabSnapshots = this.buildTabSnapshots(spaceId)
        const tabs = tabSnapshots.map(t => ({
            tabId: t.tabId,
            label: t.label,
            title: t.title,
            kind: t.kind,
            isActive: t.isActive || space?.lastActiveTabId === t.tabId,
        }))

        const focusTab = tabSnapshots.find(t => t.tabId === space?.lastActiveTabId)
            ?? tabSnapshots[tabSnapshots.length - 1]
            ?? null
        const terminalLines = focusTab ? this.readPreviewLines(focusTab.tabId, maxLines) : []

        const roleLabel = space?.kind === 'agent' ? 'Agent' : 'User'
        const profilePart = focusTab?.profileName ?? `${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}`
        return {
            tabs,
            activeTabTitle: focusTab?.title ?? null,
            terminalLines,
            metaCaption: `${roleLabel} · ${profilePart}`,
        }
    }

    async closeSpaceFromUi (spaceId: string): Promise<void> {
        const space = this.spaceManager.getSpace(spaceId)
        if (!space) {
            return
        }
        if (space.kind === 'agent') {
            await this.finishSpace({ spaceId, keep: [] })
            return
        }
        if (space.id !== DEFAULT_USER_SPACE_ID) {
            this.deleteUserSpaceAndSwitch(space.id)
        }
    }

    deleteUserSpaceAndSwitch (spaceId: string): void {
        const wasActive = this.spaceManager.getActiveSpaceId() === spaceId
        this.spaceManager.deleteUserSpace(spaceId)
        this.persistUserSpaces()
        if (wasActive) {
            this.switchToSpace(DEFAULT_USER_SPACE_ID)
        }
    }

    async sweepIdleAgentSpaces (): Promise<number> {
        const agents = this.spaceManager.listSpaces().filter(
            s => s.kind === 'agent' && s.ownership === 'agent' && !s.activity.busy,
        )
        let closed = 0
        for (const space of agents) {
            const res = await this.finishSpace({ spaceId: space.id, keep: [] })
            if (res.spaceClosed) {
                closed++
            }
        }
        return closed
    }

    private readPreviewLines (tabId: string, maxLines: number): string[] {
        const top = this.tabsById.get(tabId)
        const term = top ? this.unwrapTerminalTab(top) : null
        const xterm = (term?.frontend as { xterm?: { buffer?: { active?: any } } } | undefined)?.xterm
        const activeBuf = xterm?.buffer?.active
        if (!activeBuf || typeof activeBuf.length !== 'number') {
            return []
        }

        const cursorRow = (activeBuf.baseY ?? 0) + (activeBuf.cursorY ?? 0)
        const lastIdx = Math.min(activeBuf.length - 1, Math.max(cursorRow, 0))
        const collected: string[] = []
        for (let i = lastIdx; i >= 0 && collected.length < maxLines; i--) {
            const line = activeBuf.getLine(i)
            const text = line ? line.translateToString(true) : ''
            if (collected.length === 0 && !text.trim()) {
                continue
            }
            collected.unshift(text.slice(0, 96))
        }
        return collected
    }

    // ── MCP Tool Backend Implementation ──────────────────────────────────────

    async listSpaces (): Promise<{
        activeSpaceId: string
        globalApprovalMode: ApprovalMode
        spaces: Array<SpaceRecord & { tabCount: number, effectiveApprovalMode: ApprovalMode }>
    }> {
        this.registerExistingTabs()
        const globalApprovalMode = this.getConfig().approvalMode
        const spaces = this.spaceManager.listSpaces().map(space => ({
            ...space,
            activity: { ...space.activity },
            tabCount: this.spaceManager.getTabsInSpace(space.id).length,
            effectiveApprovalMode: this.getEffectiveApprovalMode(space),
        }))
        return {
            activeSpaceId: this.spaceManager.getActiveSpaceId(),
            globalApprovalMode,
            spaces,
        }
    }

    async createOrOpenAgentSpace (params: {
        name?: string
        spaceId?: string
        color?: string
        approvalMode?: ApprovalMode
    }): Promise<{ space: SpaceRecord, created: boolean, tabs: TabSnapshot[] }> {
        this.registerExistingTabs()
        if (params.spaceId) {
            const existing = this.spaceManager.getSpace(params.spaceId)
            if (!existing) {
                throw new SpaceError('SPACE_NOT_FOUND', `Agent space '${params.spaceId}' not found`, { spaceId: params.spaceId })
            }
            if (existing.kind !== 'agent') {
                throw new SpaceError('SPACE_NOT_AGENT', `Space '${params.spaceId}' is a user space`, { spaceId: params.spaceId })
            }
            if (params.approvalMode) {
                this.spaceManager.setSpaceApprovalOverride(existing.id, params.approvalMode)
            }
            return {
                space: this.spaceManager.getSpace(existing.id)!,
                created: false,
                tabs: this.buildTabSnapshots(existing.id),
            }
        }

        const name = params.name?.trim()
        if (!name) {
            throw new SpaceError('INVALID_PARAMS', 'Provide either spaceId or a non-empty name to create an agent space')
        }
        const byName = this.spaceManager.findAgentSpaceByName(name)
        if (byName) {
            if (params.approvalMode) {
                this.spaceManager.setSpaceApprovalOverride(byName.id, params.approvalMode)
            }
            return {
                space: this.spaceManager.getSpace(byName.id)!,
                created: false,
                tabs: this.buildTabSnapshots(byName.id),
            }
        }

        const created = this.spaceManager.createAgentSpace(name, {
            color: params.color,
            approvalOverride: params.approvalMode ?? null,
        })
        return {
            space: created,
            created: true,
            tabs: [],
        }
    }

    async selectSpace (params: { spaceId: string }): Promise<{ activeSpaceId: string, space: SpaceRecord }> {
        const space = this.runInZone(() => this.switchToSpace(params.spaceId))
        return { activeSpaceId: this.spaceManager.getActiveSpaceId(), space }
    }

    async handOffSpace (params: { spaceId: string, reason: string }): Promise<{ space: SpaceRecord }> {
        this.approvalManager.denyAllForSpace(params.spaceId, 'Space handed off to user')
        const space = this.runInZone(() => {
            const updated = this.spaceManager.handOffToUser(params.spaceId, params.reason)
            this.notifications.notice(`Tabby Space [${updated.name}]: ${updated.handOffReason}`)
            return updated
        })
        return { space }
    }

    async takeOverSpace (params: { spaceId: string }): Promise<{ space: SpaceRecord, tabs: TabSnapshot[] }> {
        const space = this.runInZone(() => this.spaceManager.claimOrTakeOverByAgent(params.spaceId))
        return {
            space,
            tabs: this.buildTabSnapshots(space.id),
        }
    }

    async finishSpace (params: { spaceId: string, keep?: string[] }): Promise<{
        spaceId: string
        spaceClosed: boolean
        closedTabIds: string[]
        keptTabIds: string[]
        protectedUserTabIds: string[]
    }> {
        this.approvalManager.denyAllForSpace(params.spaceId, 'Agent space finished')
        const plan = this.runInZone(() => this.spaceManager.planFinishAgentSpace(params.spaceId, params.keep ?? []))
        for (const tabId of plan.closedTabIds) {
            const tab = this.tabsById.get(tabId)
            if (tab && this.app.tabs.includes(tab)) {
                await this.runInZoneAsync(() => this.app.closeTab(tab, false))
            }
            this.spaceManager.unregisterTab(tabId)
            this.cleanupTab(tabId)
        }
        this.tickUi()
        return plan
    }

    async listProfiles (params?: { query?: string, type?: string }): Promise<{ profiles: ProfileSummary[] }> {
        const all = await this.profiles.getProfiles({ includeBuiltin: true })
        const query = params?.query?.trim().toLowerCase() ?? ''
        const typeFilter = params?.type?.trim().toLowerCase() ?? ''

        const mapped: ProfileSummary[] = []
        for (const p of all) {
            const summary = this.sanitizeProfile(p)
            if (typeFilter && summary.type.toLowerCase() !== typeFilter) {
                continue
            }
            if (query) {
                const haystack = `${summary.name} ${summary.host ?? ''} ${summary.group ?? ''} ${summary.description ?? ''}`.toLowerCase()
                if (!haystack.includes(query)) {
                    continue
                }
            }
            mapped.push(summary)
        }
        return { profiles: mapped }
    }

    async listTabs (params?: { spaceId?: string, includeUserSpaces?: boolean }): Promise<{ tabs: TabSnapshot[] }> {
        this.registerExistingTabs()
        if (params?.spaceId) {
            const space = this.spaceManager.getSpace(params.spaceId)
            if (!space) {
                throw new SpaceError('SPACE_NOT_FOUND', `Space '${params.spaceId}' not found`, { spaceId: params.spaceId })
            }
            return { tabs: this.buildTabSnapshots(space.id) }
        }
        const includeUser = Boolean(params?.includeUserSpaces)
        const result: TabSnapshot[] = []
        for (const space of this.spaceManager.listSpaces()) {
            if (!includeUser && space.kind === 'user') {
                continue
            }
            result.push(...this.buildTabSnapshots(space.id))
        }
        return { tabs: result }
    }

    async openTab (params: {
        spaceId: string
        profileId?: string
        profileName?: string
        label?: string
        waitReadyMs?: number
    }): Promise<{ tab: TabSnapshot }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const profile = await this.resolveProfile(params.profileId, params.profileName)

        await this.ensureApproved(space, null, 'tab_open', `Open tab (${profile.name})`, `Profile: ${profile.name} (${profile.type})`)
        this.spaceManager.assertAgentControl(space.id)

        return this.enqueueOpenTab(() => this.withActivity(
            space.id,
            'tab_open',
            this.t('bridge.actOpenTab', { name: profile.name }),
            async () => {
                this.spaceManager.assertAgentControl(space.id)
                const prevActiveTab = this.app.activeTab
                const prevSpaceId = this.spaceManager.getActiveSpaceId()

                this.pendingAgentOpen = {
                    spaceId: space.id,
                    label: params.label,
                    prevActiveTab,
                    prevSpaceId,
                }

                let opened: BaseTabComponent | null = null
                try {
                    opened = await this.runInZoneAsync(() => this.profiles.openNewTabForProfile(profile))
                } finally {
                    this.pendingAgentOpen = null
                }

                if (!opened) {
                    throw new SpaceError('INTERNAL_ERROR', `Tabby failed to open profile '${profile.name}'`)
                }

                const top = this.resolveTopTab(opened)
                const tabId = this.ensureTabId(top)
                const record = this.spaceManager.getTab(tabId)
                    ?? this.spaceManager.registerTab(tabId, { spaceId: space.id, origin: 'agent', label: params.label })
                if (record.spaceId !== space.id) {
                    this.spaceManager.moveTabToSpace(tabId, space.id)
                }

                if (prevSpaceId !== space.id && prevActiveTab && this.app.tabs.includes(prevActiveTab)) {
                    this.runInZone(() => this.app.selectTab(prevActiveTab))
                }
                this.tickUi()

                this.attachUserInputGuard(tabId, top)

                const waitMs = params.waitReadyMs ?? 4_000
                if (waitMs > 0) {
                    await this.waitForTerminalReady(top, waitMs)
                }

                const finalTab = this.spaceManager.getTab(tabId)
                if (!finalTab) {
                    throw new SpaceError('TAB_NOT_FOUND', `Tab '${tabId}' closed during initialization`, { tabId })
                }
                return { tab: this.buildSingleTabSnapshot(finalTab) }
            },
        ))
    }

    private enqueueOpenTab<T> (task: () => Promise<T>): Promise<T> {
        const next = this.openTabQueue.then(task, task)
        this.openTabQueue = next.then(() => undefined, () => undefined)
        return next
    }

    async adoptTab (params: { spaceId: string, tabId: string, label?: string }): Promise<{ tab: TabSnapshot }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        this.registerExistingTabs()
        const existing = this.spaceManager.getTab(params.tabId)
        if (!existing) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${params.tabId}' not found`, { tabId: params.tabId })
        }
        const top = this.tabsById.get(params.tabId)
        const title = top?.title || params.tabId

        if (existing.origin === 'user') {
            await this.ensureApproved(
                space,
                existing.label,
                'tab_adopt',
                `Adopt user tab '${title}'`,
                `Move user tab ${params.tabId} (${title}) into agent space '${space.name}'`,
            )
            this.spaceManager.assertAgentControl(space.id)
        }

        const liveTop = this.tabsById.get(params.tabId)
        if (!this.spaceManager.getTab(params.tabId)) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${params.tabId}' no longer exists`, { tabId: params.tabId })
        }
        const updated = this.spaceManager.adoptTabIntoAgentSpace(params.tabId, space.id, params.label)
        if (liveTop) {
            this.attachUserInputGuard(updated.tabId, liveTop)
        }
        return { tab: this.buildSingleTabSnapshot(updated) }
    }

    async releaseTab (params: { spaceId: string, tab: string }): Promise<{ tab: TabSnapshot }> {
        const moved = this.spaceManager.releaseTabFromAgentSpace(params.spaceId, params.tab)
        return { tab: this.buildSingleTabSnapshot(moved) }
    }

    async closeTab (params: { spaceId: string, tab: string }): Promise<{ closed: boolean, tabId: string, label: string }> {
        const record = this.spaceManager.assertCanCloseTabByAgent(params.spaceId, params.tab)
        const top = this.tabsById.get(record.tabId)
        if (top && this.app.tabs.includes(top)) {
            await this.runInZoneAsync(() => this.app.closeTab(top, false))
        }
        this.spaceManager.unregisterTab(record.tabId)
        this.cleanupTab(record.tabId)
        this.tickUi()
        return { closed: true, tabId: record.tabId, label: record.label }
    }

    async execCommand (params: {
        spaceId: string
        tab: string
        command: string
        mode?: 'sentinel' | 'raw'
        timeoutMs?: number
        idleMs?: number
        maxChars?: number
        rawOutput?: boolean
    }): Promise<ExecCommandResult> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const term = this.requireTerminalTab(record.tabId)

        const preview = params.command.length > 72 ? `${params.command.slice(0, 72)}...` : params.command
        await this.ensureApproved(space, record.label, 'exec_command', `Run command in ${record.label}`, params.command)

        // Re-check ownership and tab liveness in case the user took control or closed the tab during approval.
        this.spaceManager.assertAgentControl(space.id)
        const liveRecord = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const liveTerm = this.requireTerminalTab(liveRecord.tabId)

        return this.withActivity(space.id, 'exec_command', `${liveRecord.label} · ${preview}`, async () => {
            const channel = this.createTerminalChannel(liveRecord.tabId, liveTerm)
            return this.commandRunner.execCommand(channel, {
                command: params.command,
                mode: params.mode,
                timeoutMs: params.timeoutMs,
                idleMs: params.idleMs,
                maxChars: params.maxChars,
                rawOutput: params.rawOutput,
            })
        })
    }

    async sendInput (params: {
        spaceId: string
        tab: string
        text?: string
        pressEnter?: boolean
        signal?: 'SIGINT' | 'EOF' | 'ESC'
    }): Promise<{ sent: boolean, bytes: number }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const term = this.requireTerminalTab(record.tabId)

        let payload = ''
        if (params.signal === 'SIGINT') {
            payload += '\x03'
        } else if (params.signal === 'EOF') {
            payload += '\x04'
        } else if (params.signal === 'ESC') {
            payload += '\x1b'
        }
        if (params.text) {
            payload += params.text
        }
        if (params.pressEnter) {
            payload += '\r'
        }
        if (!payload) {
            throw new SpaceError('INVALID_PARAMS', 'send_input requires at least one of text, pressEnter, or signal')
        }

        const summary = params.signal
            ? `Send ${params.signal} to ${record.label}`
            : `Send input to ${record.label}`
        await this.ensureApproved(space, record.label, 'send_input', summary, payload)
        this.spaceManager.assertAgentControl(space.id)
        const liveRecord = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const liveTerm = this.requireTerminalTab(liveRecord.tabId)

        return this.withActivity(space.id, 'send_input', this.t('bridge.actSendInput', { label: liveRecord.label }), async () => {
            liveTerm.sendInput(payload)
            return { sent: true, bytes: Buffer.byteLength(payload, 'utf8') }
        })
    }

    async readBuffer (params: {
        spaceId: string
        tab: string
        tail?: number
        offset?: number
        limit?: number
    }): Promise<BufferReadResult> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const term = this.requireTerminalTab(record.tabId)

        const xterm = (term.frontend as { xterm?: { buffer?: { active?: any } } } | undefined)?.xterm
        const activeBuf = xterm?.buffer?.active
        if (!activeBuf || typeof activeBuf.length !== 'number') {
            return paginateLines([], {
                tail: params.tail,
                offset: params.offset,
                limit: params.limit,
                alternateScreen: Boolean(term.alternateScreenActive),
            })
        }

        const lines: string[] = []
        for (let i = 0; i < activeBuf.length; i++) {
            const line = activeBuf.getLine(i)
            lines.push(line ? line.translateToString(true) : '')
        }
        // Trim trailing empty buffer rows below the cursor so output is concise.
        while (lines.length > 0 && lines[lines.length - 1] === '' && lines.length - 1 > (activeBuf.baseY ?? 0) + (activeBuf.cursorY ?? 0)) {
            lines.pop()
        }

        return paginateLines(lines, {
            tail: params.tail,
            offset: params.offset,
            limit: params.limit,
            alternateScreen: Boolean(term.alternateScreenActive),
            cursorY: (activeBuf.baseY ?? 0) + (activeBuf.cursorY ?? 0),
        })
    }

    async waitForOutput (params: {
        spaceId: string
        tab: string
        pattern?: string
        timeoutMs?: number
        idleMs?: number
        maxChars?: number
        rawOutput?: boolean
    }): Promise<{
        output: string
        matched: boolean
        timedOut: boolean
        truncated: boolean
        durationMs: number
    }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const term = this.requireTerminalTab(record.tabId)

        return this.withActivity(space.id, 'wait_for_output', this.t('bridge.actWaitOutput', { label: record.label }), async () => {
            const channel = this.createTerminalChannel(record.tabId, term)
            return this.commandRunner.waitForOutput(channel, params)
        })
    }

    async sftpList (params: { spaceId: string, tab: string, path: string }): Promise<{ path: string, entries: SftpEntry[] }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const sftp = await this.requireSftpSession(record.tabId)

        return this.withActivity(space.id, 'sftp_list', this.t('bridge.actSftpList', { path: params.path }), async () => {
            try {
                const raw = await sftp.readdir(params.path)
                const entries: SftpEntry[] = raw.map(item => ({
                    name: item.name,
                    fullPath: item.fullPath,
                    isDirectory: Boolean(item.isDirectory),
                    isSymlink: Boolean(item.isSymlink),
                    size: Number(item.size ?? 0),
                    mode: Number(item.mode ?? 0),
                    modified: item.modified instanceof Date ? item.modified.toISOString() : null,
                }))
                return { path: params.path, entries }
            } catch (err) {
                throw new SpaceError('SFTP_FAILED', `sftp_list failed for '${params.path}': ${(err as Error).message}`)
            }
        })
    }

    async sftpStat (params: { spaceId: string, tab: string, path: string }): Promise<{ entry: SftpEntry }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const sftp = await this.requireSftpSession(record.tabId)

        return this.withActivity(space.id, 'sftp_stat', this.t('bridge.actSftpStat', { path: params.path }), async () => {
            try {
                const item = await sftp.stat(params.path)
                return {
                    entry: {
                        name: item.name,
                        fullPath: item.fullPath,
                        isDirectory: Boolean(item.isDirectory),
                        isSymlink: Boolean(item.isSymlink),
                        size: Number(item.size ?? 0),
                        mode: Number(item.mode ?? 0),
                        modified: item.modified instanceof Date ? item.modified.toISOString() : null,
                    },
                }
            } catch (err) {
                throw new SpaceError('SFTP_FAILED', `sftp_stat failed for '${params.path}': ${(err as Error).message}`)
            }
        })
    }

    async sftpRead (params: {
        spaceId: string
        tab: string
        path: string
        encoding?: 'utf8' | 'base64'
        maxBytes?: number
    }): Promise<{ path: string, encoding: 'utf8' | 'base64', size: number, truncated: boolean, content: string }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const sftp = await this.requireSftpSession(record.tabId)
        const encoding = params.encoding ?? 'utf8'
        const maxBytes = Math.min(HARD_SFTP_MAX_BYTES, Math.max(1024, Math.floor(params.maxBytes ?? DEFAULT_SFTP_MAX_BYTES)))

        return this.withActivity(space.id, 'sftp_read', this.t('bridge.actSftpRead', { path: params.path }), async () => {
            try {
                const { merged, truncated } = await readBoundedSftpBytes(sftp, params.path, maxBytes)
                return {
                    path: params.path,
                    encoding,
                    size: merged.length,
                    truncated,
                    content: merged.toString(encoding),
                }
            } catch (err) {
                throw new SpaceError('SFTP_FAILED', `sftp_read failed for '${params.path}': ${(err as Error).message}`)
            }
        })
    }

    async sftpWrite (params: {
        spaceId: string
        tab: string
        path: string
        content: string
        encoding?: 'utf8' | 'base64'
    }): Promise<{ path: string, bytesWritten: number }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const encoding = params.encoding ?? 'utf8'
        const payload = decodeSftpWritePayload(params.content, encoding)

        await this.ensureApproved(
            space,
            record.label,
            'sftp_write',
            `SFTP write ${params.path} (${payload.length} bytes)`,
            `Target: ${params.path}\nSize: ${payload.length} bytes (${encoding})`,
        )
        this.spaceManager.assertAgentControl(space.id)
        const liveRecord = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const sftp = await this.requireSftpSession(liveRecord.tabId)
        return this.withActivity(space.id, 'sftp_write', this.t('bridge.actSftpWrite', { path: params.path }), async () => {
            try {
                let offset = 0
                const chunkSize = 128 * 1024
                const transfer = {
                    read: async (): Promise<Uint8Array> => {
                        if (offset >= payload.length) {
                            return new Uint8Array(0)
                        }
                        const slice = payload.subarray(offset, Math.min(payload.length, offset + chunkSize))
                        offset += slice.length
                        return slice
                    },
                    close: (): void => {},
                    cancel: (): void => {},
                    setSize: (): void => {},
                }
                await sftp.upload(params.path, transfer as any)
                return { path: params.path, bytesWritten: payload.length }
            } catch (err) {
                throw new SpaceError('SFTP_FAILED', `sftp_write failed for '${params.path}': ${(err as Error).message}`)
            }
        })
    }

    // ── Internal Helpers ─────────────────────────────────────────────────────

    private syncFromConfig (): void {
        const cfg = this.getConfig()
        const startupSpaces = resolvePersistedUserSpaces(cfg.userSpaces, cfg.persistSpacesOnExit)
        this.spaceManager.loadUserSpaces(startupSpaces)
        if (!cfg.persistSpacesOnExit && cfg.userSpaces.length > 1) {
            this.updateConfig({ userSpaces: startupSpaces }, false)
        }
    }

    private registerExistingTabs (): void {
        for (const tab of this.app.tabs) {
            const top = this.resolveTopTab(tab)
            const tabId = this.ensureTabId(top)
            if (!this.spaceManager.getTab(tabId)) {
                this.spaceManager.registerTab(tabId, { origin: 'user' })
            }
        }
    }

    private handleTabOpened (tab: BaseTabComponent): void {
        const top = this.resolveTopTab(tab)
        const tabId = this.ensureTabId(top)

        if (this.pendingAgentOpen) {
            const pending = this.pendingAgentOpen
            this.pendingAgentOpen = null
            this.spaceManager.registerTab(tabId, {
                spaceId: pending.spaceId,
                origin: 'agent',
                label: pending.label,
            })
            this.attachUserInputGuard(tabId, top)
            if (pending.prevSpaceId !== pending.spaceId && pending.prevActiveTab && this.app.tabs.includes(pending.prevActiveTab)) {
                queueMicrotask(() => {
                    if (pending.prevActiveTab && this.app.tabs.includes(pending.prevActiveTab)) {
                        this.runInZone(() => this.app.selectTab(pending.prevActiveTab))
                    }
                })
            }
            return
        }

        if (!this.spaceManager.getTab(tabId)) {
            this.spaceManager.registerTab(tabId, { origin: 'user' })
        }
    }

    private handleTabRemoved (tab: BaseTabComponent): void {
        const top = this.resolveTopTab(tab)
        // Closing a child pane inside a SplitTabComponent leaves the top-level split tab open.
        if (this.app.tabs.includes(top)) {
            return
        }
        const tabId = this.tabIds.get(top)
        if (!tabId) {
            return
        }
        this.spaceManager.unregisterTab(tabId)
        this.cleanupTab(tabId)
    }

    private cleanupTab (tabId: string): void {
        this.commandRunner.cancelTab(tabId, 'Tab closed')
        const sub = this.inputSubsByTabId.get(tabId)
        if (sub) {
            sub.unsubscribe()
            this.inputSubsByTabId.delete(tabId)
        }
        this.tabsById.delete(tabId)
    }

    private ensureTabId (topTab: BaseTabComponent): string {
        let id = this.tabIds.get(topTab)
        if (!id) {
            id = `tab-${++this.tabSeq}`
            this.tabIds.set(topTab, id)
        }
        this.tabsById.set(id, topTab)
        return id
    }

    private resolveTopTab (tab: BaseTabComponent): BaseTabComponent {
        return tab.topmostParent ?? this.app.getParentTab(tab) ?? tab
    }

    private unwrapTerminalTab (topTab: BaseTabComponent): BaseTerminalTabComponent<any> | null {
        const candidates: BaseTabComponent[] = []
        if (topTab instanceof SplitTabComponent) {
            const focused = topTab.getFocusedTab()
            if (focused) {
                candidates.push(focused)
            }
            candidates.push(...topTab.getAllTabs())
        } else {
            candidates.push(topTab)
        }

        for (const candidate of candidates) {
            const maybe = candidate as unknown as Partial<BaseTerminalTabComponent<any>>
            if (typeof maybe.sendInput === 'function' && maybe.output$ !== undefined) {
                return candidate as unknown as BaseTerminalTabComponent<any>
            }
        }
        return null
    }

    private isSshTerminal (term: BaseTerminalTabComponent<any>): term is SshTabLike {
        const maybe = term as unknown as Partial<SshTabLike>
        return 'sshSession' in maybe && typeof maybe.openSFTP === 'function'
    }

    private requireTerminalTab (tabId: string): BaseTerminalTabComponent<any> {
        const top = this.tabsById.get(tabId)
        if (!top) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${tabId}' is no longer open`, { tabId })
        }
        const term = this.unwrapTerminalTab(top)
        if (!term) {
            throw new SpaceError('TAB_NOT_TERMINAL', `Tab '${tabId}' is not a terminal tab`, { tabId })
        }
        return term
    }

    private async requireSftpSession (tabId: string): Promise<SFTPSession> {
        const term = this.requireTerminalTab(tabId)
        if (!this.isSshTerminal(term)) {
            throw new SpaceError('TAB_NOT_SSH', `Tab '${tabId}' is not an SSH tab`, { tabId })
        }
        const sshSession = term.sshSession
        if (!sshSession || !sshSession.open) {
            throw new SpaceError('SFTP_UNAVAILABLE', `SSH session on tab '${tabId}' is not connected`, { tabId })
        }

        let cached = this.sftpCache.get(sshSession)
        if (!cached) {
            cached = sshSession.openSFTP().then((sftp: SFTPSession) => {
                sftp.closed$.subscribe(() => {
                    this.sftpCache.delete(sshSession)
                })
                return sftp
            }).catch((err: unknown) => {
                this.sftpCache.delete(sshSession)
                throw new SpaceError('SFTP_UNAVAILABLE', `Failed to open SFTP subsystem: ${(err as Error).message}`)
            })
            this.sftpCache.set(sshSession, cached)
        }
        return cached
    }

    private createTerminalChannel (tabId: string, term: BaseTerminalTabComponent<any>): TerminalIoChannel {
        return {
            tabId,
            sendInput: (data: string) => term.sendInput(data),
            subscribeOutput: (onData: (chunk: string) => void, onComplete?: () => void) => {
                const sub = term.output$.subscribe({
                    next: chunk => onData(chunk),
                    complete: () => onComplete?.(),
                })
                return () => sub.unsubscribe()
            },
        }
    }

    private attachUserInputGuard (tabId: string, topTab: BaseTabComponent): void {
        let groupSub = this.inputSubsByTabId.get(tabId)
        if (!groupSub) {
            groupSub = new Subscription()
            this.inputSubsByTabId.set(tabId, groupSub)
        }

        const attachTerminal = (candidate: BaseTabComponent): void => {
            const maybe = candidate as unknown as Partial<BaseTerminalTabComponent<any>>
            if (typeof maybe.sendInput !== 'function' || maybe.output$ === undefined) {
                return
            }
            const term = candidate as unknown as BaseTerminalTabComponent<any>
            if (this.boundTerminals.has(term)) {
                return
            }
            this.boundTerminals.add(term)

            const bindInput = (): void => {
                if (!term.frontend) {
                    return
                }
                groupSub!.add(
                    term.input$.subscribe((buf: Buffer) => {
                        if (!this.getConfig().autoTakeoverOnUserInput) {
                            return
                        }
                        const str = buf.toString('utf8')
                        if (!str || str === FOCUS_REPORT_IN || str === FOCUS_REPORT_OUT) {
                            return
                        }
                        const tabRecord = this.spaceManager.getTab(tabId)
                        if (!tabRecord) {
                            return
                        }
                        const space = this.spaceManager.getSpace(tabRecord.spaceId)
                        if (space && space.kind === 'agent' && space.ownership === 'agent') {
                            this.takeControlByUser(space.id)
                        }
                    }),
                )
            }

            if (term.frontendIsReady && term.frontend) {
                bindInput()
            } else {
                const readySub = term.frontendReady$.subscribe(() => {
                    readySub.unsubscribe()
                    bindInput()
                })
                groupSub!.add(readySub)
            }
        }

        if (topTab instanceof SplitTabComponent) {
            for (const child of topTab.getAllTabs()) {
                attachTerminal(child)
            }
            groupSub.add(
                topTab.tabAdded$.subscribe(child => attachTerminal(child)),
            )
        } else {
            attachTerminal(topTab)
        }
    }

    private async waitForTerminalReady (topTab: BaseTabComponent, waitMs: number): Promise<void> {
        const deadline = Date.now() + waitMs
        const setBgBootstrap = (enabled: boolean): void => {
            if (typeof document === 'undefined') {
                return
            }
            const bodies = Array.from(document.querySelectorAll('tab-body')) as HTMLElement[]
            for (const body of bodies) {
                if (!body.classList.contains('content-tab-active')) {
                    body.classList.toggle('ts-bg-bootstrapping', enabled)
                }
            }
        }

        // Ref-counted bootstrap class allows inactive agent tab-bodies to measure xterm size invisibly.
        this.bgBootstrapCount++
        setBgBootstrap(true)
        this.tickUi()

        try {
            while (Date.now() < deadline) {
                const term = this.unwrapTerminalTab(topTab)
                if (term?.session?.open && term.frontendIsReady) {
                    // Wait briefly for the initial shell prompt to render before sentinel commands run.
                    await delay(300)
                    return
                }
                this.tickUi()
                await delay(100)
            }
        } finally {
            this.bgBootstrapCount = Math.max(0, this.bgBootstrapCount - 1)
            if (this.bgBootstrapCount === 0) {
                setBgBootstrap(false)
            }
        }
    }

    private runInZone<T> (fn: () => T): T {
        const result = this.zone.run(fn)
        this.tickUi()
        return result
    }

    private async runInZoneAsync<T> (fn: () => Promise<T>): Promise<T> {
        const result = await this.zone.run(fn)
        this.tickUi()
        return result
    }

    private tickUi (): void {
        try {
            this.zone.run(() => this.appRef.tick())
        } catch {
            // Ignore re-entrant tick calls while Angular is already running change detection.
        }
    }

    private async resolveProfile (profileId?: string, profileName?: string): Promise<PartialProfile<Profile>> {
        const all = await this.profiles.getProfiles({ includeBuiltin: true })
        if (profileId) {
            const found = all.find(p => p.id === profileId)
            if (!found) {
                throw new SpaceError('PROFILE_NOT_FOUND', `Profile with id '${profileId}' not found`, { profileId })
            }
            return found
        }
        if (profileName) {
            const needle = profileName.trim().toLowerCase()
            const exact = all.find(p => p.name.trim().toLowerCase() === needle)
            const partial = exact ?? all.find(p => p.name.trim().toLowerCase().includes(needle))
            if (!partial) {
                throw new SpaceError('PROFILE_NOT_FOUND', `Profile matching '${profileName}' not found`, { profileName })
            }
            return partial
        }
        const defaultLocal = all.find(p => p.id === 'local:default')
            ?? all.find(p => p.type === 'local' && p.isBuiltin)
            ?? all.find(p => p.type === 'local')
            ?? all[0]
        if (!defaultLocal) {
            throw new SpaceError('PROFILE_NOT_FOUND', 'No Tabby profiles available')
        }
        return defaultLocal
    }

    /** Strips sensitive SSH credential fields (passwords, private keys, passphrases) before exposing profiles to MCP. */
    private sanitizeProfile (p: PartialProfile<Profile>): ProfileSummary {
        const opts = (p.options ?? {}) as Record<string, unknown>
        const groupName = p.group ? this.profiles.resolveProfileGroupName(p.group) : null
        const summary: ProfileSummary = {
            id: p.id ?? '',
            name: p.name,
            type: p.type,
            group: groupName || p.group || null,
            description: this.profiles.getDescription(p),
        }
        if (typeof opts.host === 'string' && opts.host) {
            summary.host = opts.host
        }
        if (typeof opts.port === 'number') {
            summary.port = opts.port
        }
        if (typeof opts.user === 'string' && opts.user) {
            summary.user = opts.user
        }
        return summary
    }

    private buildTabSnapshots (spaceId: string): TabSnapshot[] {
        return this.spaceManager
            .getTabsInSpace(spaceId)
            .map(record => this.buildSingleTabSnapshot(record))
    }

    private buildSingleTabSnapshot (record: ReturnType<SpaceManager['getTabsInSpace']>[number]): TabSnapshot {
        const top = this.tabsById.get(record.tabId)
        const term = top ? this.unwrapTerminalTab(top) : null
        const ssh = term && this.isSshTerminal(term) ? term : null
        const profile = term?.profile as PartialProfile<Profile> | undefined

        let kind: TabSnapshot['kind'] = 'other'
        if (ssh) {
            kind = 'ssh'
        } else if (profile?.type === 'local') {
            kind = 'local'
        } else if (term) {
            kind = 'terminal'
        }

        return {
            tabId: record.tabId,
            label: record.label,
            spaceId: record.spaceId,
            origin: record.origin,
            adopted: Boolean(record.adoptedFromSpaceId),
            title: top?.customTitle || top?.title || record.label,
            kind,
            isActive: Boolean(top && this.app.activeTab === top),
            profileId: profile?.id ?? null,
            profileName: profile?.name ?? null,
            hasSshSession: Boolean(ssh?.sshSession?.open),
        }
    }

    private async ensureApproved (
        space: SpaceRecord,
        tabLabel: string | null,
        tool: string,
        summary: string,
        detail: string,
    ): Promise<void> {
        const effectiveMode = this.getEffectiveApprovalMode(space)
        if (effectiveMode === 'auto') {
            return
        }
        const decision = await this.approvalManager.requestApproval({
            effectiveMode,
            timeoutSec: this.getConfig().approvalTimeoutSec,
            spaceId: space.id,
            spaceName: space.name,
            tabLabel,
            tool,
            summary,
            detail,
        })
        if (decision === 'allow_space') {
            this.spaceManager.setSpaceApprovalOverride(space.id, 'auto')
        }
    }

    private async withActivity<T> (spaceId: string, tool: string, summary: string, fn: () => Promise<T>): Promise<T> {
        this.spaceManager.setActivity(spaceId, { busy: true, tool, summary })
        try {
            return await fn()
        } finally {
            this.spaceManager.setActivity(spaceId, { busy: false, tool: null, summary: null })
        }
    }
}

function decodeSftpWritePayload (content: string, encoding: 'utf8' | 'base64'): Buffer {
    if (encoding === 'base64') {
        const cleaned = content.replace(/\s+/g, '')
        if (!STRICT_BASE64_RE.test(cleaned)) {
            throw new SpaceError('INVALID_PARAMS', 'Invalid base64 content for sftp_write')
        }
        return Buffer.from(cleaned, 'base64')
    }
    return Buffer.from(content, 'utf8')
}

async function readBoundedSftpBytes (
    sftp: SFTPSession,
    remotePath: string,
    maxBytes: number,
): Promise<{ merged: Buffer, truncated: boolean }> {
    const chunks: Buffer[] = []
    let total = 0
    let truncated = false

    if (typeof sftp.open === 'function') {
        const handle = await sftp.open(remotePath, SFTP_OPEN_READ)
        try {
            while (true) {
                const raw = await handle.read()
                if (!raw || raw.length === 0) {
                    break
                }
                const buf = Buffer.from(raw)
                if (total + buf.length > maxBytes) {
                    chunks.push(buf.subarray(0, maxBytes - total))
                    truncated = true
                    break
                }
                chunks.push(buf)
                total += buf.length
            }
        } finally {
            await handle.close().catch(() => {})
        }
        return { merged: Buffer.concat(chunks), truncated }
    }

    const transfer = {
        write: async (chunk: Uint8Array): Promise<void> => {
            if (total >= maxBytes) {
                truncated = true
                return
            }
            const buf = Buffer.from(chunk)
            if (total + buf.length > maxBytes) {
                chunks.push(buf.subarray(0, maxBytes - total))
                total = maxBytes
                truncated = true
            } else {
                chunks.push(buf)
                total += buf.length
            }
        },
        close: (): void => {},
        cancel: (): void => {},
        setSize: (): void => {},
    }
    await sftp.download(remotePath, transfer as any)
    return { merged: Buffer.concat(chunks), truncated }
}

function delay (ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
}
