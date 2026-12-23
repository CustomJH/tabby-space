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
    SplitDirection,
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
import {
    ActivityLogStore,
    describeInputKeycaps,
    resolveActivityLogFilePath,
    sanitizeActivityPreview,
} from '../core/activityLog'
import { ApprovalManager } from '../core/approvalManager'
import {
    AgentActivityCoordinator,
    restoreFocusIfStolen,
    runWithoutStealingTabSelection,
} from '../core/activityCoordinator'
import {
    bindPaneOwnership,
    ClosableTabLike,
    GuardableTerminalLike,
    guardTerminalUserControl,
    guardTopTabUserClose,
    isSpaceAiControlled,
    isTerminalSessionClosed as checkTerminalSessionClosed,
    matchSavedProfileForQuickConnect,
    observeSplitTabPanes,
    OrderedSpaceTabEntry,
    PaneOwnershipEntry,
    parseQuickConnectQuery,
    requiresMandatoryUserApproval,
    resolveAgentRequestedApprovalOverride,
    resolveQuickConnectFromProviders,
    resolveSpaceBoundTabSelection,
    SplitTabObservableLike,
    syncTerminalReadOnlyLock,
    TerminalSessionSnapshotLike,
    TrackableTerminalLike,
    trackTerminalSessionClose,
} from '../core/bridgeHelpers'
import { CommandRunner, paginateLines, TerminalIoChannel } from '../core/commandRunner'
import {
    buildMultiPaneFingerprint,
    buildTargetFingerprint,
    ReferenceMonitor,
    ReferenceMonitorTicket,
    TabTargetState,
} from '../core/referenceMonitor'
import {
    decodeSftpWritePayload,
    DEFAULT_SFTP_READ_MAX_BYTES,
    HARD_SFTP_READ_MAX_BYTES,
    isDangerousChmodMode,
    isSensitiveLocalSftpPath,
    isSensitiveRemoteSftpPath,
    parseChmodMode,
    readBoundedSftpBytes,
    resolveCanonicalLocalSftpLockKey,
    SftpClientLike,
    sftpDelete as runSftpDelete,
    sftpMkdir as runSftpMkdir,
    SftpTransferManager,
    validateLocalSftpPath,
    validateRemoteSftpPath,
    withSftpAutoRecovery,
    wrapSftpError,
    writeSftpBytes,
} from '../core/sftpOperations'
import { resolvePersistedUserSpaces, SpaceManager } from '../core/spaceManager'
import {
    inspectLegacyTabbyMcpPlugin,
    inspectMcpClients,
    installAllDetectedMcpClients,
    LegacyPluginConflictStatus,
    McpClientStatus,
    McpInstallBatchResult,
} from '../mcp/clientInstaller'
import { McpHttpServer, McpServerStatus } from '../mcp/httpServer'
import { McpProtocolHandler, McpToolBackend } from '../mcp/protocol'
import {
    deriveAuroraTokensForScheme,
    deriveThemePalette,
    readDomSurfaceOverride,
    resolveActiveTabbyScheme,
    ResolvedThemePalette,
    TabbyColorSchemeLike,
} from '../ui/themeSync'
import {
    ActivityActionKind,
    ActivityCategory,
    ActivityLogStats,
    ApprovalDecision,
    ApprovalMode,
    BufferReadResult,
    DEFAULT_ACTIVITY_RETENTION_DAYS,
    DEFAULT_TABBY_SPACE_CONFIG,
    DEFAULT_USER_SPACE_ID,
    ExecCommandResult,
    ExecMode,
    ExecTimeoutAction,
    InputSignal,
    KeyboardInteractivePromptInfo,
    PaneSnapshot,
    parseMcpPort,
    parseRetentionDays,
    ProfileSummary,
    RunningCommandInfo,
    SessionEnvironmentInfo,
    SftpEntry,
    SftpTransferRecord,
    SftpTransferState,
    SpaceError,
    SpacePreviewData,
    SpaceRecord,
    SpaceTabRecord,
    SplitPaneDirection,
    TabbySpaceConfig,
    TabSnapshot,
} from '../types'

interface SshForwardedPortLike {
    type?: string
    host?: string
    port?: number
    targetAddress?: string
    targetPort?: number
    description?: string
}

interface SshSessionLike {
    open: boolean
    sftp?: unknown
    forwardedPorts?: SshForwardedPortLike[]
    openSFTP (): Promise<SFTPSession>
}

interface KeyboardInteractivePromptLike {
    name?: string
    instruction?: string
    prompts: Array<{ prompt: string, echo?: boolean }>
    responses: string[]
    respond (): void
    reject (): void
}

interface SshTabLike extends BaseTerminalTabComponent<any> {
    sshSession: SshSessionLike | null
    activeKIPrompt?: KeyboardInteractivePromptLike | null
    openSFTP (): Promise<void>
}

interface ConnectableTabLike extends BaseTerminalTabComponent<any> {
    reconnect?: () => Promise<void>
    initializeSession?: () => Promise<void>
    reconnectOffered?: boolean
}

interface PendingAgentOpen {
    spaceId: string
    label?: string
    prevActiveTab: BaseTabComponent | null
    prevSpaceId: string
}

const SPLIT_DIRECTION_MAP: Record<SplitPaneDirection, SplitDirection> = {
    right: 'r',
    bottom: 'b',
    left: 'l',
    top: 't',
}

@Injectable({ providedIn: 'root' })
export class TabbySpaceBridge implements McpToolBackend, OnDestroy {
    readonly spaceManager: SpaceManager
    readonly referenceMonitor: ReferenceMonitor
    readonly activityLog: ActivityLogStore
    readonly approvalManager: ApprovalManager
    readonly commandRunner: CommandRunner
    readonly sftpTransfers: SftpTransferManager
    readonly mcpProtocol: McpProtocolHandler
    readonly mcpServer: McpHttpServer

    private readonly activityCoordinator: AgentActivityCoordinator
    private readonly logger: Logger
    private readonly subs = new Subscription()
    private readonly tabIds = new WeakMap<BaseTabComponent, string>()
    private readonly paneIds = new WeakMap<object, string>()
    private readonly tabsById = new Map<string, BaseTabComponent>()
    private readonly inputSubsByTabId = new Map<string, Subscription>()
    private readonly inputPaneOwners = new WeakMap<object, PaneOwnershipEntry<BaseTabComponent>>()
    private readonly boundInputSplits = new WeakSet<object>()
    private readonly sessionPaneOwners = new WeakMap<object, PaneOwnershipEntry<BaseTabComponent>>()
    private readonly trackedSessionSplits = new WeakSet<object>()
    private readonly closedTerminals = new WeakSet<object>()
    private readonly closeGuardByTopTab = new WeakMap<object, () => void>()
    private readonly sftpCache = new WeakMap<object, Promise<SFTPSession>>()
    private readonly lastObservedTabBySpace = new Map<string, string>()
    private unsubSpaceLocks: (() => void) | null = null
    private redirectingActiveTab = false
    private agentInputDepth = 0
    private tabSeq = 0
    private paneSeq = 0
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
        this.referenceMonitor = new ReferenceMonitor()
        this.activityLog = new ActivityLogStore({
            filePath: resolveActivityLogFilePath(),
            enabled: DEFAULT_TABBY_SPACE_CONFIG.activityLogEnabled,
            retentionDays: DEFAULT_TABBY_SPACE_CONFIG.activityRetentionDays,
            onDiagnostic: (code, detail) => {
                this.logger.warn(`[${code}] ${detail}`)
            },
        })
        this.activityCoordinator = new AgentActivityCoordinator((spaceId, patch) => {
            if (this.spaceManager.getSpace(spaceId)) {
                this.spaceManager.setActivity(spaceId, patch)
            }
        })
        this.approvalManager = new ApprovalManager()
        this.commandRunner = new CommandRunner()
        this.sftpTransfers = new SftpTransferManager()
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

        this.unsubSpaceLocks = this.spaceManager.subscribe(() => {
            this.syncAllTerminalLocks()
        })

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
                    this.reconcileActiveSpaceTab(null, false)
                    return
                }
                const top = this.resolveTopTab(tab)
                const tabId = this.ensureTabId(top)
                if (!this.spaceManager.getTab(tabId)) {
                    return
                }
                this.reconcileActiveSpaceTab(tabId, true)
            }),
        )

        if (this.config.store?.tabbySpace) {
            this.syncFromConfig()
            this.registerExistingTabs()
            void this.reconcileMcpServer()
        }
    }

    ngOnDestroy (): void {
        this.unsubSpaceLocks?.()
        this.unsubSpaceLocks = null
        this.subs.unsubscribe()
        for (const sub of this.inputSubsByTabId.values()) {
            sub.unsubscribe()
        }
        this.inputSubsByTabId.clear()
        this.activityCoordinator.dispose()
        this.sftpTransfers.dispose()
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
        const rawToolMode = raw.mcpToolMode === 'individual' ? 'individual' : 'adapter'
        const rawRetentionDays = parseRetentionDays(raw.activityRetentionDays) ?? DEFAULT_ACTIVITY_RETENTION_DAYS
        return {
            mcpEnabled: raw.mcpEnabled ?? DEFAULT_TABBY_SPACE_CONFIG.mcpEnabled,
            mcpPort: rawPort,
            mcpToolMode: rawToolMode,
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
            autoTakeoverOnUserInput: false,
            activityLogEnabled: raw.activityLogEnabled ?? DEFAULT_TABBY_SPACE_CONFIG.activityLogEnabled,
            activityRetentionDays: rawRetentionDays,
            activityHudVisible: raw.activityHudVisible ?? DEFAULT_TABBY_SPACE_CONFIG.activityHudVisible,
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
        const prevToolMode = this.mcpProtocol.getToolMode()
        const prevApprovalMode = this.getConfig().approvalMode
        const target = this.config.store.tabbySpace as Record<string, unknown>
        for (const [key, value] of Object.entries(patch)) {
            if (value === undefined) {
                continue
            }
            if (key === 'autoTakeoverOnUserInput') {
                target.autoTakeoverOnUserInput = false
                continue
            }
            if (key === 'mcpPort') {
                const parsedPort = parseMcpPort(value)
                if (parsedPort !== null) {
                    target.mcpPort = parsedPort
                }
                continue
            }
            if (key === 'activityRetentionDays') {
                const parsedDays = parseRetentionDays(value)
                if (parsedDays !== null) {
                    target.activityRetentionDays = parsedDays
                }
                continue
            }
            target[key] = value
        }
        const updatedCfg = this.getConfig()
        const nextToolMode = updatedCfg.mcpToolMode
        this.spaceManager.notifyGlobalApprovalModeChanged(prevApprovalMode, updatedCfg.approvalMode)
        this.mcpProtocol.setToolMode(nextToolMode)
        if (nextToolMode !== prevToolMode) {
            this.mcpServer.notifyToolsListChanged()
        }
        this.activityLog.setPolicy({
            enabled: updatedCfg.activityLogEnabled,
            retentionDays: updatedCfg.activityRetentionDays,
        })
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

    getActiveAuroraTokens (): Record<string, string> | null {
        if (!this.getConfig().syncColorScheme) {
            return null
        }
        const activeTabScheme = this.readActiveTabColorScheme()
        return activeTabScheme ? deriveAuroraTokensForScheme(activeTabScheme) : null
    }

    private readActiveTabColorScheme (): TabbyColorSchemeLike | null {
        const top = this.app.activeTab
        if (!top) {
            return null
        }
        const split = top as unknown as {
            getFocusedTab?: () => BaseTabComponent | null
            getAllTabs?: () => BaseTabComponent[]
        }
        const leaf = typeof split.getFocusedTab === 'function'
            ? (split.getFocusedTab() ?? split.getAllTabs?.()[0] ?? top)
            : top
        const candidate = (leaf as unknown as { profile?: { terminalColorScheme?: TabbyColorSchemeLike | null } })
            .profile?.terminalColorScheme
        return candidate && (candidate.background || candidate.foreground) ? candidate : null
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
        this.mcpProtocol.setToolMode(cfg.mcpToolMode)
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

    pruneActivityLog (): { removed: number } {
        return this.activityLog.pruneNow()
    }

    clearActivityLog (): { removed: number } {
        return this.activityLog.clearAll()
    }

    getActivityLogStats (): ActivityLogStats {
        return this.activityLog.getStats()
    }

    getEffectiveApprovalMode (space: SpaceRecord): ApprovalMode {
        return space.approvalOverride ?? this.getConfig().approvalMode
    }

    inspectAiClients (): McpClientStatus[] {
        const cfg = this.getConfig()
        try {
            return inspectMcpClients({ port: cfg.mcpPort, authToken: cfg.mcpAuthToken })
        } catch {
            return []
        }
    }

    inspectLegacyPluginConflict (): LegacyPluginConflictStatus {
        try {
            return inspectLegacyTabbyMcpPlugin()
        } catch {
            return { installed: false, pluginPath: null }
        }
    }

    registerAllDetectedAiClients (): McpInstallBatchResult {
        const cfg = this.getConfig()
        const result = installAllDetectedMcpClients(
            { port: cfg.mcpPort, authToken: cfg.mcpAuthToken },
            undefined,
            { force: true },
        )
        if (result.installed.length > 0) {
            this.notifications.notice(this.t('settings.clientInstallAllNotice', { count: result.installed.length }))
        } else if (result.failed.length === 0) {
            this.notifications.notice(this.t('settings.clientNoneDetectedNotice'))
        }
        if (result.failed.length > 0) {
            const statuses = this.inspectAiClients()
            const first = result.failed[0]
            const clientName = statuses.find(item => item.id === first.id)?.name ?? first.id
            this.notifications.error(this.t('settings.clientInstallFailed', {
                name: clientName,
                error: first.error,
            }))
        }
        return result
    }

    getTabId (tab: BaseTabComponent): string {
        return this.ensureTabId(this.resolveTopTab(tab))
    }

    getTabById (tabId: string): BaseTabComponent | undefined {
        return this.tabsById.get(tabId)
    }

    switchToSpace (spaceId: string): SpaceRecord {
        const space = this.spaceManager.selectSpace(spaceId)
        this.reconcileActiveSpaceTab(undefined, false)
        return space
    }

    moveTabToSpaceFromUi (tabId: string, targetSpaceId: string): void {
        this.spaceManager.moveTabToSpace(tabId, targetSpaceId)
        this.reconcileActiveSpaceTab(undefined, false)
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

    isOpeningBackgroundAgentTab (): boolean {
        return Boolean(
            this.pendingAgentOpen
            && this.pendingAgentOpen.prevSpaceId !== this.pendingAgentOpen.spaceId,
        )
    }

    takeControlByUser (spaceId: string): void {
        const before = this.spaceManager.getSpace(spaceId)
        this.activityCoordinator.clearSpace(spaceId)
        for (const tab of this.spaceManager.getTabsInSpace(spaceId)) {
            this.commandRunner.cancelTab(tab.tabId, 'User took control of the space')
        }
        this.spaceManager.takeControlByUser(spaceId)
        this.approvalManager.denyAllForSpace(spaceId, 'User took control of the space')
        this.sftpTransfers.cancelForSpace(spaceId)
        this.syncAllTerminalLocks()
        this.focusActiveSpaceTerminal(spaceId)
        if (before?.kind === 'agent') {
            this.recordSpaceEvent(before, 'space_take_control_user', this.t('timeline.eventUserTakeover'))
        }
    }

    returnControlToAgent (spaceId: string): void {
        const before = this.spaceManager.getSpace(spaceId)
        this.spaceManager.returnControlToAgent(spaceId)
        this.syncAllTerminalLocks()
        if (before?.kind === 'agent') {
            this.recordSpaceEvent(before, 'space_return_agent', this.t('timeline.eventReturnAgent'))
        }
    }

    decideApproval (approvalId: string, decision: ApprovalDecision): void {
        if (decision === 'allow_space') {
            const req = this.approvalManager.getPending().find(item => item.id === approvalId)
            if (req && !req.mandatory && this.spaceManager.getSpace(req.spaceId)?.kind === 'agent') {
                this.spaceManager.setSpaceApprovalOverride(req.spaceId, 'auto', this.getConfig().approvalMode)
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
            await this.finishSpace({ spaceId, keep: [] }, { initiatedByUserUi: true })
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
        const globalMode = this.getConfig().approvalMode
        if (params.spaceId) {
            const existing = this.spaceManager.getSpace(params.spaceId)
            if (!existing) {
                throw new SpaceError('SPACE_NOT_FOUND', `Agent space '${params.spaceId}' not found`, { spaceId: params.spaceId })
            }
            if (existing.kind !== 'agent') {
                throw new SpaceError('SPACE_NOT_AGENT', `Space '${params.spaceId}' is a user space`, { spaceId: params.spaceId })
            }
            if (existing.ownership === 'agent') {
                const allowedOverride = resolveAgentRequestedApprovalOverride(
                    globalMode,
                    params.approvalMode,
                    existing.approvalOverride,
                )
                if (allowedOverride) {
                    this.spaceManager.setSpaceApprovalOverride(existing.id, allowedOverride, globalMode)
                }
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
            if (byName.ownership === 'agent') {
                const allowedOverride = resolveAgentRequestedApprovalOverride(
                    globalMode,
                    params.approvalMode,
                    byName.approvalOverride,
                )
                if (allowedOverride) {
                    this.spaceManager.setSpaceApprovalOverride(byName.id, allowedOverride, globalMode)
                }
            }
            return {
                space: this.spaceManager.getSpace(byName.id)!,
                created: false,
                tabs: this.buildTabSnapshots(byName.id),
            }
        }

        const allowedOverride = resolveAgentRequestedApprovalOverride(globalMode, params.approvalMode, null)
        const created = this.spaceManager.createAgentSpace(name, {
            color: params.color,
            approvalOverride: allowedOverride,
        })
        this.recordSpaceEvent(created, 'space_create', this.t('timeline.eventSpaceCreated', { name: created.name }))
        return {
            space: created,
            created: true,
            tabs: [],
        }
    }

    async selectSpace (params: { spaceId: string }): Promise<{ activeSpaceId: string, space: SpaceRecord }> {
        const target = this.spaceManager.getSpace(params.spaceId)
        if (!target) {
            throw new SpaceError('SPACE_NOT_FOUND', `Space '${params.spaceId}' not found`, { spaceId: params.spaceId })
        }
        const currentActiveId = this.spaceManager.getActiveSpaceId()
        if (requiresMandatoryUserApproval({
            action: 'space_select',
            activeSpaceId: currentActiveId,
            targetSpaceId: target.id,
        })) {
            const ticket = this.referenceMonitor.issueSpaceTicket(this.spaceManager, {
                action: 'space_select',
                spaceId: target.id,
                requireAgentOwnership: false,
            })
            await this.ensureApproved(
                target,
                null,
                'space_select',
                `Switch visible window to '${target.name}'`,
                `Switch active Tabby space from '${currentActiveId}' to '${target.name}' (${target.id})`,
                { forceApproval: true },
            )
            this.referenceMonitor.verifyCommit(this.spaceManager, ticket)
        }
        const space = this.runInZone(() => this.switchToSpace(params.spaceId))
        if (space.kind === 'agent') {
            this.recordSpaceEvent(space, 'space_select', this.t('timeline.eventSpaceSelected', { name: space.name }))
        }
        return { activeSpaceId: this.spaceManager.getActiveSpaceId(), space }
    }

    async handOffSpace (params: { spaceId: string, reason: string }): Promise<{ space: SpaceRecord }> {
        this.spaceManager.assertAgentControl(params.spaceId)
        this.activityCoordinator.clearSpace(params.spaceId)
        this.approvalManager.denyAllForSpace(params.spaceId, 'Space handed off to user')
        this.sftpTransfers.cancelForSpace(params.spaceId)
        const space = this.runInZone(() => {
            const updated = this.spaceManager.handOffToUser(params.spaceId, params.reason)
            this.notifications.notice(`Tabby Space [${updated.name}]: ${updated.handOffReason}`)
            return updated
        })
        this.recordSpaceEvent(space, 'space_hand_off', space.handOffReason ?? this.t('rail.manualAction'))
        return { space }
    }

    async takeOverSpace (params: { spaceId: string }): Promise<{ space: SpaceRecord, tabs: TabSnapshot[] }> {
        const existing = this.spaceManager.getSpace(params.spaceId)
        if (!existing) {
            throw new SpaceError('SPACE_NOT_FOUND', `Space '${params.spaceId}' not found`, { spaceId: params.spaceId })
        }
        if (existing.kind !== 'agent') {
            throw new SpaceError('SPACE_NOT_AGENT', `Space '${params.spaceId}' is not an agent space`, { spaceId: params.spaceId })
        }
        if (existing.ownership !== 'agent') {
            const ticket = this.referenceMonitor.issueSpaceTicket(this.spaceManager, {
                action: 'space_take_over',
                spaceId: existing.id,
                requireAgentOwnership: false,
            })
            const forceApproval = requiresMandatoryUserApproval({
                action: 'space_take_over',
                spaceOwnership: existing.ownership,
            })
            await this.ensureApproved(
                existing,
                null,
                'space_take_over',
                `Resume agent control of '${existing.name}'`,
                `Return space '${existing.name}' (${existing.id}, ownership=${existing.ownership}) to AI control`,
                { forceApproval },
            )
            this.referenceMonitor.verifyCommit(this.spaceManager, ticket)
        }
        const space = this.runInZone(() => this.spaceManager.claimOrTakeOverByAgent(params.spaceId))
        this.recordSpaceEvent(space, 'space_take_over', this.t('timeline.eventAgentTakeover'))
        return {
            space,
            tabs: this.buildTabSnapshots(space.id),
        }
    }

    async finishSpace (
        params: { spaceId: string, keep?: string[] },
        options?: { initiatedByUserUi?: boolean },
    ): Promise<{
        spaceId: string
        spaceClosed: boolean
        closedTabIds: string[]
        keptTabIds: string[]
        protectedUserTabIds: string[]
    }> {
        if (!options?.initiatedByUserUi) {
            this.spaceManager.assertAgentControl(params.spaceId)
        }
        const before = this.spaceManager.getSpace(params.spaceId)
        this.activityCoordinator.clearSpace(params.spaceId)
        this.approvalManager.denyAllForSpace(params.spaceId, 'Agent space finished')
        this.sftpTransfers.cancelForSpace(params.spaceId)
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
        if (before) {
            this.recordSpaceEvent(
                before,
                'space_finish',
                this.t('timeline.eventSpaceFinished', {
                    closed: plan.closedTabIds.length,
                    kept: plan.keptTabIds.length,
                }),
            )
        }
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

    async quickConnect (params: {
        spaceId: string
        query: string
        label?: string
        waitReadyMs?: number
        signal?: AbortSignal
    }): Promise<{ tab: TabSnapshot }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const ticket = this.referenceMonitor.issueSpaceTicket(this.spaceManager, {
            action: 'quick_connect',
            spaceId: space.id,
            requireAgentOwnership: true,
        })
        const query = params.query.trim()
        if (!parseQuickConnectQuery(query)) {
            throw new SpaceError('INVALID_PARAMS', `Invalid or unsafe quick-connect target '${query}'`, { query })
        }
        const savedProfiles = await this.profiles.getProfiles({ includeBuiltin: false })
        const matchedSaved = matchSavedProfileForQuickConnect(query, savedProfiles)
        const profile = matchedSaved ?? await this.resolveQuickConnectProfile(query)
        if (!profile) {
            throw new SpaceError('QUICK_CONNECT_FAILED', `Could not parse quick-connect target '${query}'`, { query })
        }

        const forceApproval = requiresMandatoryUserApproval({
            action: 'quick_connect',
            matchesSavedProfile: Boolean(matchedSaved),
        })
        await this.ensureApproved(
            space,
            null,
            'quick_connect',
            `Quick connect (${profile.name || query})`,
            matchedSaved
                ? `Target: ${query} (${profile.type})\nMatched saved profile: ${matchedSaved.name || matchedSaved.id}`
                : `Target: ${query} (${profile.type})\nUnregistered remote connection requires explicit approval.`,
            { forceApproval, signal: params.signal },
        )
        this.referenceMonitor.verifyCommit(this.spaceManager, ticket)

        return this.openTabIntoAgentSpace({
            spaceId: space.id,
            ticket,
            tool: 'quick_connect',
            activitySummary: this.t('bridge.actQuickConnect', { target: profile.name || query }),
            label: params.label,
            waitReadyMs: params.waitReadyMs ?? 4_000,
            prepareFn: () => this.prepareProfileOpenFn(profile),
            openFn: () => this.profiles.openNewTabForProfile(profile),
            failureMessage: `Tabby failed to quick-connect '${query}'`,
            logTarget: profile.name || query,
        })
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
        signal?: AbortSignal
    }): Promise<{ tab: TabSnapshot }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const ticket = this.referenceMonitor.issueSpaceTicket(this.spaceManager, {
            action: 'tab_open',
            spaceId: space.id,
            requireAgentOwnership: true,
        })
        const profile = await this.resolveProfile(params.profileId, params.profileName)

        await this.ensureApproved(space, null, 'tab_open', `Open tab (${profile.name})`, `Profile: ${profile.name} (${profile.type})`, { signal: params.signal })
        this.referenceMonitor.verifyCommit(this.spaceManager, ticket)

        return this.openTabIntoAgentSpace({
            spaceId: space.id,
            ticket,
            tool: 'tab_open',
            activitySummary: this.t('bridge.actOpenTab', { name: profile.name }),
            label: params.label,
            waitReadyMs: params.waitReadyMs ?? 4_000,
            prepareFn: () => this.prepareProfileOpenFn(profile),
            openFn: () => this.profiles.openNewTabForProfile(profile),
            failureMessage: `Tabby failed to open profile '${profile.name}'`,
            logTarget: profile.name,
        })
    }

    private async prepareProfileOpenFn (profile: PartialProfile<Profile>): Promise<(() => Promise<BaseTabComponent | null>) | null> {
        if (typeof this.profiles.newTabParametersForProfile !== 'function') {
            return null
        }
        const tabParams = await this.runInZoneAsync(() => this.profiles.newTabParametersForProfile(profile))
        if (!tabParams) {
            return async () => null
        }
        return async () => this.app.openNewTab(tabParams)
    }

    private isRegisteredTabInActiveSpace (candidate: unknown): boolean {
        if (!candidate || typeof candidate !== 'object') {
            return false
        }
        const top = this.resolveTopTab(candidate as BaseTabComponent)
        const tabId = this.tabIds.get(top)
        if (!tabId) {
            return false
        }
        const meta = this.spaceManager.getTab(tabId)
        return Boolean(meta && meta.spaceId === this.spaceManager.getActiveSpaceId())
    }

    private openTabIntoAgentSpace (opts: {
        spaceId: string
        ticket?: ReferenceMonitorTicket
        tool: string
        activitySummary: string
        label?: string
        waitReadyMs: number
        prepareFn?: () => Promise<(() => Promise<BaseTabComponent | null>) | null>
        openFn: () => Promise<BaseTabComponent | null>
        failureMessage: string
        logTarget?: string
    }): Promise<{ tab: TabSnapshot }> {
        return this.enqueueOpenTab(() => this.withLoggedActivity(
            opts.spaceId,
            opts.tool,
            opts.activitySummary,
            {
                category: 'tab',
                actionKind: 'tab',
                tabLabel: opts.label ?? null,
                target: opts.logTarget ?? null,
            },
            async () => {
                if (opts.ticket) {
                    this.referenceMonitor.verifyCommit(this.spaceManager, opts.ticket)
                } else {
                    this.spaceManager.assertAgentControl(opts.spaceId)
                }
                const preparedOpenFn = (await opts.prepareFn?.()) ?? opts.openFn
                if (opts.ticket) {
                    this.referenceMonitor.verifyCommit(this.spaceManager, opts.ticket)
                } else {
                    this.spaceManager.assertAgentControl(opts.spaceId)
                }

                const prevActiveTab = this.app.activeTab
                const prevSpaceId = this.spaceManager.getActiveSpaceId()
                const isBackgroundSpace = prevSpaceId !== opts.spaceId
                const prevFocusedEl = typeof document !== 'undefined'
                    ? (document.activeElement as HTMLElement | null)
                    : null

                this.pendingAgentOpen = {
                    spaceId: opts.spaceId,
                    label: opts.label,
                    prevActiveTab,
                    prevSpaceId,
                }

                let opened: BaseTabComponent | null = null
                try {
                    opened = await runWithoutStealingTabSelection({
                        app: this.app,
                        isBackgroundSpace,
                        canSelectDuringOpen: candidate => this.isRegisteredTabInActiveSpace(candidate),
                        openFn: () => this.runInZoneAsync(() => preparedOpenFn()),
                        afterOpenTick: () => this.tickUi(),
                    })
                } finally {
                    this.pendingAgentOpen = null
                }

                if (!opened) {
                    throw new SpaceError('INTERNAL_ERROR', opts.failureMessage)
                }

                const top = this.resolveTopTab(opened)
                const tabId = this.ensureTabId(top)
                const record = this.spaceManager.getTab(tabId)
                    ?? this.spaceManager.registerTab(tabId, { spaceId: opts.spaceId, origin: 'agent', label: opts.label })
                if (record.spaceId !== opts.spaceId) {
                    this.spaceManager.moveTabToSpace(tabId, opts.spaceId)
                }

                if (isBackgroundSpace) {
                    this.reconcileActiveSpaceTab(undefined, false)
                }
                this.tickUi()
                if (isBackgroundSpace) {
                    restoreFocusIfStolen(
                        prevFocusedEl,
                        () => (typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null),
                    )
                }

                this.attachSessionObserver(tabId, top)
                this.attachUserInputGuard(tabId, top)

                const waitMs = Math.min(30_000, Math.max(0, Math.floor(opts.waitReadyMs)))
                if (waitMs > 0) {
                    await this.waitForTerminalReady(top, waitMs)
                }
                // Re-scan panes after async recovery/readiness in case child views mounted post-tabOpened$.
                this.attachSessionObserver(tabId, top)
                this.attachUserInputGuard(tabId, top)

                const finalTab = this.spaceManager.getTab(tabId)
                if (!finalTab) {
                    throw new SpaceError('TAB_NOT_FOUND', `Tab '${tabId}' closed during initialization`, { tabId })
                }
                return { tab: this.buildSingleTabSnapshot(finalTab) }
            },
            res => ({ summary: `${res.tab.label} · ${opts.activitySummary}` }),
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

        const sourceSpace = this.spaceManager.getSpace(existing.spaceId)
        if (existing.spaceId !== space.id && requiresMandatoryUserApproval({
            action: 'tab_adopt',
            tabOrigin: existing.origin,
            sourceSpaceKind: sourceSpace?.kind,
            sourceSpaceOwnership: sourceSpace?.ownership,
        })) {
            const ticket = this.referenceMonitor.issueAdoptTicket(this.spaceManager, {
                spaceId: space.id,
                tabId: existing.tabId,
                fingerprint: this.computeAdoptTabFingerprint(existing.tabId),
            })
            await this.ensureApproved(
                space,
                existing.label,
                'tab_adopt',
                `Adopt user tab '${title}'`,
                `Move tab ${params.tabId} (${title}) into agent space '${space.name}'`,
                { forceApproval: true },
            )
            this.referenceMonitor.verifyCommit(
                this.spaceManager,
                ticket,
                id => this.inspectAdoptTabState(id),
            )
        }

        const liveTop = this.tabsById.get(params.tabId)
        if (!this.spaceManager.getTab(params.tabId)) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${params.tabId}' no longer exists`, { tabId: params.tabId })
        }
        const updated = this.spaceManager.adoptTabIntoAgentSpace(params.tabId, space.id, params.label)
        if (liveTop) {
            this.attachSessionObserver(updated.tabId, liveTop)
            this.attachUserInputGuard(updated.tabId, liveTop)
        }
        this.reconcileActiveSpaceTab(undefined, false)
        const snap = this.buildSingleTabSnapshot(updated)
        this.recordSpaceEvent(space, 'tab_adopt', `${updated.label} · ${title}`, {
            category: 'tab',
            actionKind: 'tab',
            tabId: updated.tabId,
            tabLabel: updated.label,
            target: this.describeTabTarget(updated.tabId),
        })
        return { tab: snap }
    }

    async releaseTab (params: { spaceId: string, tab: string }): Promise<{ tab: TabSnapshot }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const moved = this.spaceManager.releaseTabFromAgentSpace(params.spaceId, params.tab)
        this.commandRunner.cancelTab(moved.tabId, 'Tab released to user space')
        this.sftpTransfers.cancelForTab(moved.tabId)
        this.reconcileActiveSpaceTab(undefined, false)
        this.recordSpaceEvent(space, 'tab_release', `${params.tab} → ${moved.spaceId}`, {
            category: 'tab',
            actionKind: 'tab',
            tabId: moved.tabId,
            tabLabel: params.tab,
            target: this.describeTabTarget(moved.tabId),
        })
        return { tab: this.buildSingleTabSnapshot(moved) }
    }

    async closeTab (params: { spaceId: string, tab: string }): Promise<{ closed: boolean, tabId: string, label: string }> {
        const space = this.spaceManager.getSpace(params.spaceId)
        const record = this.spaceManager.assertCanCloseTabByAgent(params.spaceId, params.tab)
        const target = this.describeTabTarget(record.tabId)
        const top = this.tabsById.get(record.tabId)
        if (top && this.app.tabs.includes(top)) {
            await this.runInZoneAsync(() => this.app.closeTab(top, false))
        }
        this.spaceManager.unregisterTab(record.tabId)
        this.cleanupTab(record.tabId)
        this.tickUi()
        if (space) {
            this.recordSpaceEvent(space, 'tab_close', record.label, {
                category: 'tab',
                actionKind: 'tab',
                tabId: record.tabId,
                tabLabel: record.label,
                target,
            })
        }
        return { closed: true, tabId: record.tabId, label: record.label }
    }

    async selectTab (params: { spaceId: string, tab: string, focusWindow?: boolean }): Promise<{ tab: TabSnapshot, windowFocused: boolean }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const initialRecord = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const initialTop = this.tabsById.get(initialRecord.tabId)
        if (!initialTop || !this.app.tabs.includes(initialTop)) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${initialRecord.tabId}' is no longer open`, { tabId: initialRecord.tabId })
        }

        const focusWindow = Boolean(params.focusWindow)
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'tab_select',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, undefined, true),
        })
        if (focusWindow) {
            const forceApproval = requiresMandatoryUserApproval({
                action: 'tab_select',
                focusWindow,
                activeSpaceId: this.spaceManager.getActiveSpaceId(),
                targetSpaceId: space.id,
            })
            await this.ensureApproved(
                space,
                initialRecord.label,
                'tab_select',
                `Focus window on ${initialRecord.label} in '${space.name}'`,
                `Switch active Tabby window to space '${space.name}' (${space.id}), tab ${initialRecord.label}`,
                { forceApproval },
            )
            this.referenceMonitor.verifyCommit(
                this.spaceManager,
                ticket,
                id => this.inspectTabTargetState(id, undefined, true),
            )
        }

        const record = this.spaceManager.getTab(ticket.expectedTabId!)
        const top = record ? this.tabsById.get(record.tabId) : undefined
        if (!record || !top || !this.app.tabs.includes(top)) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${ticket.expectedTabId}' is no longer open`, { tabId: ticket.expectedTabId })
        }

        this.spaceManager.setLastActiveTab(space.id, record.tabId)
        let windowFocused = false
        if (focusWindow || this.spaceManager.getActiveSpaceId() === space.id) {
            this.runInZone(() => {
                if (focusWindow) {
                    this.spaceManager.selectSpace(space.id)
                }
                this.app.selectTab(top)
            })
            windowFocused = true
        }
        this.recordSpaceEvent(space, 'tab_select', `${record.label}${windowFocused ? ' · focus' : ''}`, {
            category: 'tab',
            actionKind: 'tab',
            tabId: record.tabId,
            tabLabel: record.label,
            target: this.describeTabTarget(record.tabId),
        })
        return { tab: this.buildSingleTabSnapshot(record), windowFocused }
    }

    async duplicateTab (params: { spaceId: string, tab: string, label?: string, waitReadyMs?: number }): Promise<{ tab: TabSnapshot }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const top = this.tabsById.get(record.tabId)
        if (!top || !this.app.tabs.includes(top)) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${record.tabId}' is no longer open`, { tabId: record.tabId })
        }

        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'tab_duplicate',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, undefined, true),
        })
        await this.ensureApproved(
            space,
            record.label,
            'tab_duplicate',
            `Duplicate tab ${record.label}`,
            `Duplicate '${top.customTitle || top.title || record.label}' into space '${space.name}'`,
        )
        this.referenceMonitor.verifyCommit(
            this.spaceManager,
            ticket,
            id => this.inspectTabTargetState(id, undefined, true),
        )
        const liveRecord = this.spaceManager.getTab(ticket.expectedTabId!)
        const liveTop = liveRecord ? this.tabsById.get(liveRecord.tabId) : undefined
        if (!liveRecord || !liveTop || !this.app.tabs.includes(liveTop)) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${ticket.expectedTabId}' is no longer open`, { tabId: ticket.expectedTabId })
        }

        return this.openTabIntoAgentSpace({
            spaceId: space.id,
            ticket,
            tool: 'tab_duplicate',
            activitySummary: this.t('bridge.actDuplicateTab', { label: liveRecord.label }),
            label: params.label,
            waitReadyMs: params.waitReadyMs ?? 4_000,
            openFn: () => this.app.duplicateTab(liveTop),
            failureMessage: `Tabby failed to duplicate tab '${liveRecord.label}'`,
            logTarget: this.describeTabTarget(liveRecord.tabId) ?? undefined,
        })
    }

    async renameTab (params: { spaceId: string, tab: string, title?: string, label?: string }): Promise<{ tab: TabSnapshot }> {
        if (params.title === undefined && params.label === undefined) {
            throw new SpaceError('INVALID_PARAMS', 'tab_rename requires at least one of title or label')
        }
        const cleanTitle = params.title !== undefined ? params.title.trim() : undefined
        if (cleanTitle !== undefined && !cleanTitle) {
            throw new SpaceError('INVALID_PARAMS', 'Tab title must not be empty')
        }
        const cleanLabel = params.label !== undefined ? params.label.trim() : undefined
        if (cleanLabel !== undefined && !cleanLabel) {
            throw new SpaceError('INVALID_PARAMS', 'Tab label must not be empty')
        }

        const space = this.spaceManager.assertAgentControl(params.spaceId)
        let record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const top = this.tabsById.get(record.tabId)
        if (!top) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${record.tabId}' is no longer open`, { tabId: record.tabId })
        }

        if (cleanLabel !== undefined) {
            record = this.spaceManager.renameTabLabel(space.id, record.tabId, cleanLabel)
        }
        if (cleanTitle !== undefined) {
            this.runInZone(() => {
                top.customTitle = ''
                top.setTitle(cleanTitle)
                top.customTitle = cleanTitle
                if (typeof this.app.emitTabsChanged === 'function') {
                    this.app.emitTabsChanged()
                }
            })
        }
        this.recordSpaceEvent(space, 'tab_rename', `${record.label}${cleanTitle ? ` → ${cleanTitle}` : ''}`, {
            category: 'tab',
            actionKind: 'tab',
            tabId: record.tabId,
            tabLabel: record.label,
            target: this.describeTabTarget(record.tabId),
        })
        return { tab: this.buildSingleTabSnapshot(record) }
    }

    async splitTab (params: {
        spaceId: string
        tab: string
        direction?: SplitPaneDirection
        paneIndex?: number
        waitReadyMs?: number
    }): Promise<{ tab: TabSnapshot, panes: PaneSnapshot[], newPaneIndex: number }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const target = this.resolvePaneTerminal(record.tabId, params.paneIndex)
        if (!(target.top instanceof SplitTabComponent)) {
            throw new SpaceError('TAB_NOT_TERMINAL', `Tab '${record.label}' does not support split panes`, { tabId: record.tabId })
        }

        const direction = params.direction ?? 'right'
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'tab_split',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        await this.ensureApproved(
            space,
            record.label,
            'tab_split',
            `Split tab ${record.label} (${direction})`,
            `Split pane ${target.paneIndex} of ${record.label} to the ${direction}`,
        )
        const { record: liveRecord, top, term, paneIndex } = this.commitTabTicket(ticket, params.paneIndex)
        const liveTarget = { top, term, paneIndex }
        if (!(liveTarget.top instanceof SplitTabComponent)) {
            throw new SpaceError('TAB_NOT_TERMINAL', `Tab '${liveRecord.label}' does not support split panes`, { tabId: liveRecord.tabId })
        }

        const splitTop = liveTarget.top
        const splitDir = SPLIT_DIRECTION_MAP[direction]
        return this.withLoggedActivity(
            space.id,
            'tab_split',
            this.t('bridge.actSplitTab', { label: liveRecord.label }),
            {
                category: 'tab',
                actionKind: 'tab',
                tabId: liveRecord.tabId,
                tabLabel: liveRecord.label,
                paneIndex: liveTarget.paneIndex,
                target: this.describeTabTarget(liveRecord.tabId, liveTarget.paneIndex),
            },
            async () => {
                const created = await this.runInZoneAsync(() => splitTop.splitTab(liveTarget.term, splitDir))
                if (!created) {
                    throw new SpaceError('INTERNAL_ERROR', `Tabby failed to split tab '${liveRecord.label}'`)
                }
                this.attachSessionObserver(liveRecord.tabId, splitTop)
                this.attachUserInputGuard(liveRecord.tabId, splitTop)
                const waitMs = Math.min(30_000, Math.max(0, Math.floor(params.waitReadyMs ?? 3_000)))
                if (waitMs > 0 && isTerminalTab(created)) {
                    await this.waitForSpecificTerminalReady(created, waitMs)
                }
                const panes = this.buildPaneSnapshots(liveRecord.tabId, splitTop)
                const newPaneIndex = Math.max(0, splitTop.getAllTabs().indexOf(created))
                return { tab: this.buildSingleTabSnapshot(liveRecord), panes, newPaneIndex }
            },
        )
    }

    async listPanes (params: { spaceId: string, tab: string }): Promise<{ tabId: string, label: string, panes: PaneSnapshot[] }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const top = this.tabsById.get(record.tabId)
        if (!top) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${record.tabId}' is no longer open`, { tabId: record.tabId })
        }
        const result = {
            tabId: record.tabId,
            label: record.label,
            panes: this.buildPaneSnapshots(record.tabId, top),
        }
        this.recordSpaceEvent(space, 'pane_list', `${record.label} (${result.panes.length} panes)`, {
            category: 'tab',
            actionKind: 'read',
            tabId: record.tabId,
            tabLabel: record.label,
            target: this.describeTabTarget(record.tabId),
        })
        return result
    }

    async focusPane (params: {
        spaceId: string
        tab: string
        paneIndex: number
    }): Promise<{ tabId: string, label: string, focusedPaneIndex: number, panes: PaneSnapshot[] }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const top = this.tabsById.get(record.tabId)
        if (!top) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${record.tabId}' is no longer open`, { tabId: record.tabId })
        }
        const panes = this.getPaneTabs(top)
        if (params.paneIndex < 0 || params.paneIndex >= panes.length) {
            throw new SpaceError('PANE_NOT_FOUND', `Pane index ${params.paneIndex} out of range (0..${Math.max(0, panes.length - 1)})`, {
                tabId: record.tabId,
                paneIndex: params.paneIndex,
                paneCount: panes.length,
            })
        }
        if (top instanceof SplitTabComponent) {
            this.runInZone(() => top.focus(panes[params.paneIndex]))
        }
        this.recordSpaceEvent(space, 'pane_focus', `${record.label} · pane ${params.paneIndex}`, {
            category: 'tab',
            actionKind: 'tab',
            tabId: record.tabId,
            tabLabel: record.label,
            paneIndex: params.paneIndex,
            target: this.describeTabTarget(record.tabId, params.paneIndex),
        })
        return {
            tabId: record.tabId,
            label: record.label,
            focusedPaneIndex: params.paneIndex,
            panes: this.buildPaneSnapshots(record.tabId, top),
        }
    }

    async execCommand (params: {
        spaceId: string
        tab: string
        command: string
        mode?: ExecMode
        onTimeout?: ExecTimeoutAction
        background?: boolean
        paneIndex?: number
        timeoutMs?: number
        idleMs?: number
        maxChars?: number
        rawOutput?: boolean
        signal?: AbortSignal
    }): Promise<ExecCommandResult> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const resolved = this.resolvePaneTerminal(record.tabId, params.paneIndex)
        this.assertTerminalSessionOpen(resolved.term, record.tabId, record.label)

        const preview = params.command.length > 72 ? `${params.command.slice(0, 72)}...` : params.command
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'exec_command',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        await this.ensureApproved(space, record.label, 'exec_command', `Run command in ${record.label}`, params.command, { signal: params.signal })

        // Verify ownership epoch, label binding, pane identity, and SSH target fingerprint before committing.
        const { record: liveRecord, term, paneIndex } = this.commitTabTicket(ticket, params.paneIndex)
        const live = { term, paneIndex }
        this.assertTerminalSessionOpen(live.term, liveRecord.tabId, liveRecord.label)

        return this.withLoggedActivity(
            space.id,
            'exec_command',
            `${liveRecord.label} · ${preview}`,
            {
                category: 'terminal',
                actionKind: 'exec',
                tabId: liveRecord.tabId,
                tabLabel: liveRecord.label,
                paneIndex: live.paneIndex,
                target: this.describeTabTarget(liveRecord.tabId, live.paneIndex),
                command: params.command,
            },
            async () => {
                const channel = this.createTerminalChannel(liveRecord.tabId, live.term, live.paneIndex)
                return this.commandRunner.execCommand(channel, {
                    command: params.command,
                    mode: params.mode,
                    onTimeout: params.onTimeout,
                    background: params.background,
                    timeoutMs: params.timeoutMs,
                    idleMs: params.idleMs,
                    maxChars: params.maxChars,
                    rawOutput: params.rawOutput,
                    signal: params.signal,
                })
            },
            res => ({
                status: res.background ? 'ok' : (res.timedOut ? 'timeout' : (res.exitCode !== null && res.exitCode !== 0 ? 'error' : 'ok')),
                errorCode: res.background ? null : (res.timedOut ? 'EXEC_TIMEOUT' : (res.exitCode !== null && res.exitCode !== 0 ? 'NON_ZERO_EXIT' : null)),
                exitCode: res.exitCode,
                outputPreview: sanitizeActivityPreview(res.output, 1200),
            }),
        )
    }

    async sendInput (params: {
        spaceId: string
        tab: string
        text?: string
        pressEnter?: boolean
        signal?: InputSignal
        paneIndex?: number
    }): Promise<{ sent: boolean, bytes: number }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        this.resolvePaneTerminal(record.tabId, params.paneIndex)

        const payload = buildInputPayload(params)
        if (!payload) {
            throw new SpaceError('INVALID_PARAMS', 'send_input requires at least one of text, pressEnter, or signal')
        }

        const summary = params.signal
            ? `Send ${params.signal} to ${record.label}`
            : `Send input to ${record.label}`
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'send_input',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        await this.ensureApproved(space, record.label, 'send_input', summary, payload)
        const { record: liveRecord, term, paneIndex } = this.commitTabTicket(ticket, params.paneIndex)
        const live = { term, paneIndex }

        const keycaps = describeInputKeycaps({
            text: params.text,
            pressEnter: params.pressEnter,
            signal: params.signal,
        })
        const bytes = Buffer.byteLength(payload, 'utf8')
        return this.withLoggedActivity(
            space.id,
            'send_input',
            this.t('bridge.actSendInput', { label: liveRecord.label }),
            {
                category: 'terminal',
                actionKind: params.signal ? 'signal' : 'input',
                tabId: liveRecord.tabId,
                tabLabel: liveRecord.label,
                paneIndex: live.paneIndex,
                target: this.describeTabTarget(liveRecord.tabId, live.paneIndex),
                inputKeycaps: keycaps,
                bytes,
            },
            async () => {
                this.sendAgentTerminalInput(live.term, payload)
                return { sent: true, bytes }
            },
        )
    }

    async readBuffer (params: {
        spaceId: string
        tab: string
        tail?: number
        offset?: number
        limit?: number
        paneIndex?: number
    }): Promise<BufferReadResult> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const { term } = this.resolvePaneTerminal(record.tabId, params.paneIndex)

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

        const result = paginateLines(lines, {
            tail: params.tail,
            offset: params.offset,
            limit: params.limit,
            alternateScreen: Boolean(term.alternateScreenActive),
            cursorY: (activeBuf.baseY ?? 0) + (activeBuf.cursorY ?? 0),
        })
        const lineRange = `${result.startLine}..${result.endLine} / ${result.totalLines}`
        this.recordSpaceEvent(space, 'read_buffer', `${record.label} · ${lineRange}`, {
            category: 'terminal',
            actionKind: 'read',
            tabId: record.tabId,
            tabLabel: record.label,
            paneIndex: params.paneIndex ?? 0,
            target: this.describeTabTarget(record.tabId, params.paneIndex),
            lineRange,
            outputPreview: sanitizeActivityPreview(result.lines.slice(-12).join('\n'), 800),
        })
        return result
    }

    async waitForOutput (params: {
        spaceId: string
        tab: string
        pattern?: string
        timeoutMs?: number
        idleMs?: number
        maxChars?: number
        rawOutput?: boolean
        paneIndex?: number
    }): Promise<{
        output: string
        matched: boolean
        timedOut: boolean
        truncated: boolean
        durationMs: number
    }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const resolved = this.resolvePaneTerminal(record.tabId, params.paneIndex)

        return this.withLoggedActivity(
            space.id,
            'wait_for_output',
            this.t('bridge.actWaitOutput', { label: record.label }),
            {
                category: 'terminal',
                actionKind: 'wait',
                tabId: record.tabId,
                tabLabel: record.label,
                paneIndex: resolved.paneIndex,
                target: this.describeTabTarget(record.tabId, resolved.paneIndex),
                pattern: params.pattern ?? null,
            },
            async () => {
                const channel = this.createTerminalChannel(record.tabId, resolved.term, resolved.paneIndex)
                return this.commandRunner.waitForOutput(channel, params)
            },
            res => ({
                status: res.timedOut ? 'timeout' : 'ok',
                errorCode: res.timedOut ? 'EXEC_TIMEOUT' : null,
                matched: res.matched,
                outputPreview: sanitizeActivityPreview(res.output, 800),
            }),
        )
    }

    async getCommandStatus (params: {
        spaceId: string
        tab?: string
        paneIndex?: number
    }): Promise<{ running: boolean, commands: RunningCommandInfo[] }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        if (params.tab) {
            const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
            if (params.paneIndex !== undefined) {
                const active = this.commandRunner.getActiveCommand(record.tabId, params.paneIndex)
                const commands = active ? [{ ...active, label: record.label }] : []
                return { running: commands.length > 0, commands }
            }
            const commands = this.commandRunner
                .listActiveCommands(new Set([record.tabId]))
                .map(cmd => ({ ...cmd, label: record.label }))
            return { running: commands.length > 0, commands }
        }
        const tabsInSpace = this.spaceManager.getTabsInSpace(space.id)
        const labelByTabId = new Map(tabsInSpace.map(t => [t.tabId, t.label]))
        const commands = this.commandRunner
            .listActiveCommands(new Set(labelByTabId.keys()))
            .filter(cmd => params.paneIndex === undefined || cmd.paneIndex === params.paneIndex)
            .map(cmd => ({ ...cmd, label: labelByTabId.get(cmd.tabId) }))
        return { running: commands.length > 0, commands }
    }

    async abortCommand (params: {
        spaceId: string
        tab: string
        paneIndex?: number
    }): Promise<{ aborted: boolean, wasRunning: boolean, signalSent: boolean, tabId: string, label: string, paneIndex: number }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const resolved = this.resolvePaneTerminal(record.tabId, params.paneIndex)

        const result = this.commandRunner.abortCommand(
            record.tabId,
            () => {
                if (!resolved.term.session || resolved.term.session.open === false) {
                    return false
                }
                try {
                    this.sendAgentTerminalInput(resolved.term, '\x03')
                    return true
                } catch {
                    return false
                }
            },
            resolved.paneIndex,
        )
        this.recordSpaceEvent(space, 'command_abort', `${record.label} · Ctrl+C`, {
            category: 'terminal',
            actionKind: 'signal',
            tabId: record.tabId,
            tabLabel: record.label,
            paneIndex: resolved.paneIndex,
            target: this.describeTabTarget(record.tabId, resolved.paneIndex),
            inputKeycaps: describeInputKeycaps({ isAbort: true }),
            status: result.aborted ? 'ok' : 'cancelled',
        })
        return {
            ...result,
            tabId: record.tabId,
            label: record.label,
            paneIndex: resolved.paneIndex,
        }
    }

    async reconnectSession (params: {
        spaceId: string
        tab: string
        paneIndex?: number
        waitReadyMs?: number
    }): Promise<{ reconnected: boolean, tab: TabSnapshot }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const resolved = this.resolvePaneTerminal(record.tabId, params.paneIndex)
        const connectable = resolved.term as ConnectableTabLike
        if (typeof connectable.reconnect !== 'function' && typeof connectable.initializeSession !== 'function') {
            throw new SpaceError('RECONNECT_UNSUPPORTED', `Tab '${record.label}' does not support session reconnection`, {
                tabId: record.tabId,
            })
        }

        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'session_reconnect',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        await this.ensureApproved(
            space,
            record.label,
            'session_reconnect',
            `Reconnect ${record.label}`,
            `Reconnect terminal session in tab '${record.label}'`,
        )
        const { record: liveRecord } = this.commitTabTicket(ticket, params.paneIndex)

        return this.withLoggedActivity(
            space.id,
            'session_reconnect',
            this.t('bridge.actReconnect', { label: liveRecord.label }),
            {
                category: 'terminal',
                actionKind: 'session',
                tabId: liveRecord.tabId,
                tabLabel: liveRecord.label,
                paneIndex: params.paneIndex ?? 0,
                target: this.describeTabTarget(liveRecord.tabId, params.paneIndex),
            },
            async () => {
                const live = this.resolvePaneTerminal(liveRecord.tabId, params.paneIndex)
                const liveConnectable = live.term as ConnectableTabLike
                this.commandRunner.cancelPane(liveRecord.tabId, live.paneIndex, 'Session reconnecting')
                this.sftpTransfers.cancelForTab(liveRecord.tabId)
                if (this.isSshTerminal(live.term) && live.term.sshSession) {
                    this.invalidateSftpSession(live.term.sshSession)
                }
                if (typeof liveConnectable.reconnect === 'function') {
                    await this.runInZoneAsync(() => liveConnectable.reconnect!())
                } else {
                    await this.runInZoneAsync(() => liveConnectable.initializeSession!())
                }
                const waitMs = Math.min(30_000, Math.max(0, Math.floor(params.waitReadyMs ?? 5_000)))
                if (waitMs > 0) {
                    await this.waitForSpecificTerminalReady(live.term, waitMs)
                }
                const reconnected = Boolean(live.term.session?.open)
                return { reconnected, tab: this.buildSingleTabSnapshot(liveRecord) }
            },
            res => ({ status: res.reconnected ? 'ok' : 'error' }),
        )
    }

    async submitKeyboardInteractive (params: {
        spaceId: string
        tab: string
        responses?: string[]
        reject?: boolean
        paneIndex?: number
    }): Promise<{ submitted: boolean, rejected: boolean, responseCount: number }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const resolved = this.resolvePaneTerminal(record.tabId, params.paneIndex)
        if (!this.isSshTerminal(resolved.term)) {
            throw new SpaceError('TAB_NOT_SSH', `Tab '${record.label}' is not an SSH tab`, { tabId: record.tabId })
        }
        const prompt = resolved.term.activeKIPrompt
        if (!prompt) {
            throw new SpaceError('KI_PROMPT_NONE', `No active SSH keyboard-interactive prompt on tab '${record.label}'`, {
                tabId: record.tabId,
            })
        }

        const reject = Boolean(params.reject)
        const responses = params.responses ?? []
        if (!reject && responses.length !== prompt.prompts.length) {
            throw new SpaceError(
                'INVALID_PARAMS',
                `Expected ${prompt.prompts.length} response(s) for active prompt, got ${responses.length}`,
                { expected: prompt.prompts.length, actual: responses.length },
            )
        }

        const promptLabels = prompt.prompts.map(item => item.prompt).join(', ')
        const approvalDetail = reject
            ? `Reject SSH prompt(s): ${promptLabels}`
            : `Submit ${responses.length} redacted response(s) for: ${promptLabels}`
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'ssh_keyboard_interactive',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        await this.ensureApproved(
            space,
            record.label,
            'ssh_keyboard_interactive',
            reject ? `Reject SSH auth on ${record.label}` : `Respond to SSH auth on ${record.label}`,
            approvalDetail,
        )
        const { record: liveRecord } = this.commitTabTicket(ticket, params.paneIndex)

        return this.withLoggedActivity(
            space.id,
            'ssh_keyboard_interactive',
            this.t('bridge.actKiAuth', { label: liveRecord.label }),
            {
                category: 'terminal',
                actionKind: 'input',
                tabId: liveRecord.tabId,
                tabLabel: liveRecord.label,
                paneIndex: params.paneIndex ?? 0,
                target: this.describeTabTarget(liveRecord.tabId, params.paneIndex),
                inputKeycaps: reject ? ['Esc'] : describeInputKeycaps({ redacted: true, pressEnter: true }),
                redacted: true,
                outputPreview: reject ? `[REJECTED] ${promptLabels}` : `[REDACTED] ${promptLabels}`,
            },
            async () => {
                const live = this.resolvePaneTerminal(liveRecord.tabId, params.paneIndex)
                if (!this.isSshTerminal(live.term)) {
                    throw new SpaceError('TAB_NOT_SSH', `Tab '${liveRecord.label}' is not an SSH tab`, { tabId: liveRecord.tabId })
                }
                const liveSsh = live.term
                const activePrompt = liveSsh.activeKIPrompt
                if (!activePrompt || activePrompt !== prompt) {
                    throw new SpaceError('KI_PROMPT_NONE', `SSH keyboard-interactive prompt on '${liveRecord.label}' changed or is no longer active`)
                }
                if (!reject && responses.length !== activePrompt.prompts.length) {
                    throw new SpaceError(
                        'INVALID_PARAMS',
                        `Expected ${activePrompt.prompts.length} response(s) for active prompt, got ${responses.length}`,
                        { expected: activePrompt.prompts.length, actual: responses.length },
                    )
                }
                this.runInZone(() => {
                    if (reject) {
                        activePrompt.reject()
                    } else {
                        for (let i = 0; i < responses.length; i++) {
                            activePrompt.responses[i] = responses[i]
                        }
                        activePrompt.respond()
                    }
                    liveSsh.activeKIPrompt = null
                })
                return { submitted: !reject, rejected: reject, responseCount: reject ? 0 : responses.length }
            },
        )
    }

    async getSessionEnvironment (params: {
        spaceId: string
        tab: string
        paneIndex?: number
    }): Promise<{ environment: SessionEnvironmentInfo }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const { top, term, paneIndex } = this.resolvePaneTerminal(record.tabId, params.paneIndex)
        const ssh = this.isSshTerminal(term) ? term : null
        const profile = term.profile as PartialProfile<Profile> | undefined
        const opts = (profile?.options ?? {}) as Record<string, unknown>

        const cwd = term.session && typeof term.session.getWorkingDirectory === 'function'
            ? await term.session.getWorkingDirectory().catch(() => null)
            : null
        const proc = typeof top.getCurrentProcess === 'function'
            ? await top.getCurrentProcess().catch(() => null)
            : null

        const forwardedPorts = (ssh?.sshSession?.forwardedPorts ?? []).map(fw => ({
            type: String(fw.type ?? ''),
            host: String(fw.host ?? ''),
            port: Number(fw.port ?? 0),
            targetAddress: String(fw.targetAddress ?? ''),
            targetPort: Number(fw.targetPort ?? 0),
            description: String(fw.description ?? ''),
        }))

        const kiInfo = extractKiPromptInfo(ssh)
        const connectable = term as ConnectableTabLike
        const environment: SessionEnvironmentInfo = {
            tabId: record.tabId,
            label: record.label,
            paneIndex,
            kind: classifyTerminalKind(term, Boolean(ssh)),
            title: term.customTitle || term.title || top.title || record.label,
            profileId: profile?.id ?? null,
            profileName: profile?.name ?? null,
            profileType: profile?.type ?? null,
            cwd,
            processName: proc?.name ?? null,
            cols: Number.isFinite(term.size?.columns) ? term.size.columns : null,
            rows: Number.isFinite(term.size?.rows) ? term.size.rows : null,
            alternateScreen: Boolean(term.alternateScreenActive),
            terminalReady: Boolean(term.session?.open && term.frontendIsReady),
            isSessionClosed: this.isTerminalSessionClosed(term),
            canReconnect: canTabReconnect(connectable),
            reconnectOffered: Boolean(connectable.reconnectOffered),
            sshConnected: Boolean(ssh?.sshSession?.open),
            sshHost: typeof opts.host === 'string' ? opts.host : null,
            sshPort: typeof opts.port === 'number' ? opts.port : null,
            sshUser: typeof opts.user === 'string' ? opts.user : null,
            forwardedPorts,
            keyboardInteractivePending: Boolean(kiInfo),
            keyboardInteractivePrompts: kiInfo,
        }
        this.recordSpaceEvent(space, 'session_environment', `${record.label}${cwd ? ` · ${cwd}` : ''}`, {
            category: 'terminal',
            actionKind: 'read',
            tabId: record.tabId,
            tabLabel: record.label,
            paneIndex,
            target: this.describeTabTarget(record.tabId, paneIndex),
        })
        return { environment }
    }

    async sftpList (params: { spaceId: string, tab: string, path: string, paneIndex?: number }): Promise<{ path: string, entries: SftpEntry[] }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const remotePath = validateRemoteSftpPath(params.path, { allowRoot: true, allowCurrentDir: true, label: 'path' })
        const acquire = this.createSftpAcquirer(record.tabId, params.paneIndex)

        return this.withLoggedActivity(
            space.id,
            'sftp_list',
            this.t('bridge.actSftpList', { path: remotePath }),
            {
                category: 'sftp',
                actionKind: 'sftp_file',
                tabId: record.tabId,
                tabLabel: record.label,
                paneIndex: params.paneIndex ?? 0,
                target: this.describeTabTarget(record.tabId, params.paneIndex),
                path: remotePath,
            },
            async () => {
                try {
                    const raw = await withSftpAutoRecovery(acquire, sftp => sftp.readdir(remotePath))
                    const entries: SftpEntry[] = raw.map(item => mapSftpEntry(item))
                    return { path: remotePath, entries }
                } catch (err) {
                    throw wrapSftpError('sftp_list', remotePath, err)
                }
            },
            res => ({ outputPreview: `${res.entries.length} entries` }),
        )
    }

    async sftpStat (params: { spaceId: string, tab: string, path: string, paneIndex?: number }): Promise<{ entry: SftpEntry }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const remotePath = validateRemoteSftpPath(params.path, { allowRoot: true, allowCurrentDir: true, label: 'path' })
        const acquire = this.createSftpAcquirer(record.tabId, params.paneIndex)

        return this.withLoggedActivity(
            space.id,
            'sftp_stat',
            this.t('bridge.actSftpStat', { path: remotePath }),
            {
                category: 'sftp',
                actionKind: 'sftp_file',
                tabId: record.tabId,
                tabLabel: record.label,
                paneIndex: params.paneIndex ?? 0,
                target: this.describeTabTarget(record.tabId, params.paneIndex),
                path: remotePath,
            },
            async () => {
                try {
                    const item = await withSftpAutoRecovery(acquire, sftp => sftp.stat(remotePath))
                    return { entry: mapSftpEntry(item) }
                } catch (err) {
                    throw wrapSftpError('sftp_stat', remotePath, err)
                }
            },
            res => ({ bytes: res.entry.size }),
        )
    }

    async sftpRead (params: {
        spaceId: string
        tab: string
        path: string
        encoding?: 'utf8' | 'base64'
        maxBytes?: number
        paneIndex?: number
    }): Promise<{ path: string, encoding: 'utf8' | 'base64', size: number, truncated: boolean, content: string }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const remotePath = validateRemoteSftpPath(params.path, { allowRoot: false, allowCurrentDir: false, label: 'path' })
        const encoding = params.encoding ?? 'utf8'
        const maxBytes = Math.min(HARD_SFTP_READ_MAX_BYTES, Math.max(1024, Math.floor(params.maxBytes ?? DEFAULT_SFTP_READ_MAX_BYTES)))
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'sftp_read',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        const sensitiveRemote = isSensitiveRemoteSftpPath(remotePath)
        if (sensitiveRemote) {
            const forceApproval = requiresMandatoryUserApproval({ action: 'sftp_guardrail', sensitivePath: true })
            await this.ensureApproved(
                space,
                record.label,
                'sftp_read',
                `SFTP read sensitive file ${remotePath}`,
                `Sensitive remote path requires explicit approval: ${remotePath}`,
                { forceApproval },
            )
        }
        const { record: liveRecord } = this.commitTabTicket(ticket, params.paneIndex)
        const acquire = this.createSftpAcquirer(liveRecord.tabId, params.paneIndex)

        return this.withLoggedActivity(
            space.id,
            'sftp_read',
            this.t('bridge.actSftpRead', { path: remotePath }),
            {
                category: 'sftp',
                actionKind: 'sftp_file',
                tabId: liveRecord.tabId,
                tabLabel: liveRecord.label,
                paneIndex: params.paneIndex ?? 0,
                target: this.describeTabTarget(liveRecord.tabId, params.paneIndex),
                path: remotePath,
            },
            async () => {
                try {
                    const { merged, truncated } = await withSftpAutoRecovery(acquire, sftp => readBoundedSftpBytes(sftp, remotePath, maxBytes))
                    return {
                        path: remotePath,
                        encoding,
                        size: merged.length,
                        truncated,
                        content: merged.toString(encoding),
                    }
                } catch (err) {
                    throw wrapSftpError('sftp_read', remotePath, err)
                }
            },
            res => ({ bytes: res.size }),
        )
    }

    async sftpWrite (params: {
        spaceId: string
        tab: string
        path: string
        content: string
        encoding?: 'utf8' | 'base64'
        paneIndex?: number
    }): Promise<{ path: string, bytesWritten: number }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const remotePath = validateRemoteSftpPath(params.path, { allowRoot: false, allowCurrentDir: false, label: 'path' })
        const encoding = params.encoding ?? 'utf8'
        const payload = decodeSftpWritePayload(params.content, encoding)
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'sftp_write',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        const forceApproval = requiresMandatoryUserApproval({
            action: 'sftp_guardrail',
            sensitivePath: isSensitiveRemoteSftpPath(remotePath),
        })

        await this.ensureApproved(
            space,
            record.label,
            'sftp_write',
            `SFTP write ${remotePath} (${payload.length} bytes)`,
            `Target: ${remotePath}\nSize: ${payload.length} bytes (${encoding})${forceApproval ? '\nSensitive remote path requires explicit approval.' : ''}`,
            { forceApproval },
        )

        return this.referenceMonitor.withLocks([`sftp-mut:${ticket.expectedTabId}`], async () => {
            const { record: liveRecord } = this.commitTabTicket(ticket, params.paneIndex)
            const acquire = this.createSftpAcquirer(liveRecord.tabId, params.paneIndex)
            return this.withLoggedActivity(
                space.id,
                'sftp_write',
                this.t('bridge.actSftpWrite', { path: remotePath }),
                {
                    category: 'sftp',
                    actionKind: 'sftp_file',
                    tabId: liveRecord.tabId,
                    tabLabel: liveRecord.label,
                    paneIndex: params.paneIndex ?? 0,
                    target: this.describeTabTarget(liveRecord.tabId, params.paneIndex),
                    path: remotePath,
                    bytes: payload.length,
                },
                async () => {
                    try {
                        await withSftpAutoRecovery(acquire, sftp => writeSftpBytes(sftp, remotePath, payload))
                        return { path: remotePath, bytesWritten: payload.length }
                    } catch (err) {
                        throw wrapSftpError('sftp_write', remotePath, err)
                    }
                },
            )
        })
    }

    async sftpMkdir (params: {
        spaceId: string
        tab: string
        path: string
        recursive?: boolean
        paneIndex?: number
    }): Promise<{ path: string, created: string[] }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const remotePath = validateRemoteSftpPath(params.path, { allowRoot: false, allowCurrentDir: false, label: 'directory path' })
        const recursive = Boolean(params.recursive)
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'sftp_mkdir',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        const forceApproval = requiresMandatoryUserApproval({
            action: 'sftp_guardrail',
            sensitivePath: isSensitiveRemoteSftpPath(remotePath),
        })

        await this.ensureApproved(
            space,
            record.label,
            'sftp_mkdir',
            `SFTP mkdir ${remotePath}`,
            `Create remote directory: ${remotePath} (recursive=${recursive})${forceApproval ? '\nSensitive remote path requires explicit approval.' : ''}`,
            { forceApproval },
        )

        return this.referenceMonitor.withLocks([`sftp-mut:${ticket.expectedTabId}`], async () => {
            const { record: liveRecord } = this.commitTabTicket(ticket, params.paneIndex)
            const acquire = this.createSftpAcquirer(liveRecord.tabId, params.paneIndex)
            return this.withLoggedActivity(
                space.id,
                'sftp_mkdir',
                this.t('bridge.actSftpMkdir', { path: remotePath }),
                {
                    category: 'sftp',
                    actionKind: 'sftp_file',
                    tabId: liveRecord.tabId,
                    tabLabel: liveRecord.label,
                    paneIndex: params.paneIndex ?? 0,
                    target: this.describeTabTarget(liveRecord.tabId, params.paneIndex),
                    path: remotePath,
                },
                async () => {
                    try {
                        return await withSftpAutoRecovery(acquire, sftp => runSftpMkdir(sftp, remotePath, recursive))
                    } catch (err) {
                        throw wrapSftpError('sftp_mkdir', remotePath, err)
                    }
                },
            )
        })
    }

    async sftpDelete (params: {
        spaceId: string
        tab: string
        path: string
        recursive?: boolean
        paneIndex?: number
    }): Promise<{ path: string, deletedType: 'file' | 'directory', removedCount: number }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const remotePath = validateRemoteSftpPath(params.path, { allowRoot: false, allowCurrentDir: false, label: 'path' })
        const recursive = Boolean(params.recursive)
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'sftp_delete',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        const forceApproval = requiresMandatoryUserApproval({
            action: 'sftp_guardrail',
            sensitivePath: isSensitiveRemoteSftpPath(remotePath),
        })

        await this.ensureApproved(
            space,
            record.label,
            'sftp_delete',
            `SFTP delete ${remotePath}`,
            `Delete remote path: ${remotePath} (recursive=${recursive})${forceApproval ? '\nSensitive remote path requires explicit approval.' : ''}`,
            { forceApproval },
        )

        return this.referenceMonitor.withLocks([`sftp-mut:${ticket.expectedTabId}`], async () => {
            const { record: liveRecord } = this.commitTabTicket(ticket, params.paneIndex)
            const acquire = this.createSftpAcquirer(liveRecord.tabId, params.paneIndex)
            return this.withLoggedActivity(
                space.id,
                'sftp_delete',
                this.t('bridge.actSftpDelete', { path: remotePath }),
                {
                    category: 'sftp',
                    actionKind: 'sftp_file',
                    tabId: liveRecord.tabId,
                    tabLabel: liveRecord.label,
                    paneIndex: params.paneIndex ?? 0,
                    target: this.describeTabTarget(liveRecord.tabId, params.paneIndex),
                    path: remotePath,
                },
                async () => {
                    try {
                        return await withSftpAutoRecovery(acquire, sftp => runSftpDelete(sftp, remotePath, recursive))
                    } catch (err) {
                        throw wrapSftpError('sftp_delete', remotePath, err)
                    }
                },
            )
        })
    }

    async sftpRename (params: {
        spaceId: string
        tab: string
        sourcePath: string
        destPath: string
        paneIndex?: number
    }): Promise<{ sourcePath: string, destPath: string }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const sourcePath = validateRemoteSftpPath(params.sourcePath, { allowRoot: false, allowCurrentDir: false, label: 'sourcePath' })
        const destPath = validateRemoteSftpPath(params.destPath, { allowRoot: false, allowCurrentDir: false, label: 'destPath' })
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'sftp_rename',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        const forceApproval = requiresMandatoryUserApproval({
            action: 'sftp_guardrail',
            sensitivePath: isSensitiveRemoteSftpPath(sourcePath) || isSensitiveRemoteSftpPath(destPath),
        })

        await this.ensureApproved(
            space,
            record.label,
            'sftp_rename',
            `SFTP rename ${sourcePath}`,
            `Move ${sourcePath} -> ${destPath}${forceApproval ? '\nSensitive remote path requires explicit approval.' : ''}`,
            { forceApproval },
        )

        return this.referenceMonitor.withLocks([`sftp-mut:${ticket.expectedTabId}`], async () => {
            const { record: liveRecord } = this.commitTabTicket(ticket, params.paneIndex)
            const acquire = this.createSftpAcquirer(liveRecord.tabId, params.paneIndex)
            return this.withLoggedActivity(
                space.id,
                'sftp_rename',
                this.t('bridge.actSftpRename', { path: destPath }),
                {
                    category: 'sftp',
                    actionKind: 'sftp_file',
                    tabId: liveRecord.tabId,
                    tabLabel: liveRecord.label,
                    paneIndex: params.paneIndex ?? 0,
                    target: this.describeTabTarget(liveRecord.tabId, params.paneIndex),
                    path: `${sourcePath} → ${destPath}`,
                },
                async () => {
                    try {
                        await withSftpAutoRecovery(acquire, sftp => sftp.rename(sourcePath, destPath))
                        return { sourcePath, destPath }
                    } catch (err) {
                        throw wrapSftpError('sftp_rename', sourcePath, err)
                    }
                },
            )
        })
    }

    async sftpChmod (params: {
        spaceId: string
        tab: string
        path: string
        mode: string | number
        paneIndex?: number
    }): Promise<{ path: string, mode: string }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const remotePath = validateRemoteSftpPath(params.path, { allowRoot: false, allowCurrentDir: false, label: 'path' })
        const parsedMode = parseChmodMode(params.mode)
        const octalLabel = parsedMode.toString(8).padStart(4, '0')
        const dangerousChmod = isDangerousChmodMode(parsedMode)
        const sensitivePath = isSensitiveRemoteSftpPath(remotePath)
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'sftp_chmod',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        const forceApproval = requiresMandatoryUserApproval({
            action: 'sftp_guardrail',
            sensitivePath,
            dangerousChmod,
        })

        await this.ensureApproved(
            space,
            record.label,
            'sftp_chmod',
            `SFTP chmod ${octalLabel} ${remotePath}`,
            `Set permissions ${octalLabel} on ${remotePath}${forceApproval ? '\nSensitive path or dangerous mode (SUID/SGID/world-writable) requires explicit approval.' : ''}`,
            { forceApproval },
        )

        return this.referenceMonitor.withLocks([`sftp-mut:${ticket.expectedTabId}`], async () => {
            const { record: liveRecord } = this.commitTabTicket(ticket, params.paneIndex)
            const acquire = this.createSftpAcquirer(liveRecord.tabId, params.paneIndex)
            return this.withLoggedActivity(
                space.id,
                'sftp_chmod',
                this.t('bridge.actSftpChmod', { path: remotePath }),
                {
                    category: 'sftp',
                    actionKind: 'sftp_file',
                    tabId: liveRecord.tabId,
                    tabLabel: liveRecord.label,
                    paneIndex: params.paneIndex ?? 0,
                    target: this.describeTabTarget(liveRecord.tabId, params.paneIndex),
                    path: remotePath,
                },
                async () => {
                    try {
                        await withSftpAutoRecovery(acquire, sftp => sftp.chmod(remotePath, parsedMode))
                        return { path: remotePath, mode: octalLabel }
                    } catch (err) {
                        throw wrapSftpError('sftp_chmod', remotePath, err)
                    }
                },
                res => ({ outputPreview: `chmod ${res.mode}` }),
            )
        })
    }

    async sftpUpload (params: {
        spaceId: string
        tab: string
        localPath: string
        remotePath: string
        sync?: boolean
        maxBytes?: number
        paneIndex?: number
        signal?: AbortSignal
    }): Promise<{ transfer: SftpTransferRecord }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'sftp_upload',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        const localPath = await validateLocalSftpPath(params.localPath, 'upload')
        const remotePath = validateRemoteSftpPath(params.remotePath, { allowRoot: false, allowCurrentDir: false, label: 'remotePath' })
        const forceApproval = requiresMandatoryUserApproval({
            action: 'sftp_guardrail',
            sensitivePath: isSensitiveLocalSftpPath(localPath) || isSensitiveRemoteSftpPath(remotePath),
        })

        await this.ensureApproved(
            space,
            record.label,
            'sftp_upload',
            `SFTP upload ${remotePath}`,
            `Local: ${localPath}\nRemote: ${remotePath}${forceApproval ? '\nSensitive local or remote path requires explicit approval.' : ''}`,
            { forceApproval, signal: params.signal },
        )

        const canonicalLocalKey = await resolveCanonicalLocalSftpLockKey(localPath)
        const releaseLocks = await this.referenceMonitor.acquireLocks([
            `sftp-mut:${ticket.expectedTabId}`,
            `sftp-local:${canonicalLocalKey}`,
        ])
        let handedOff = false
        try {
            const { record: liveRecord } = this.commitTabTicket(ticket, params.paneIndex)
            const acquireSftp = this.createSftpAcquirer(liveRecord.tabId, params.paneIndex)
            return await this.withLoggedActivity(
                space.id,
                'sftp_upload',
                this.t('bridge.actSftpUpload', { path: remotePath }),
                {
                    category: 'sftp',
                    actionKind: 'sftp_transfer',
                    tabId: liveRecord.tabId,
                    tabLabel: liveRecord.label,
                    paneIndex: params.paneIndex ?? 0,
                    target: this.describeTabTarget(liveRecord.tabId, params.paneIndex),
                    path: `${localPath} → ${remotePath}`,
                },
                async () => {
                    try {
                        handedOff = true
                        const transfer = await this.sftpTransfers.startUpload({
                            spaceId: space.id,
                            tabId: liveRecord.tabId,
                            label: liveRecord.label,
                            localPath,
                            remotePath,
                            sync: params.sync ?? true,
                            maxBytes: params.maxBytes,
                            signal: params.signal,
                            onSettled: releaseLocks,
                            acquireSftp,
                        })
                        return { transfer }
                    } catch (err) {
                        throw wrapSftpError('sftp_upload', remotePath, err)
                    }
                },
                res => ({
                    bytes: res.transfer.bytesTransferred,
                    status: res.transfer.state === 'failed' ? 'error' : (res.transfer.state === 'cancelled' ? 'cancelled' : 'ok'),
                }),
            )
        } finally {
            if (!handedOff) {
                releaseLocks()
            }
        }
    }

    async sftpDownload (params: {
        spaceId: string
        tab: string
        remotePath: string
        localPath: string
        sync?: boolean
        maxBytes?: number
        paneIndex?: number
        signal?: AbortSignal
    }): Promise<{ transfer: SftpTransferRecord }> {
        const space = this.spaceManager.assertAgentControl(params.spaceId)
        const record = this.spaceManager.resolveTabInSpace(space.id, params.tab)
        const ticket = this.referenceMonitor.issueTabTicket(this.spaceManager, {
            action: 'sftp_download',
            spaceId: space.id,
            requestedTabRef: params.tab,
            resolveTarget: id => this.inspectTabTargetState(id, params.paneIndex),
        })
        const remotePath = validateRemoteSftpPath(params.remotePath, { allowRoot: false, allowCurrentDir: false, label: 'remotePath' })
        const localPath = await validateLocalSftpPath(params.localPath, 'download')
        const forceApproval = requiresMandatoryUserApproval({
            action: 'sftp_guardrail',
            sensitivePath: isSensitiveLocalSftpPath(localPath) || isSensitiveRemoteSftpPath(remotePath),
        })

        await this.ensureApproved(
            space,
            record.label,
            'sftp_download',
            `SFTP download ${remotePath}`,
            `Remote: ${remotePath}\nLocal: ${localPath}${forceApproval ? '\nSensitive local or remote path requires explicit approval.' : ''}`,
            { forceApproval, signal: params.signal },
        )

        const canonicalLocalKey = await resolveCanonicalLocalSftpLockKey(localPath)
        const releaseLocks = await this.referenceMonitor.acquireLocks([
            `sftp-mut:${ticket.expectedTabId}`,
            `sftp-local:${canonicalLocalKey}`,
        ])
        let handedOff = false
        try {
            const { record: liveRecord } = this.commitTabTicket(ticket, params.paneIndex)
            const acquireSftp = this.createSftpAcquirer(liveRecord.tabId, params.paneIndex)
            return await this.withLoggedActivity(
                space.id,
                'sftp_download',
                this.t('bridge.actSftpDownload', { path: remotePath }),
                {
                    category: 'sftp',
                    actionKind: 'sftp_transfer',
                    tabId: liveRecord.tabId,
                    tabLabel: liveRecord.label,
                    paneIndex: params.paneIndex ?? 0,
                    target: this.describeTabTarget(liveRecord.tabId, params.paneIndex),
                    path: `${remotePath} → ${localPath}`,
                },
                async () => {
                    try {
                        handedOff = true
                        const transfer = await this.sftpTransfers.startDownload({
                            spaceId: space.id,
                            tabId: liveRecord.tabId,
                            label: liveRecord.label,
                            remotePath,
                            localPath,
                            sync: params.sync ?? true,
                            maxBytes: params.maxBytes,
                            signal: params.signal,
                            onSettled: releaseLocks,
                            acquireSftp,
                        })
                        return { transfer }
                    } catch (err) {
                        throw wrapSftpError('sftp_download', remotePath, err)
                    }
                },
                res => ({
                    bytes: res.transfer.bytesTransferred,
                    status: res.transfer.state === 'failed' ? 'error' : (res.transfer.state === 'cancelled' ? 'cancelled' : 'ok'),
                }),
            )
        } finally {
            if (!handedOff) {
                releaseLocks()
            }
        }
    }

    async sftpTransferStatus (params: { transferId: string }): Promise<{ transfer: SftpTransferRecord }> {
        const transfer = this.sftpTransfers.getTransfer(params.transferId)
        if (!transfer) {
            throw new SpaceError('TRANSFER_NOT_FOUND', `Transfer '${params.transferId}' not found`, { transferId: params.transferId })
        }
        return { transfer }
    }

    async sftpTransferList (params?: { spaceId?: string, status?: SftpTransferState }): Promise<{ transfers: SftpTransferRecord[] }> {
        return { transfers: this.sftpTransfers.listTransfers(params) }
    }

    async sftpTransferCancel (params: { transferId: string }): Promise<{ transfer: SftpTransferRecord }> {
        const existing = this.sftpTransfers.getTransfer(params.transferId)
        if (!existing) {
            throw new SpaceError('TRANSFER_NOT_FOUND', `Transfer '${params.transferId}' not found`, { transferId: params.transferId })
        }
        const space = this.spaceManager.assertAgentControl(existing.spaceId)
        const transfer = this.sftpTransfers.cancelTransfer(params.transferId)
        this.recordSpaceEvent(space, 'sftp_transfer_cancel', transfer.remotePath, {
            category: 'sftp',
            actionKind: 'sftp_transfer',
            tabId: transfer.tabId,
            tabLabel: transfer.label,
            path: transfer.remotePath,
            status: 'cancelled',
        })
        return { transfer }
    }

    // ── Internal Helpers ─────────────────────────────────────────────────────

    private syncFromConfig (): void {
        const cfg = this.getConfig()
        this.mcpProtocol.setToolMode(cfg.mcpToolMode)
        this.activityLog.setPolicy({
            enabled: cfg.activityLogEnabled,
            retentionDays: cfg.activityRetentionDays,
        })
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
            this.attachSessionObserver(tabId, top)
            this.attachUserInputGuard(tabId, top)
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
            this.attachSessionObserver(tabId, top)
            this.attachUserInputGuard(tabId, top)
            if (pending.prevSpaceId !== pending.spaceId) {
                queueMicrotask(() => {
                    this.reconcileActiveSpaceTab(undefined, false)
                })
            }
            return
        }

        if (!this.spaceManager.getTab(tabId)) {
            this.spaceManager.registerTab(tabId, { origin: 'user' })
        }
        this.attachSessionObserver(tabId, top)
        this.attachUserInputGuard(tabId, top)
        this.reconcileActiveSpaceTab(undefined, false)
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
        this.reconcileActiveSpaceTab(undefined, false)
    }

    private cleanupTab (tabId: string): void {
        this.commandRunner.cancelTab(tabId, 'Tab closed')
        this.sftpTransfers.cancelForTab(tabId)
        const sub = this.inputSubsByTabId.get(tabId)
        if (sub) {
            sub.unsubscribe()
            this.inputSubsByTabId.delete(tabId)
        }
        for (const [spaceId, observedTabId] of this.lastObservedTabBySpace.entries()) {
            if (observedTabId === tabId) {
                this.lastObservedTabBySpace.delete(spaceId)
            }
        }
        this.tabsById.delete(tabId)
    }

    private collectOrderedSpaceTabs (): OrderedSpaceTabEntry[] {
        const ordered: OrderedSpaceTabEntry[] = []
        for (const rawTab of this.app.tabs) {
            const top = this.resolveTopTab(rawTab)
            const tabId = this.tabIds.get(top)
            if (!tabId) {
                continue
            }
            const meta = this.spaceManager.getTab(tabId)
            if (meta) {
                ordered.push({ tabId, spaceId: meta.spaceId })
            }
        }
        return ordered
    }

    private reconcileActiveSpaceTab (candidateTabId?: string | null, allowCycle = false): void {
        if (this.redirectingActiveTab) {
            return
        }
        const activeSpaceId = this.spaceManager.getActiveSpaceId()
        const activeSpace = this.spaceManager.getSpace(activeSpaceId)
        if (!activeSpace) {
            return
        }
        const currentTop = this.app.activeTab ? this.resolveTopTab(this.app.activeTab) : null
        const currentTabId = candidateTabId !== undefined
            ? candidateTabId
            : (currentTop ? (this.tabIds.get(currentTop) ?? null) : null)

        if (currentTabId && !this.spaceManager.getTab(currentTabId)) {
            return
        }

        const decision = resolveSpaceBoundTabSelection({
            activeSpaceId,
            activeSpaceLastTabId: activeSpace.lastActiveTabId,
            previousTabIdInActiveSpace: this.lastObservedTabBySpace.get(activeSpaceId) ?? null,
            candidateTabId: currentTabId,
            orderedTabs: this.collectOrderedSpaceTabs(),
            allowCycle,
        })

        if (decision.redirectToTabId) {
            const targetTop = this.tabsById.get(decision.redirectToTabId)
            if (targetTop && this.app.tabs.includes(targetTop)) {
                if (this.app.activeTab !== targetTop) {
                    this.redirectingActiveTab = true
                    try {
                        this.runInZone(() => this.app.selectTab(targetTop))
                    } finally {
                        this.redirectingActiveTab = false
                    }
                }
                this.lastObservedTabBySpace.set(activeSpaceId, decision.redirectToTabId)
                this.spaceManager.setLastActiveTab(activeSpaceId, decision.redirectToTabId)
            }
            return
        }

        if (currentTabId) {
            const meta = this.spaceManager.getTab(currentTabId)
            if (meta && meta.spaceId === activeSpaceId) {
                this.lastObservedTabBySpace.set(activeSpaceId, currentTabId)
                this.spaceManager.setLastActiveTab(activeSpaceId, currentTabId)
            }
        }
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

    private getPaneTabs (topTab: BaseTabComponent): BaseTabComponent[] {
        if (topTab instanceof SplitTabComponent) {
            return topTab.getAllTabs()
        }
        return [topTab]
    }

    private resolveFocusedPaneIndex (topTab: BaseTabComponent, panes: BaseTabComponent[]): number {
        if (topTab instanceof SplitTabComponent) {
            const focused = topTab.getFocusedTab()
            const idx = focused ? panes.indexOf(focused) : -1
            return idx >= 0 ? idx : 0
        }
        return 0
    }

    private unwrapTerminalTab (topTab: BaseTabComponent): BaseTerminalTabComponent<any> | null {
        const panes = this.getPaneTabs(topTab)
        const focusedIdx = this.resolveFocusedPaneIndex(topTab, panes)
        const ordered = panes[focusedIdx] ? [panes[focusedIdx], ...panes.filter((_, i) => i !== focusedIdx)] : panes
        for (const candidate of ordered) {
            if (isTerminalTab(candidate)) {
                return candidate
            }
        }
        return null
    }

    private resolvePaneTerminal (tabId: string, paneIndex?: number): {
        top: BaseTabComponent
        term: BaseTerminalTabComponent<any>
        paneIndex: number
    } {
        const top = this.tabsById.get(tabId)
        if (!top) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${tabId}' is no longer open`, { tabId })
        }
        const panes = this.getPaneTabs(top)
        if (paneIndex !== undefined) {
            if (paneIndex < 0 || paneIndex >= panes.length) {
                throw new SpaceError('PANE_NOT_FOUND', `Pane index ${paneIndex} out of range (0..${Math.max(0, panes.length - 1)})`, {
                    tabId,
                    paneIndex,
                    paneCount: panes.length,
                })
            }
            const target = panes[paneIndex]
            if (!isTerminalTab(target)) {
                throw new SpaceError('TAB_NOT_TERMINAL', `Pane ${paneIndex} of tab '${tabId}' is not a terminal`, { tabId, paneIndex })
            }
            return { top, term: target, paneIndex }
        }
        const focusedIdx = this.resolveFocusedPaneIndex(top, panes)
        const focusedPane = panes[focusedIdx]
        if (focusedPane && isTerminalTab(focusedPane)) {
            return { top, term: focusedPane, paneIndex: focusedIdx }
        }
        for (let i = 0; i < panes.length; i++) {
            const candidate = panes[i]
            if (isTerminalTab(candidate)) {
                return { top, term: candidate, paneIndex: i }
            }
        }
        throw new SpaceError('TAB_NOT_TERMINAL', `Tab '${tabId}' is not a terminal tab`, { tabId })
    }

    private isSshTerminal (term: BaseTerminalTabComponent<any>): term is SshTabLike {
        const maybe = term as unknown as Partial<SshTabLike>
        return 'sshSession' in maybe && typeof maybe.openSFTP === 'function'
    }

    private isTerminalSessionClosed (term: BaseTerminalTabComponent<any>): boolean {
        return checkTerminalSessionClosed(term as unknown as TerminalSessionSnapshotLike, this.closedTerminals.has(term))
    }

    private assertTerminalSessionOpen (term: BaseTerminalTabComponent<any>, tabId: string, label: string): void {
        if (term.session?.open) {
            return
        }
        if (this.isTerminalSessionClosed(term)) {
            const connectable = term as ConnectableTabLike
            throw new SpaceError(
                'SESSION_CLOSED',
                `Terminal session on tab '${label}' is closed. Call session_reconnect first.`,
                { tabId, label, canReconnect: canTabReconnect(connectable) },
            )
        }
        throw new SpaceError(
            'TAB_NOT_READY',
            `Terminal session on tab '${label}' is still initializing. Wait briefly and retry.`,
            { tabId, label },
        )
    }

    private invalidateSftpSession (sshSession: SshSessionLike): void {
        this.sftpCache.delete(sshSession)
        // Clear tabby-ssh's cached russh.SFTP instance so openSFTP() opens a fresh channel.
        if ('sftp' in sshSession) {
            sshSession.sftp = undefined
        }
    }

    private createSftpAcquirer (tabId: string, paneIndex?: number): (forceFresh: boolean) => Promise<SftpClientLike> {
        return async (forceFresh: boolean): Promise<SftpClientLike> => {
            const { term } = this.resolvePaneTerminal(tabId, paneIndex)
            if (!this.isSshTerminal(term)) {
                throw new SpaceError('TAB_NOT_SSH', `Tab '${tabId}' is not an SSH tab`, { tabId })
            }
            const sshSession = term.sshSession
            if (!sshSession || !sshSession.open) {
                throw new SpaceError('SFTP_UNAVAILABLE', `SSH session on tab '${tabId}' is not connected`, { tabId })
            }
            if (forceFresh) {
                this.invalidateSftpSession(sshSession)
            }
            let cached = this.sftpCache.get(sshSession)
            if (!cached) {
                cached = sshSession.openSFTP().then((sftp: SFTPSession) => {
                    sftp.closed$.subscribe(() => {
                        this.invalidateSftpSession(sshSession)
                    })
                    return sftp
                }).catch((err: unknown) => {
                    this.invalidateSftpSession(sshSession)
                    throw new SpaceError('SFTP_UNAVAILABLE', `Failed to open SFTP subsystem: ${(err as Error).message}`)
                })
                this.sftpCache.set(sshSession, cached)
            }
            return (await cached) as unknown as SftpClientLike
        }
    }

    private createTerminalChannel (tabId: string, term: BaseTerminalTabComponent<any>, paneIndex = 0): TerminalIoChannel {
        return {
            tabId,
            paneIndex,
            sendInput: (data: string) => this.sendAgentTerminalInput(term, data),
            subscribeOutput: (onData: (chunk: string) => void, onComplete?: () => void) => {
                const sub = term.output$.subscribe({
                    next: chunk => onData(chunk),
                    complete: () => onComplete?.(),
                })
                return () => sub.unsubscribe()
            },
        }
    }

    private getTabSubscriptionGroup (tabId: string): Subscription {
        let groupSub = this.inputSubsByTabId.get(tabId)
        if (!groupSub) {
            groupSub = new Subscription()
            this.inputSubsByTabId.set(tabId, groupSub)
        }
        return groupSub
    }

    private attachSessionObserver (tabId: string, topTab: BaseTabComponent): void {
        const groupSub = this.getTabSubscriptionGroup(tabId)
        const trackPane = (candidate: BaseTabComponent): void => {
            if (!isTerminalTab(candidate)) {
                return
            }
            const dispose = bindPaneOwnership(
                this.sessionPaneOwners,
                topTab,
                candidate,
                pane => trackTerminalSessionClose(pane as unknown as TrackableTerminalLike, this.closedTerminals),
            )
            if (dispose) {
                groupSub.add(dispose)
            }
        }
        const detachPane = (candidate: BaseTabComponent): void => {
            const entry = this.sessionPaneOwners.get(candidate)
            if (entry && entry.owner === topTab) {
                entry.dispose()
            }
        }

        if (topTab instanceof SplitTabComponent) {
            if (!this.trackedSessionSplits.has(topTab)) {
                this.trackedSessionSplits.add(topTab)
                const stopObserving = observeSplitTabPanes(
                    topTab as unknown as SplitTabObservableLike<BaseTabComponent>,
                    trackPane,
                    detachPane,
                )
                groupSub.add(() => {
                    this.trackedSessionSplits.delete(topTab)
                    stopObserving()
                })
            } else {
                for (const child of topTab.getAllTabs()) {
                    trackPane(child)
                }
            }
        } else {
            trackPane(topTab)
        }
    }

    private sendAgentTerminalInput (term: BaseTerminalTabComponent<any>, data: string): void {
        this.agentInputDepth++
        try {
            term.sendInput(data)
        } finally {
            this.agentInputDepth = Math.max(0, this.agentInputDepth - 1)
        }
    }

    private isTabAiLocked (tabId: string | undefined): boolean {
        if (!tabId) {
            return false
        }
        const tabRecord = this.spaceManager.getTab(tabId)
        if (!tabRecord) {
            return false
        }
        return isSpaceAiControlled(this.spaceManager.getSpace(tabRecord.spaceId))
    }

    private isTerminalAiLocked (term: BaseTerminalTabComponent<any>, fallbackTabId: string): boolean {
        const liveTop = this.resolveTopTab(term)
        const liveTabId = this.tabIds.get(liveTop) ?? fallbackTabId
        return this.isTabAiLocked(liveTabId)
    }

    private syncAllTerminalLocks (): void {
        for (const [tabId, topTab] of this.tabsById.entries()) {
            const locked = this.isTabAiLocked(tabId)
            if (topTab instanceof SplitTabComponent) {
                for (const child of topTab.getAllTabs()) {
                    if (isTerminalTab(child)) {
                        syncTerminalReadOnlyLock(child as unknown as GuardableTerminalLike, locked)
                    }
                }
            } else if (isTerminalTab(topTab)) {
                syncTerminalReadOnlyLock(topTab as unknown as GuardableTerminalLike, locked)
            }
        }
    }

    private focusActiveSpaceTerminal (spaceId: string): void {
        if (this.spaceManager.getActiveSpaceId() !== spaceId) {
            return
        }
        const active = this.app.activeTab
        if (!active) {
            return
        }
        const term = this.unwrapTerminalTab(active)
        term?.frontend?.focus?.()
    }

    private bindSingleTerminalInputGuard (term: BaseTerminalTabComponent<any>, fallbackTabId: string): () => void {
        const paneSub = new Subscription()
        const isLocked = (): boolean => this.isTerminalAiLocked(term, fallbackTabId)
        const disposeGuard = guardTerminalUserControl(
            term as unknown as GuardableTerminalLike,
            isLocked,
            () => this.agentInputDepth > 0,
        )
        paneSub.add(disposeGuard)

        const syncLock = (): void => {
            if (!paneSub.closed) {
                syncTerminalReadOnlyLock(term as unknown as GuardableTerminalLike, isLocked())
            }
        }
        if (term.frontendIsReady && term.frontend) {
            syncLock()
        } else {
            const readySub = term.frontendReady$.subscribe(() => {
                readySub.unsubscribe()
                syncLock()
            })
            paneSub.add(readySub)
        }
        return () => paneSub.unsubscribe()
    }

    private attachUserInputGuard (tabId: string, topTab: BaseTabComponent): void {
        const groupSub = this.getTabSubscriptionGroup(tabId)
        if (!this.closeGuardByTopTab.has(topTab)) {
            const disposeClose = guardTopTabUserClose(
                topTab as unknown as ClosableTabLike,
                () => this.isTabAiLocked(this.tabIds.get(topTab) ?? tabId),
            )
            this.closeGuardByTopTab.set(topTab, disposeClose)
            groupSub.add(() => {
                if (this.closeGuardByTopTab.get(topTab) === disposeClose) {
                    this.closeGuardByTopTab.delete(topTab)
                }
                disposeClose()
            })
        }
        const attachTerminal = (candidate: BaseTabComponent): void => {
            if (!isTerminalTab(candidate)) {
                return
            }
            const dispose = bindPaneOwnership(
                this.inputPaneOwners,
                topTab,
                candidate,
                term => this.bindSingleTerminalInputGuard(term, tabId),
            )
            if (dispose) {
                groupSub.add(dispose)
            }
        }
        const detachTerminal = (candidate: BaseTabComponent): void => {
            const entry = this.inputPaneOwners.get(candidate)
            if (entry && entry.owner === topTab) {
                entry.dispose()
            }
        }

        if (topTab instanceof SplitTabComponent) {
            if (!this.boundInputSplits.has(topTab)) {
                this.boundInputSplits.add(topTab)
                const stopObserving = observeSplitTabPanes(
                    topTab as unknown as SplitTabObservableLike<BaseTabComponent>,
                    attachTerminal,
                    detachTerminal,
                )
                groupSub.add(() => {
                    this.boundInputSplits.delete(topTab)
                    stopObserving()
                })
            } else {
                for (const child of topTab.getAllTabs()) {
                    attachTerminal(child)
                }
            }
        } else {
            attachTerminal(topTab)
        }
    }

    private async waitForTerminalReady (topTab: BaseTabComponent, waitMs: number): Promise<void> {
        await this.withBgBootstrap(async () => {
            const deadline = Date.now() + waitMs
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
        })
    }

    private async waitForSpecificTerminalReady (term: BaseTerminalTabComponent<any>, waitMs: number): Promise<void> {
        await this.withBgBootstrap(async () => {
            const deadline = Date.now() + waitMs
            while (Date.now() < deadline) {
                if (term.session?.open && term.frontendIsReady) {
                    await delay(250)
                    return
                }
                this.tickUi()
                await delay(100)
            }
        })
    }

    private async withBgBootstrap (fn: () => Promise<void>): Promise<void> {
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
            await fn()
        } finally {
            this.bgBootstrapCount = Math.max(0, this.bgBootstrapCount - 1)
            if (this.bgBootstrapCount === 0) {
                setBgBootstrap(false)
            }
        }
    }

    private async resolveQuickConnectProfile (query: string): Promise<PartialProfile<Profile> | null> {
        const providers = (this.profiles.getProviders?.() ?? []) as unknown as Array<{
            id?: string
            quickConnect?: (q: string) => PartialProfile<Profile> | null
        }>
        const fallback = typeof this.profiles.quickConnect === 'function'
            ? (q: string) => this.profiles.quickConnect(q)
            : null
        return resolveQuickConnectFromProviders(query, providers, fallback)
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

    private buildPaneSnapshots (tabId: string, topTab: BaseTabComponent): PaneSnapshot[] {
        const panes = this.getPaneTabs(topTab)
        const focusedIdx = this.resolveFocusedPaneIndex(topTab, panes)
        return panes.map((pane, idx) => {
            const term = isTerminalTab(pane) ? pane : null
            const ssh = term && this.isSshTerminal(term) ? term : null
            const connectable = term as ConnectableTabLike | null
            return {
                paneIndex: idx,
                title: pane.customTitle || pane.title || `pane-${idx}`,
                kind: term ? classifyTerminalKind(term, Boolean(ssh)) : 'other',
                isFocused: idx === focusedIdx,
                terminalReady: Boolean(term?.session?.open && term.frontendIsReady),
                isSessionClosed: Boolean(term && this.isTerminalSessionClosed(term)),
                canReconnect: Boolean(connectable && canTabReconnect(connectable)),
                hasSshSession: Boolean(ssh?.sshSession?.open),
                commandRunning: this.commandRunner.isRunning(tabId, idx),
            }
        })
    }

    private buildSingleTabSnapshot (record: ReturnType<SpaceManager['getTabsInSpace']>[number]): TabSnapshot {
        const top = this.tabsById.get(record.tabId)
        const panes = top ? this.getPaneTabs(top) : []
        const focusedPaneIndex = top ? this.resolveFocusedPaneIndex(top, panes) : 0
        const term = top ? this.unwrapTerminalTab(top) : null
        const ssh = term && this.isSshTerminal(term) ? term : null
        const connectable = term as ConnectableTabLike | null
        const profile = term?.profile as PartialProfile<Profile> | undefined
        const opts = (profile?.options ?? {}) as Record<string, unknown>
        const kiInfo = extractKiPromptInfo(ssh)

        const snapshot: TabSnapshot = {
            tabId: record.tabId,
            label: record.label,
            spaceId: record.spaceId,
            origin: record.origin,
            adopted: Boolean(record.adoptedFromSpaceId),
            title: top?.customTitle || top?.title || record.label,
            kind: term ? classifyTerminalKind(term, Boolean(ssh)) : 'other',
            isActive: Boolean(top && this.app.activeTab === top),
            profileId: profile?.id ?? null,
            profileName: profile?.name ?? null,
            hasSshSession: Boolean(ssh?.sshSession?.open),
            paneCount: panes.length,
            focusedPaneIndex,
            terminalReady: Boolean(term?.session?.open && term.frontendIsReady),
            isSessionClosed: Boolean(term && this.isTerminalSessionClosed(term)),
            canReconnect: Boolean(connectable && canTabReconnect(connectable)),
            reconnectOffered: Boolean(connectable?.reconnectOffered),
            keyboardInteractivePending: Boolean(kiInfo),
            keyboardInteractivePrompts: kiInfo,
            commandRunning: this.commandRunner.isRunning(record.tabId),
        }
        if (typeof opts.host === 'string' && opts.host) {
            snapshot.sshHost = opts.host
        }
        if (typeof opts.user === 'string' && opts.user) {
            snapshot.sshUser = opts.user
        }
        return snapshot
    }

    private ensurePaneId (pane: object): string {
        let id = this.paneIds.get(pane)
        if (!id) {
            id = `pane-${++this.paneSeq}`
            this.paneIds.set(pane, id)
        }
        return id
    }

    private computeAdoptTabFingerprint (tabId: string): string {
        const top = this.tabsById.get(tabId)
        if (!top) {
            return buildMultiPaneFingerprint([])
        }
        const panes = this.getPaneTabs(top).map(pane => {
            const term = isTerminalTab(pane) ? pane : null
            const profile = term?.profile as PartialProfile<Profile> | undefined
            const opts = (profile?.options ?? {}) as Record<string, unknown>
            return {
                paneRef: this.ensurePaneId(term ?? pane),
                profileId: profile?.id ?? null,
                sshHost: typeof opts.host === 'string' ? opts.host : null,
                sshUser: typeof opts.user === 'string' ? opts.user : null,
                sshPort: typeof opts.port === 'number' ? opts.port : null,
            }
        })
        return buildMultiPaneFingerprint(panes)
    }

    private inspectAdoptTabState (tabId: string): TabTargetState {
        const top = this.tabsById.get(tabId)
        if (!top || !this.app.tabs.includes(top)) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${tabId}' is no longer open`, { tabId })
        }
        return {
            tabId,
            paneRef: null,
            fingerprint: this.computeAdoptTabFingerprint(tabId),
        }
    }

    private computeTabTargetFingerprint (tabId: string, paneIndex?: number): string {
        const top = this.tabsById.get(tabId)
        if (!top) {
            return buildTargetFingerprint({})
        }
        const panes = this.getPaneTabs(top)
        const pane = paneIndex !== undefined && panes[paneIndex] ? panes[paneIndex] : this.unwrapTerminalTab(top)
        const term = pane && isTerminalTab(pane) ? pane : null
        const profile = term?.profile as PartialProfile<Profile> | undefined
        const opts = (profile?.options ?? {}) as Record<string, unknown>
        return buildTargetFingerprint({
            profileId: profile?.id ?? null,
            sshHost: typeof opts.host === 'string' ? opts.host : null,
            sshUser: typeof opts.user === 'string' ? opts.user : null,
            sshPort: typeof opts.port === 'number' ? opts.port : null,
        })
    }

    private inspectTabTargetState (tabId: string, paneIndex?: number, allowNonTerminal = false): TabTargetState {
        const top = this.tabsById.get(tabId)
        if (!top || !this.app.tabs.includes(top)) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${tabId}' is no longer open`, { tabId })
        }
        if (allowNonTerminal) {
            const term = this.unwrapTerminalTab(top)
            return {
                tabId,
                paneRef: term ? this.ensurePaneId(term) : this.ensurePaneId(top),
                fingerprint: this.computeTabTargetFingerprint(tabId, paneIndex),
            }
        }
        const resolved = this.resolvePaneTerminal(tabId, paneIndex)
        const profile = resolved.term.profile as PartialProfile<Profile> | undefined
        const opts = (profile?.options ?? {}) as Record<string, unknown>
        return {
            tabId,
            paneRef: this.ensurePaneId(resolved.term),
            fingerprint: buildTargetFingerprint({
                profileId: profile?.id ?? null,
                sshHost: typeof opts.host === 'string' ? opts.host : null,
                sshUser: typeof opts.user === 'string' ? opts.user : null,
                sshPort: typeof opts.port === 'number' ? opts.port : null,
            }),
        }
    }

    private commitTabTicket (ticket: ReferenceMonitorTicket, paneIndex?: number): {
        record: SpaceTabRecord
        top: BaseTabComponent
        term: BaseTerminalTabComponent<any>
        paneIndex: number
    } {
        this.referenceMonitor.verifyCommit(
            this.spaceManager,
            ticket,
            id => this.inspectTabTargetState(id, paneIndex),
        )
        const record = this.spaceManager.getTab(ticket.expectedTabId!)
        if (!record) {
            throw new SpaceError('TAB_NOT_FOUND', `Tab '${ticket.expectedTabId}' is no longer open`, { tabId: ticket.expectedTabId })
        }
        const resolved = this.resolvePaneTerminal(record.tabId, paneIndex)
        return { record, ...resolved }
    }

    private async ensureApproved (
        space: SpaceRecord,
        tabLabel: string | null,
        tool: string,
        summary: string,
        detail: string,
        options?: { forceApproval?: boolean, signal?: AbortSignal },
    ): Promise<void> {
        const effectiveMode: ApprovalMode = options?.forceApproval
            ? 'approve'
            : this.getEffectiveApprovalMode(space)
        if (effectiveMode === 'auto') {
            return
        }
        let decision: ApprovalDecision
        try {
            decision = await this.approvalManager.requestApproval({
                effectiveMode,
                timeoutSec: Math.min(50, this.getConfig().approvalTimeoutSec),
                spaceId: space.id,
                spaceName: space.name,
                tabLabel,
                tool,
                summary,
                detail,
                mandatory: Boolean(options?.forceApproval),
                signal: options?.signal,
            })
        } catch (err) {
            const errCode = err instanceof SpaceError ? err.code : 'INTERNAL_ERROR'
            this.recordSpaceEvent(space, tool, summary, {
                category: 'approval',
                actionKind: 'approval',
                tabLabel,
                status: errCode === 'APPROVAL_TIMEOUT' ? 'timeout' : 'denied',
                errorCode: errCode,
                outputPreview: sanitizeActivityPreview(detail, 400),
            })
            throw err
        }
        if (decision === 'allow_space' && !options?.forceApproval && space.kind === 'agent') {
            this.spaceManager.setSpaceApprovalOverride(space.id, 'auto', this.getConfig().approvalMode)
        }
    }

    private describeTabTarget (tabId: string, paneIndex?: number): string | null {
        const top = this.tabsById.get(tabId)
        if (!top) {
            return null
        }
        const panes = this.getPaneTabs(top)
        const pane = paneIndex !== undefined && panes[paneIndex] ? panes[paneIndex] : this.unwrapTerminalTab(top)
        const term = pane && isTerminalTab(pane) ? pane : null
        const profile = term?.profile as PartialProfile<Profile> | undefined
        const opts = (profile?.options ?? {}) as Record<string, unknown>
        if (typeof opts.host === 'string' && opts.host) {
            const userPrefix = typeof opts.user === 'string' && opts.user ? `${opts.user}@` : ''
            const portSuffix = typeof opts.port === 'number' && opts.port !== 22 ? `:${opts.port}` : ''
            return `${userPrefix}${opts.host}${portSuffix}`
        }
        return profile?.name || top.customTitle || top.title || null
    }

    private recordSpaceEvent (
        space: SpaceRecord,
        tool: string,
        summary: string,
        extra?: {
            category?: ActivityCategory
            actionKind?: ActivityActionKind
            tabId?: string | null
            tabLabel?: string | null
            paneIndex?: number | null
            target?: string | null
            inputKeycaps?: string[] | null
            path?: string | null
            bytes?: number | null
            lineRange?: string | null
            outputPreview?: string | null
            status?: 'ok' | 'error' | 'timeout' | 'denied' | 'cancelled'
            errorCode?: string | null
        },
    ): void {
        this.activityLog.recordInstant({
            spaceId: space.id,
            spaceName: space.name,
            spaceColor: space.color,
            category: extra?.category ?? 'space',
            actionKind: extra?.actionKind ?? 'space',
            tool,
            summary,
            tabId: extra?.tabId ?? null,
            tabLabel: extra?.tabLabel ?? null,
            paneIndex: extra?.paneIndex ?? null,
            target: extra?.target ?? null,
            inputKeycaps: extra?.inputKeycaps ?? null,
            path: extra?.path ?? null,
            bytes: extra?.bytes ?? null,
            lineRange: extra?.lineRange ?? null,
            outputPreview: extra?.outputPreview ?? null,
            status: extra?.status ?? 'ok',
            errorCode: extra?.errorCode ?? null,
        })
    }

    private async withLoggedActivity<T> (
        spaceId: string,
        tool: string,
        summary: string,
        meta: {
            category: ActivityCategory
            actionKind: ActivityActionKind
            tabId?: string | null
            tabLabel?: string | null
            paneIndex?: number | null
            target?: string | null
            command?: string | null
            inputKeycaps?: string[] | null
            path?: string | null
            bytes?: number | null
            pattern?: string | null
            redacted?: boolean
            outputPreview?: string | null
        },
        fn: () => Promise<T>,
        onResult?: (res: T) => {
            summary?: string
            bytes?: number | null
            exitCode?: number | null
            lineRange?: string | null
            matched?: boolean | null
            outputPreview?: string | null
            status?: 'ok' | 'error' | 'timeout' | 'cancelled'
            errorCode?: string | null
        },
    ): Promise<T> {
        const space = this.spaceManager.getSpace(spaceId)
        const logId = this.activityLog.begin({
            spaceId,
            spaceName: space?.name ?? spaceId,
            spaceColor: space?.color ?? '#38bdf8',
            tool,
            summary,
            category: meta.category,
            actionKind: meta.actionKind,
            tabId: meta.tabId ?? null,
            tabLabel: meta.tabLabel ?? null,
            paneIndex: meta.paneIndex ?? null,
            target: meta.target ?? null,
            command: meta.command ?? null,
            inputKeycaps: meta.inputKeycaps ?? null,
            path: meta.path ?? null,
            bytes: meta.bytes ?? null,
            pattern: meta.pattern ?? null,
            redacted: meta.redacted,
        })
        try {
            const result = await this.activityCoordinator.run(spaceId, tool, summary, fn)
            const patch = onResult?.(result)
            this.activityLog.complete(logId, {
                summary: patch?.summary,
                bytes: patch?.bytes,
                exitCode: patch?.exitCode,
                lineRange: patch?.lineRange,
                matched: patch?.matched,
                outputPreview: patch?.outputPreview !== undefined ? patch.outputPreview : meta.outputPreview,
                status: patch?.status ?? 'ok',
                errorCode: patch?.errorCode ?? null,
            })
            return result
        } catch (err) {
            const errCode = err instanceof SpaceError ? err.code : 'INTERNAL_ERROR'
            const status = errCode === 'EXEC_TIMEOUT' || errCode === 'APPROVAL_TIMEOUT'
                ? 'timeout'
                : (errCode === 'APPROVAL_DENIED' ? 'denied' : 'error')
            this.activityLog.complete(logId, {
                status,
                errorCode: errCode,
                outputPreview: sanitizeActivityPreview((err as Error)?.message, 500),
            })
            throw err
        }
    }
}

function isTerminalTab (candidate: BaseTabComponent): candidate is BaseTerminalTabComponent<any> {
    const maybe = candidate as unknown as Partial<BaseTerminalTabComponent<any>>
    return typeof maybe.sendInput === 'function' && maybe.output$ !== undefined
}

function classifyTerminalKind (term: BaseTerminalTabComponent<any>, isSsh: boolean): TabSnapshot['kind'] {
    if (isSsh) {
        return 'ssh'
    }
    const profile = term.profile as PartialProfile<Profile> | undefined
    return profile?.type === 'local' ? 'local' : 'terminal'
}

function canTabReconnect (term: ConnectableTabLike): boolean {
    return typeof term.reconnect === 'function' || typeof term.initializeSession === 'function'
}

function extractKiPromptInfo (ssh: SshTabLike | null): KeyboardInteractivePromptInfo | null {
    const prompt = ssh?.activeKIPrompt
    if (!prompt || !Array.isArray(prompt.prompts)) {
        return null
    }
    return {
        name: prompt.name ?? '',
        instruction: prompt.instruction ?? '',
        prompts: prompt.prompts.map(item => ({
            prompt: String(item.prompt ?? ''),
            echo: Boolean(item.echo),
        })),
    }
}

function buildInputPayload (params: { text?: string, pressEnter?: boolean, signal?: InputSignal }): string {
    let payload = ''
    if (params.signal === 'SIGINT') {
        payload += '\x03'
    } else if (params.signal === 'EOF') {
        payload += '\x04'
    } else if (params.signal === 'ESC') {
        payload += '\x1b'
    } else if (params.signal === 'SIGTSTP') {
        payload += '\x1a'
    }
    if (params.text) {
        payload += params.text
    }
    if (params.pressEnter) {
        payload += '\r'
    }
    return payload
}

function mapSftpEntry (item: {
    name: string
    fullPath: string
    isDirectory: boolean
    isSymlink: boolean
    size: number
    mode: number
    modified: Date
}): SftpEntry {
    return {
        name: item.name,
        fullPath: item.fullPath,
        isDirectory: Boolean(item.isDirectory),
        isSymlink: Boolean(item.isSymlink),
        size: Number(item.size ?? 0),
        mode: Number(item.mode ?? 0),
        modified: item.modified instanceof Date ? item.modified.toISOString() : null,
    }
}

function delay (ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
}
