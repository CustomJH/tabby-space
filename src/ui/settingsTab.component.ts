import { Component, NgZone, OnDestroy, OnInit } from '@angular/core'
import { Subscription } from 'rxjs'
import { NotificationsService } from 'tabby-core'
import { TabbySpaceBridge } from '../adapters/tabbyBridge'
import { exportLocaleTemplate, MessageKey, parseCustomLocalePatch } from '../i18n'
import {
    installMcpClient,
    McpClientId,
    McpClientStatus,
    removeLegacyMcpConflicts,
    uninstallMcpClient,
} from '../mcp/clientInstaller'
import { McpServerStatus } from '../mcp/httpServer'
import {
    ActivityLogEntry,
    ActivityLogStats,
    ActivitySpaceSummary,
    ApprovalMode,
    DEFAULT_ACTIVITY_RETENTION_DAYS,
    DEFAULT_MCP_PORT,
    DEFAULT_USER_SPACE_ID,
    parseMcpPort,
    parseRetentionDays,
    SPACE_COLOR_PALETTE,
    SpaceRecord,
    TabbySpaceConfig,
} from '../types'
import {
    formatBytesCompact,
    formatClockTime,
    formatDateKey,
    formatDurationCompact,
    getStatusBadgeLabel,
} from './agentTimeline'
import { ResolvedThemePalette } from './themeSync'

type ClientSnippetTab = 'claude' | 'codex' | 'agy' | 'json'

@Component({
    selector: 'tabby-space-settings-tab',
    template: `
        <div class="ts-settings">
            <header class="ts-settings-head">
                <div>
                    <h3 class="ts-settings-title">Spaces &amp; MCP</h3>
                </div>
                <div class="ts-server-badge" [ngClass]="statusClass">
                    <span class="ts-status-sq"></span>
                    <span>{{ statusLabel }}</span>
                    <span *ngIf="mcpStatus.state === 'running'" class="ts-mono">:{{ mcpStatus.port }}</span>
                </div>
            </header>

            <section class="ts-section">
                <div class="ts-section-head">
                    <h5 class="ts-section-title">{{ t('settings.sec1Title') }}</h5>
                    <div class="ts-section-actions">
                        <button type="button" class="ts-s-btn ts-s-btn-ghost" (click)="restartServer()">{{ t('mcp.restart') }}</button>
                    </div>
                </div>
                <div *ngIf="mcpStatus.error" class="ts-error-bar">{{ mcpStatus.error }}</div>

                <div class="ts-endpoint-card">
                    <div class="ts-endpoint-main">
                        <div class="ts-endpoint-primary">
                            <span class="ts-endpoint-label">{{ t('settings.endpointPrimaryLabel') }}</span>
                            <span class="ts-endpoint-url ts-mono" (click)="copyEndpointUrl()">{{ primaryEndpointUrl }}</span>
                        </div>
                        <div class="ts-inline-actions">
                            <button
                                type="button"
                                class="ts-s-btn ts-s-btn-ghost"
                                [class.is-copied]="endpointCopied"
                                (click)="copyEndpointUrl()"
                            >
                                {{ endpointCopied ? t('common.copied') : t('common.copy') }}
                            </button>
                        </div>
                    </div>
                    <div *ngIf="cfg.mcpEnableLegacySse" class="ts-endpoint-fallback">
                        <span>{{ t('settings.endpointLegacyLabel') }}</span>
                        <span class="ts-mono">{{ legacySseEndpointUrl }}</span>
                    </div>
                </div>

                <div class="ts-spec-row">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.mcpEnabled') }}</span>
                            <span class="ts-spec-tag ts-mono">{{ t('settings.specLoopback') }}</span>
                        </div>
                    </div>
                    <label class="ts-switch">
                        <input
                            type="checkbox"
                            role="switch"
                            class="ts-switch-input"
                            [attr.aria-label]="t('settings.mcpEnabled')"
                            [(ngModel)]="cfg.mcpEnabled"
                            (ngModelChange)="save(true)"
                        />
                        <span class="ts-switch-track" aria-hidden="true">
                            <span class="ts-switch-thumb"></span>
                        </span>
                    </label>
                </div>

                <div class="ts-spec-row">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.mcpPort') }}</span>
                            <span class="ts-spec-tag ts-mono">{{ t('settings.specPort') }}</span>
                        </div>
                        <div *ngIf="portError" class="ts-client-err">{{ portError }}</div>
                    </div>
                    <div class="ts-inline-actions">
                        <input
                            type="text"
                            inputmode="numeric"
                            class="ts-field ts-field-num ts-mono"
                            [attr.aria-label]="t('settings.mcpPort')"
                            [(ngModel)]="portDraft"
                            (input)="onPortInput()"
                            (keydown.enter)="applyPort()"
                        />
                        <button
                            type="button"
                            class="ts-s-btn"
                            [disabled]="!portChanged"
                            (click)="applyPort()"
                        >
                            {{ t('common.apply') }}
                        </button>
                        <button
                            *ngIf="canResetPort"
                            type="button"
                            class="ts-s-btn ts-s-btn-ghost"
                            (click)="resetPort()"
                        >
                            {{ t('common.reset') }}
                        </button>
                    </div>
                </div>

                <div class="ts-spec-row" [title]="t('settings.mcpToolModeDesc')">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.mcpToolMode') }}</span>
                        </div>
                    </div>
                    <div class="ts-seg-group" role="radiogroup" [attr.aria-label]="t('settings.mcpToolMode')">
                        <label class="ts-seg-opt" [class.is-active]="cfg.mcpToolMode === 'adapter'">
                            <input type="radio" name="tsMcpToolMode" value="adapter" [(ngModel)]="cfg.mcpToolMode" (ngModelChange)="save(false)" />
                            <span>{{ t('settings.mcpToolModeAdapter') }}</span>
                        </label>
                        <label class="ts-seg-opt" [class.is-active]="cfg.mcpToolMode === 'individual'">
                            <input type="radio" name="tsMcpToolMode" value="individual" [(ngModel)]="cfg.mcpToolMode" (ngModelChange)="save(false)" />
                            <span>{{ t('settings.mcpToolModeIndividual') }}</span>
                        </label>
                    </div>
                </div>

                <div class="ts-adv-wrap">
                    <button
                        type="button"
                        class="ts-s-btn ts-s-btn-ghost ts-adv-toggle"
                        [attr.aria-expanded]="advancedOpen"
                        (click)="advancedOpen = !advancedOpen"
                    >
                        <span>{{ t('settings.advancedToggle') }}</span>
                        <span class="ts-mono ts-adv-caret">{{ advancedOpen ? '▾' : '▸' }}</span>
                    </button>

                    <div *ngIf="advancedOpen" class="ts-adv-body">
                        <div class="ts-spec-row">
                            <div class="ts-spec-key">
                                <div class="ts-spec-line">
                                    <span class="ts-spec-label">{{ t('settings.legacySse') }}</span>
                                    <span class="ts-spec-tag ts-mono">{{ t('settings.specSse') }}</span>
                                </div>
                            </div>
                            <label class="ts-switch">
                                <input
                                    type="checkbox"
                                    role="switch"
                                    class="ts-switch-input"
                                    [attr.aria-label]="t('settings.legacySse')"
                                    [(ngModel)]="cfg.mcpEnableLegacySse"
                                    (ngModelChange)="save(true)"
                                />
                                <span class="ts-switch-track" aria-hidden="true">
                                    <span class="ts-switch-thumb"></span>
                                </span>
                            </label>
                        </div>

                        <div class="ts-spec-row">
                            <div class="ts-spec-key">
                                <div class="ts-spec-line">
                                    <span class="ts-spec-label">{{ t('settings.authToken') }}</span>
                                </div>
                            </div>
                            <input
                                type="password"
                                class="ts-field ts-field-token"
                                [placeholder]="t('settings.optionalPlaceholder')"
                                [(ngModel)]="cfg.mcpAuthToken"
                                (change)="save(true)"
                            />
                        </div>
                    </div>
                </div>
            </section>

            <section class="ts-section">
                <div class="ts-section-head">
                    <h5 class="ts-section-title">{{ t('settings.sec2Title') }}</h5>
                    <div class="ts-section-actions">
                        <button
                            type="button"
                            class="ts-s-btn ts-s-btn-primary"
                            [class.is-copied]="aiBatchSynced"
                            [title]="t('mcp.registerAiTitle')"
                            (click)="registerAllAiClients()"
                        >
                            {{ batchRegisterButtonLabel }}
                        </button>
                        <button type="button" class="ts-s-btn ts-s-btn-ghost" (click)="refreshMcpClients()">
                            {{ t('settings.refreshClients') }}
                        </button>
                    </div>
                </div>

                <div *ngIf="legacyPluginInstalled" class="ts-warn-bar">{{ t('settings.legacyPluginConflictWarn') }}</div>

                <div class="ts-client-table">
                    <div *ngFor="let client of mcpClients" class="ts-client-row" [class.is-undetected]="!client.detected">
                        <div class="ts-client-info">
                            <div class="ts-client-title-line">
                                <span class="ts-space-name">{{ client.name }}</span>
                                <span class="ts-client-state" [ngClass]="clientStateClass(client)">
                                    {{ clientStateLabel(client) }}
                                </span>
                            </div>
                            <div class="ts-client-path ts-mono">{{ client.displayPath }}</div>
                            <div *ngIf="client.legacyConflicts.length > 0" class="ts-client-warn">
                                {{ t('settings.clientLegacyConflict', { names: client.legacyConflicts.join(', ') }) }}
                            </div>
                            <div *ngIf="client.error" class="ts-client-err">{{ client.error }}</div>
                        </div>
                        <div class="ts-inline-actions">
                            <button
                                *ngIf="client.legacyConflicts.length > 0"
                                type="button"
                                class="ts-s-btn ts-s-btn-warn"
                                (click)="cleanLegacyConflict(client)"
                            >
                                {{ t('settings.clientCleanConflictBtn') }}
                            </button>
                            <button
                                *ngIf="client.state !== 'installed'"
                                type="button"
                                class="ts-s-btn"
                                (click)="installOneClient(client)"
                            >
                                {{ client.state === 'outdated' ? t('settings.clientUpdateBtn') : t('settings.clientInstallBtn') }}
                            </button>
                            <button
                                *ngIf="client.state === 'installed' || client.state === 'outdated'"
                                type="button"
                                class="ts-s-btn ts-s-btn-quiet-danger"
                                (click)="removeOneClient(client)"
                            >
                                {{ t('settings.clientRemoveBtn') }}
                            </button>
                        </div>
                    </div>
                </div>

                <div class="ts-manual-wrap">
                    <button
                        type="button"
                        class="ts-s-btn ts-s-btn-ghost"
                        (click)="manualSnippetsOpen = !manualSnippetsOpen"
                    >
                        {{ t('settings.manualSnippetsToggle') }}
                    </button>

                    <div *ngIf="manualSnippetsOpen" class="ts-manual-body">
                        <div class="ts-snippet-tabs" role="tablist" [attr.aria-label]="t('settings.snippetTabsAria')">
                            <button
                                type="button"
                                role="tab"
                                class="ts-tab-btn"
                                [class.is-active]="activeSnippet === 'claude'"
                                [attr.aria-selected]="activeSnippet === 'claude'"
                                (click)="selectSnippet('claude')"
                            >
                                Claude Code
                            </button>
                            <button
                                type="button"
                                role="tab"
                                class="ts-tab-btn"
                                [class.is-active]="activeSnippet === 'codex'"
                                [attr.aria-selected]="activeSnippet === 'codex'"
                                (click)="selectSnippet('codex')"
                            >
                                Codex CLI
                            </button>
                            <button
                                type="button"
                                role="tab"
                                class="ts-tab-btn"
                                [class.is-active]="activeSnippet === 'agy'"
                                [attr.aria-selected]="activeSnippet === 'agy'"
                                (click)="selectSnippet('agy')"
                            >
                                Antigravity
                            </button>
                            <button
                                type="button"
                                role="tab"
                                class="ts-tab-btn"
                                [class.is-active]="activeSnippet === 'json'"
                                [attr.aria-selected]="activeSnippet === 'json'"
                                (click)="selectSnippet('json')"
                            >
                                MCP JSON
                            </button>
                        </div>

                        <div class="ts-snippet-box">
                            <div class="ts-snippet-bar">
                                <span class="ts-muted">{{ activeSnippetLabel }}</span>
                                <button
                                    type="button"
                                    class="ts-s-btn"
                                    [class.is-copied]="copied"
                                    (click)="copyActiveSnippet()"
                                >
                                    {{ copied ? t('common.copied') : t('common.copy') }}
                                </button>
                            </div>
                            <pre class="ts-code ts-mono">{{ activeSnippetText }}</pre>
                        </div>
                    </div>
                </div>
            </section>

            <section class="ts-section">
                <div class="ts-section-head">
                    <h5 class="ts-section-title">{{ t('settings.sec3Title') }}</h5>
                </div>

                <div class="ts-spec-row">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.approvalMode') }}</span>
                        </div>
                    </div>
                    <div class="ts-seg-group" role="radiogroup" [attr.aria-label]="t('settings.approvalMode')">
                        <label class="ts-seg-opt" [class.is-active]="cfg.approvalMode === 'auto'">
                            <input type="radio" name="tsApprovalMode" value="auto" [(ngModel)]="cfg.approvalMode" (ngModelChange)="save(false)" />
                            <span>{{ t('approval.modeAuto') }}</span>
                        </label>
                        <label class="ts-seg-opt" [class.is-active]="cfg.approvalMode === 'approve'">
                            <input type="radio" name="tsApprovalMode" value="approve" [(ngModel)]="cfg.approvalMode" (ngModelChange)="save(false)" />
                            <span>{{ t('approval.modeApprove') }}</span>
                        </label>
                    </div>
                </div>

                <div class="ts-spec-row" *ngIf="cfg.approvalMode === 'approve'">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.approvalTimeout') }}</span>
                            <span class="ts-spec-tag ts-mono">{{ t('settings.specTimeout') }}</span>
                        </div>
                    </div>
                    <input
                        type="number"
                        class="ts-field ts-field-num ts-mono"
                        min="10"
                        max="600"
                        [(ngModel)]="cfg.approvalTimeoutSec"
                        (change)="save(false)"
                    />
                </div>
            </section>

            <section class="ts-section">
                <div class="ts-section-head">
                    <h5 class="ts-section-title">{{ t('settings.sec4Title') }}</h5>
                    <span class="ts-mono ts-muted">{{ t('settings.spaceCount', { count: userSpaces.length }) }}</span>
                </div>

                <div class="ts-spec-row">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.language') }}</span>
                        </div>
                    </div>
                    <div class="ts-seg-group" role="radiogroup" [attr.aria-label]="t('settings.language')">
                        <label class="ts-seg-opt" [class.is-active]="cfg.language === 'auto'">
                            <input type="radio" name="tsLanguage" value="auto" [(ngModel)]="cfg.language" (ngModelChange)="save(false)" />
                            <span>{{ t('settings.langAuto') }}</span>
                        </label>
                        <label class="ts-seg-opt" [class.is-active]="cfg.language === 'ko'">
                            <input type="radio" name="tsLanguage" value="ko" [(ngModel)]="cfg.language" (ngModelChange)="save(false)" />
                            <span>{{ t('settings.langKo') }}</span>
                        </label>
                        <label class="ts-seg-opt" [class.is-active]="cfg.language === 'en'">
                            <input type="radio" name="tsLanguage" value="en" [(ngModel)]="cfg.language" (ngModelChange)="save(false)" />
                            <span>{{ t('settings.langEn') }}</span>
                        </label>
                    </div>
                </div>

                <div class="ts-spec-row ts-spec-row-stack">
                    <div class="ts-spec-top-line">
                        <div class="ts-spec-key">
                            <div class="ts-spec-line">
                                <span class="ts-spec-label">{{ t('settings.customLocale') }}</span>
                                <span class="ts-spec-tag ts-mono">{{ customPatchStatusLabel }}</span>
                            </div>
                        </div>
                        <div class="ts-inline-actions">
                            <button type="button" class="ts-s-btn ts-s-btn-ghost" (click)="copyLocaleTemplate()">{{ t('settings.copyTemplate') }}</button>
                            <label class="ts-s-btn ts-s-btn-ghost ts-file-btn">
                                <span>{{ t('settings.importJson') }}</span>
                                <input type="file" accept=".json,application/json" (change)="importLocaleFile($event)" hidden />
                            </label>
                            <button type="button" class="ts-s-btn" (click)="localeEditorOpen = !localeEditorOpen">
                                {{ localeEditorOpen ? t('common.close') : t('common.edit') }}
                            </button>
                        </div>
                    </div>

                    <div *ngIf="localeEditorOpen" class="ts-locale-editor">
                        <textarea
                            class="ts-textarea ts-mono"
                            rows="6"
                            [placeholder]="t('settings.customLocalePlaceholder')"
                            [(ngModel)]="customLocaleDraft"
                        ></textarea>
                        <div *ngIf="customLocaleError" class="ts-error-bar">{{ customLocaleError }}</div>
                        <div class="ts-locale-actions">
                            <button type="button" class="ts-s-btn ts-s-btn-quiet-danger" (click)="resetCustomLocale()">
                                {{ t('common.reset') }}
                            </button>
                            <button type="button" class="ts-s-btn ts-s-btn-primary" (click)="applyCustomLocale()">
                                {{ t('common.apply') }}
                            </button>
                        </div>
                    </div>
                </div>

                <div class="ts-spec-row">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.colorSync') }}</span>
                            <span class="ts-theme-inline" *ngIf="cfg.syncColorScheme">
                                <span class="ts-theme-swatches" *ngIf="activeThemePreview">
                                    <span class="ts-theme-chip" [style.background]="activeThemePreview.canvas"></span>
                                    <span class="ts-theme-chip" [style.background]="activeThemePreview.surface"></span>
                                    <span class="ts-theme-chip" [style.background]="activeThemePreview.ink"></span>
                                    <span class="ts-theme-chip" [style.background]="activeThemePreview.accent"></span>
                                </span>
                                <span class="ts-spec-tag ts-mono">{{ activeSchemeName }}</span>
                            </span>
                        </div>
                    </div>
                    <div class="ts-seg-group" role="radiogroup" [attr.aria-label]="t('settings.colorSync')">
                        <label class="ts-seg-opt" [class.is-active]="cfg.syncColorScheme">
                            <input
                                type="radio"
                                name="tsColorSync"
                                [checked]="cfg.syncColorScheme"
                                (change)="setBoolean('syncColorScheme', true)"
                            />
                            <span>{{ t('settings.colorSyncOn') }}</span>
                        </label>
                        <label class="ts-seg-opt" [class.is-active]="!cfg.syncColorScheme">
                            <input
                                type="radio"
                                name="tsColorSync"
                                [checked]="!cfg.syncColorScheme"
                                (change)="setBoolean('syncColorScheme', false)"
                            />
                            <span>{{ t('settings.colorSyncOff') }}</span>
                        </label>
                    </div>
                </div>

                <div class="ts-spec-row">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.promptCreate') }}</span>
                        </div>
                    </div>
                    <div class="ts-seg-group" role="radiogroup" [attr.aria-label]="t('settings.promptCreate')">
                        <label class="ts-seg-opt" [class.is-active]="!cfg.promptOnSpaceCreate">
                            <input
                                type="radio"
                                name="tsPromptCreate"
                                [checked]="!cfg.promptOnSpaceCreate"
                                (change)="setBoolean('promptOnSpaceCreate', false)"
                            />
                            <span>{{ t('settings.promptCreateOff') }}</span>
                        </label>
                        <label class="ts-seg-opt" [class.is-active]="cfg.promptOnSpaceCreate">
                            <input
                                type="radio"
                                name="tsPromptCreate"
                                [checked]="cfg.promptOnSpaceCreate"
                                (change)="setBoolean('promptOnSpaceCreate', true)"
                            />
                            <span>{{ t('settings.promptCreateOn') }}</span>
                        </label>
                    </div>
                </div>

                <div class="ts-spec-row">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.persistSpaces') }}</span>
                        </div>
                    </div>
                    <div class="ts-seg-group" role="radiogroup" [attr.aria-label]="t('settings.persistSpaces')">
                        <label class="ts-seg-opt" [class.is-active]="!cfg.persistSpacesOnExit">
                            <input
                                type="radio"
                                name="tsPersistSpaces"
                                [checked]="!cfg.persistSpacesOnExit"
                                (change)="setBoolean('persistSpacesOnExit', false)"
                            />
                            <span>{{ t('settings.persistSpacesOff') }}</span>
                        </label>
                        <label class="ts-seg-opt" [class.is-active]="cfg.persistSpacesOnExit">
                            <input
                                type="radio"
                                name="tsPersistSpaces"
                                [checked]="cfg.persistSpacesOnExit"
                                (change)="setBoolean('persistSpacesOnExit', true)"
                            />
                            <span>{{ t('settings.persistSpacesOn') }}</span>
                        </label>
                    </div>
                </div>

                <div class="ts-spec-row">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.railVisible') }}</span>
                        </div>
                    </div>
                    <label class="ts-switch">
                        <input
                            type="checkbox"
                            role="switch"
                            class="ts-switch-input"
                            [attr.aria-label]="t('settings.railVisible')"
                            [(ngModel)]="cfg.railVisible"
                            (ngModelChange)="save(false)"
                        />
                        <span class="ts-switch-track" aria-hidden="true">
                            <span class="ts-switch-thumb"></span>
                        </span>
                    </label>
                </div>

                <div class="ts-spec-row" *ngIf="cfg.railVisible">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.railPosition') }}</span>
                        </div>
                    </div>
                    <div class="ts-seg-group" role="radiogroup" [attr.aria-label]="t('settings.railPosition')">
                        <label class="ts-seg-opt" [class.is-active]="cfg.railPosition === 'left'">
                            <input type="radio" name="tsRailPos" value="left" [(ngModel)]="cfg.railPosition" (ngModelChange)="save(false)" />
                            <span>{{ t('common.left') }}</span>
                        </label>
                        <label class="ts-seg-opt" [class.is-active]="cfg.railPosition === 'right'">
                            <input type="radio" name="tsRailPos" value="right" [(ngModel)]="cfg.railPosition" (ngModelChange)="save(false)" />
                            <span>{{ t('common.right') }}</span>
                        </label>
                    </div>
                </div>

                <div class="ts-add-row">
                    <input
                        type="text"
                        class="ts-field ts-field-grow"
                        [placeholder]="t('settings.newSpacePlaceholder')"
                        [(ngModel)]="newSpaceName"
                        (keydown.enter)="addUserSpace()"
                    />
                    <button type="button" class="ts-s-btn" (click)="addUserSpace()">{{ t('common.add') }}</button>
                </div>

                <div class="ts-space-table">
                    <div *ngFor="let space of userSpaces" class="ts-space-row">
                        <div class="ts-space-left">
                            <span class="ts-color-bar" [style.background]="space.color"></span>
                            <span class="ts-space-name">{{ space.name }}</span>
                            <span class="ts-space-id ts-mono">{{ space.id }}</span>
                        </div>
                        <span *ngIf="space.id === defaultSpaceId" class="ts-muted ts-mono">DEFAULT</span>
                        <button
                            *ngIf="space.id !== defaultSpaceId"
                            type="button"
                            class="ts-s-btn ts-s-btn-quiet-danger"
                            (click)="removeUserSpace(space.id)"
                        >
                            {{ t('common.delete') }}
                        </button>
                    </div>
                </div>
            </section>

            <section class="ts-section">
                <div class="ts-section-head">
                    <h5 class="ts-section-title">{{ t('settings.sec5Title') }}</h5>
                    <span class="ts-mono ts-muted">{{ activityStatsText }}</span>
                </div>

                <div class="ts-spec-row">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.activityEnabled') }}</span>
                        </div>
                    </div>
                    <label class="ts-switch">
                        <input
                            type="checkbox"
                            role="switch"
                            class="ts-switch-input"
                            [attr.aria-label]="t('settings.activityEnabled')"
                            [(ngModel)]="cfg.activityLogEnabled"
                            (ngModelChange)="save(false)"
                        />
                        <span class="ts-switch-track" aria-hidden="true">
                            <span class="ts-switch-thumb"></span>
                        </span>
                    </label>
                </div>

                <div class="ts-spec-row">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.activityHud') }}</span>
                        </div>
                    </div>
                    <label class="ts-switch">
                        <input
                            type="checkbox"
                            role="switch"
                            class="ts-switch-input"
                            [attr.aria-label]="t('settings.activityHud')"
                            [(ngModel)]="cfg.activityHudVisible"
                            (ngModelChange)="save(false)"
                        />
                        <span class="ts-switch-track" aria-hidden="true">
                            <span class="ts-switch-thumb"></span>
                        </span>
                    </label>
                </div>

                <div class="ts-spec-row">
                    <div class="ts-spec-key">
                        <div class="ts-spec-line">
                            <span class="ts-spec-label">{{ t('settings.activityRetention') }}</span>
                            <span class="ts-spec-tag ts-mono">{{ t('settings.specRetention') }}</span>
                        </div>
                        <div *ngIf="retentionError" class="ts-client-err">{{ retentionError }}</div>
                    </div>
                    <div class="ts-inline-actions">
                        <div class="ts-seg-group" role="group" [attr.aria-label]="t('settings.activityRetention')">
                            <button
                                *ngFor="let preset of retentionPresets"
                                type="button"
                                class="ts-seg-btn"
                                [class.is-active]="cfg.activityRetentionDays === preset"
                                (click)="setRetentionPreset(preset)"
                            >
                                {{ t('settings.retentionDaysPreset', { days: preset }) }}
                            </button>
                        </div>
                        <input
                            type="text"
                            inputmode="numeric"
                            class="ts-field ts-field-days ts-mono"
                            [attr.aria-label]="t('settings.activityRetention')"
                            [(ngModel)]="retentionDraft"
                            (input)="retentionDirty = true; retentionError = null"
                            (keydown.enter)="applyRetention()"
                        />
                        <button
                            type="button"
                            class="ts-s-btn"
                            [disabled]="!retentionChanged"
                            (click)="applyRetention()"
                        >
                            {{ t('common.apply') }}
                        </button>
                    </div>
                </div>

                <div class="ts-endpoint-card">
                    <div class="ts-endpoint-main">
                        <div class="ts-endpoint-primary">
                            <span class="ts-endpoint-label">{{ t('settings.activityPathLabel') }}</span>
                            <span class="ts-endpoint-url ts-mono" (click)="copyActivityLogPath()">{{ activityStats.filePath || '-' }}</span>
                        </div>
                        <div class="ts-inline-actions">
                            <button type="button" class="ts-s-btn ts-s-btn-ghost" (click)="copyActivityLogPath()">{{ t('settings.copyPath') }}</button>
                            <button type="button" class="ts-s-btn ts-s-btn-ghost" (click)="pruneActivityLogs()">{{ t('settings.pruneLogs') }}</button>
                            <button
                                *ngIf="!clearLogsConfirming"
                                type="button"
                                class="ts-s-btn ts-s-btn-quiet-danger"
                                (click)="clearLogsConfirming = true"
                            >
                                {{ t('settings.clearLogs') }}
                            </button>
                            <button
                                *ngIf="clearLogsConfirming"
                                type="button"
                                class="ts-s-btn ts-s-btn-danger"
                                (click)="confirmClearActivityLogs()"
                            >
                                {{ t('settings.clearLogsConfirm') }}
                            </button>
                            <button
                                *ngIf="clearLogsConfirming"
                                type="button"
                                class="ts-s-btn ts-s-btn-ghost"
                                (click)="clearLogsConfirming = false"
                            >
                                {{ t('common.cancel') }}
                            </button>
                        </div>
                    </div>
                </div>

                <div class="ts-history-box">
                    <div class="ts-history-bar">
                        <span class="ts-spec-label">{{ t('settings.recentHistoryTitle') }}</span>
                        <div class="ts-inline-actions">
                            <select
                                class="ts-field ts-history-select"
                                [attr.aria-label]="t('timeline.allSpaces')"
                                [(ngModel)]="historySpaceFilter"
                                (ngModelChange)="refreshActivityHistory()"
                            >
                                <option value="">{{ t('timeline.allSpaces') }}</option>
                                <option *ngFor="let s of historySpaces" [value]="s.spaceId">
                                    {{ s.isLive ? s.spaceName + ' (' + s.count + ')' : s.spaceName + ' [' + t('timeline.spaceClosedTag') + '] (' + s.count + ')' }}
                                </option>
                            </select>
                            <input
                                type="text"
                                class="ts-field ts-history-search"
                                [placeholder]="t('timeline.searchPlaceholder')"
                                [(ngModel)]="historySearch"
                                (ngModelChange)="refreshActivityHistory()"
                            />
                        </div>
                    </div>

                    <div *ngIf="historyEntries.length === 0" class="ts-history-empty">
                        {{ t('timeline.empty') }}
                    </div>

                    <div *ngIf="historyEntries.length > 0" class="ts-history-list">
                        <div *ngFor="let entry of historyEntries" class="ts-history-item" [class.is-err]="isHistoryError(entry)">
                            <button
                                type="button"
                                class="ts-history-row"
                                (click)="toggleHistoryEntry(entry.id)"
                            >
                                <span class="ts-history-row-top">
                                    <span class="ts-mono ts-history-time">{{ formatEntryTime(entry.startedAt) }}</span>
                                    <span class="ts-mono ts-history-space">{{ formatEntrySpace(entry) }}</span>
                                    <span class="ts-mono ts-history-tool">{{ entry.tool }}</span>
                                    <span class="ts-mono ts-history-dur">{{ formatEntryDuration(entry.durationMs) }}</span>
                                    <span class="ts-mono ts-history-badge" [ngClass]="entryStatusClass(entry)">
                                        {{ formatEntryStatus(entry) }}
                                    </span>
                                </span>
                                <span class="ts-mono ts-history-summary">{{ entry.command || entry.path || entry.summary }}</span>
                            </button>
                            <div *ngIf="expandedHistoryId === entry.id" class="ts-history-detail">
                                <div *ngIf="entry.target" class="ts-history-meta ts-mono">{{ t('timeline.detailTarget') }}: {{ entry.target }}</div>
                                <div *ngIf="entry.errorCode" class="ts-client-err ts-mono">{{ t('timeline.detailError') }}: {{ entry.errorCode }}</div>
                                <div *ngIf="entry.command" class="ts-history-code-wrap">
                                    <div class="ts-history-code-bar">
                                        <span>{{ t('timeline.detailCommand') }}</span>
                                        <button type="button" class="ts-history-copy-btn" (click)="copyHistoryText(entry.command)">{{ t('timeline.copyCommand') }}</button>
                                    </div>
                                    <pre class="ts-history-pre ts-mono">{{ entry.command }}</pre>
                                </div>
                                <div *ngIf="entry.path" class="ts-history-code-wrap">
                                    <div class="ts-history-code-bar">
                                        <span>{{ t('timeline.detailPath') }}</span>
                                        <button type="button" class="ts-history-copy-btn" (click)="copyHistoryText(entry.path)">{{ t('timeline.copyPath') }}</button>
                                    </div>
                                    <pre class="ts-history-pre ts-mono">{{ entry.path }}</pre>
                                </div>
                                <div *ngIf="entry.outputPreview" class="ts-history-code-wrap">
                                    <div class="ts-history-code-bar">
                                        <span>{{ t('timeline.detailOutput') }}</span>
                                        <button type="button" class="ts-history-copy-btn" (click)="copyHistoryText(entry.outputPreview)">{{ t('timeline.copyOutput') }}</button>
                                    </div>
                                    <pre class="ts-history-pre ts-mono">{{ entry.outputPreview }}</pre>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </section>
        </div>
    `,
    styles: [`
        .ts-settings {
            max-width: 820px;
            padding-bottom: 40px;
            display: flex;
            flex-direction: column;
            gap: 24px;
            color: var(--ts-ink-primary, #E7EDF3);
            color-scheme: var(--ts-color-scheme, dark);
            font-family: var(--ts-font-sans, -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Pretendard', system-ui, sans-serif);
        }
        .ts-mono {
            font-family: var(--ts-font-mono, 'JetBrains Mono', 'SF Mono', Menlo, monospace);
            font-variant-numeric: tabular-nums;
        }
        .ts-muted {
            font-size: 12px;
            color: var(--ts-ink-secondary, #9AA8B5);
        }
        .ts-settings-head {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 10px 16px;
            flex-wrap: wrap;
            padding-bottom: 14px;
            border-bottom: 1px solid var(--ts-rule, #2C3741);
        }
        .ts-settings-head > div:first-child {
            flex: 1 1 240px;
            min-width: 0;
        }
        .ts-settings-title {
            margin: 0 0 4px;
            font-size: 18px;
            font-weight: 600;
            letter-spacing: -0.01em;
            color: var(--ts-ink-primary, #E7EDF3);
        }
        .ts-settings-sub {
            margin: 0;
            font-size: 12.5px;
            color: var(--ts-ink-secondary, #9AA8B5);
        }
        .ts-server-badge {
            display: inline-flex;
            align-items: center;
            gap: 7px;
            height: 26px;
            padding: 0 9px;
            border-radius: 4px;
            border: 1px solid var(--ts-rule, #2C3741);
            background-color: var(--ts-bg-surface, #10161B);
            color: var(--ts-ink-secondary, #9AA8B5);
            font-size: 11.5px;
            font-weight: 600;
            white-space: nowrap;
            flex: 0 0 auto;
        }
        .ts-status-sq {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background-color: var(--ts-ink-muted, #6C7B88);
        }
        .ts-server-badge.is-live {
            border-color: color-mix(in srgb, var(--ts-state-ok, #76C9A1) 42%, var(--ts-rule, #2C3741));
            color: var(--ts-state-ok, #76C9A1);
        }
        .ts-server-badge.is-live .ts-status-sq {
            background-color: var(--ts-state-ok, #76C9A1);
            box-shadow: 0 0 6px color-mix(in srgb, var(--ts-state-ok, #76C9A1) 75%, transparent);
        }
        .ts-server-badge.is-warn {
            border-color: color-mix(in srgb, var(--ts-state-wait, #F4BA59) 48%, var(--ts-rule, #2C3741));
            color: var(--ts-state-wait, #F4BA59);
        }
        .ts-server-badge.is-warn .ts-status-sq { background-color: var(--ts-state-wait, #F4BA59); }
        .ts-server-badge.is-err {
            border-color: color-mix(in srgb, var(--ts-state-err, #FF827B) 48%, var(--ts-rule, #2C3741));
            color: var(--ts-state-err, #FF827B);
        }
        .ts-server-badge.is-err .ts-status-sq { background-color: var(--ts-state-err, #FF827B); }
        .ts-section {
            display: flex;
            flex-direction: column;
        }
        .ts-section-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px 12px;
            flex-wrap: wrap;
            padding-bottom: 10px;
            border-bottom: 1px solid var(--ts-rule, #2C3741);
        }
        .ts-section-title {
            margin: 0;
            font-size: 13px;
            font-weight: 600;
            color: var(--ts-ink-primary, #E7EDF3);
            flex: 1 1 180px;
            min-width: 0;
        }
        .ts-section-actions {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;
            flex: 0 0 auto;
        }
        .ts-error-bar {
            margin-top: 8px;
            padding: 8px 10px;
            border-radius: 5px;
            border: 1px solid color-mix(in srgb, var(--ts-state-err, #FF827B) 55%, var(--ts-rule, #2C3741));
            background-color: var(--ts-btn-danger-bg, #2A1617);
            color: var(--ts-state-err, #FF827B);
            font-size: 12px;
        }
        .ts-warn-bar {
            margin: 4px 0 6px;
            padding: 8px 10px;
            border-radius: 5px;
            border: 1px solid color-mix(in srgb, var(--ts-state-wait, #F4BA59) 58%, var(--ts-rule, #2C3741));
            background-color: var(--ts-btn-warn-bg, #2A2112);
            color: var(--ts-state-wait, #F4BA59);
            font-size: 12px;
            line-height: 1.45;
        }
        .ts-endpoint-card {
            margin-top: 10px;
            padding: 10px 12px;
            border: 1px solid var(--ts-rule-subtle, #1C252D);
            border-radius: 6px;
            background-color: var(--ts-bg-surface, #10161B);
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .ts-endpoint-main {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px 12px;
            flex-wrap: wrap;
        }
        .ts-endpoint-primary {
            display: flex;
            align-items: baseline;
            gap: 4px 8px;
            flex-wrap: wrap;
            flex: 1 1 240px;
            min-width: 0;
        }
        .ts-endpoint-label {
            font-size: 12.5px;
            font-weight: 600;
            color: var(--ts-ink-primary, #E7EDF3);
            white-space: nowrap;
        }
        .ts-endpoint-url {
            font-size: 13px;
            font-weight: 600;
            color: var(--ts-state-run, #75CDF2);
            word-break: break-all;
            cursor: pointer;
        }
        .ts-endpoint-url:hover {
            text-decoration: underline;
        }
        .ts-endpoint-fallback {
            display: flex;
            align-items: baseline;
            gap: 4px 8px;
            flex-wrap: wrap;
            padding-top: 6px;
            border-top: 1px solid var(--ts-rule-subtle, #1C252D);
            font-size: 11.5px;
            color: var(--ts-ink-secondary, #9AA8B5);
        }
        .ts-spec-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px 16px;
            flex-wrap: wrap;
            min-height: 38px;
            padding: 8px 0;
            border-bottom: 1px solid var(--ts-rule-subtle, #1C252D);
            box-sizing: border-box;
        }
        .ts-spec-row-stack {
            flex-direction: column;
            align-items: stretch;
            gap: 10px;
        }
        .ts-spec-top-line {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px 16px;
            flex-wrap: wrap;
        }
        .ts-spec-key {
            flex: 1 1 220px;
            min-width: 0;
        }
        .ts-spec-line {
            display: flex;
            align-items: baseline;
            flex-wrap: wrap;
            gap: 4px 8px;
            min-width: 0;
        }
        .ts-spec-label {
            font-size: 13px;
            font-weight: 500;
            color: var(--ts-ink-primary, #E7EDF3);
        }
        .ts-spec-tag {
            font-size: 11px;
            color: var(--ts-ink-muted, #6C7B88);
            white-space: nowrap;
        }
        .ts-spec-desc {
            margin-top: 2px;
            font-size: 12px;
            color: var(--ts-ink-secondary, #9AA8B5);
        }
        .ts-theme-inline {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            vertical-align: middle;
        }
        .ts-adv-wrap {
            padding-top: 6px;
            display: flex;
            flex-direction: column;
            align-items: flex-start;
        }
        .ts-adv-toggle {
            gap: 6px;
            padding-left: 4px;
            padding-right: 6px;
            color: var(--ts-ink-secondary, #9AA8B5);
        }
        .ts-adv-caret {
            font-size: 10px;
            color: var(--ts-ink-muted, #6C7B88);
        }
        .ts-adv-body {
            width: 100%;
            margin-top: 2px;
            padding-left: 10px;
            border-left: 1px solid var(--ts-rule-subtle, #1C252D);
            box-sizing: border-box;
        }
        .ts-theme-meta {
            margin-top: 6px;
            display: inline-flex;
            align-items: center;
            gap: 8px;
        }
        .ts-theme-swatches {
            display: inline-flex;
            align-items: center;
            gap: 3px;
        }
        .ts-theme-chip {
            width: 11px;
            height: 11px;
            border-radius: 3px;
            border: 1px solid var(--ts-rule, #2C3741);
            display: inline-block;
        }
        .ts-inline-actions {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            flex-wrap: wrap;
            flex: 0 0 auto;
        }
        .ts-file-btn {
            display: inline-flex;
            align-items: center;
            margin: 0;
        }
        .ts-locale-editor {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .ts-textarea {
            width: 100%;
            min-height: 112px;
            padding: 8px 10px;
            border-radius: 6px;
            border: 1px solid color-mix(in srgb, var(--ts-input-border, #6B7B89) 75%, var(--ts-rule, #2C3741));
            background-color: var(--ts-bg-deep, #070B0E);
            color: var(--ts-ink-primary, #E7EDF3);
            font-size: 12px;
            line-height: 1.45;
            resize: vertical;
            box-sizing: border-box;
            outline: none;
            transition: border-color 120ms ease, box-shadow 120ms ease;
        }
        .ts-textarea:focus {
            border-color: var(--ts-focus, #8AC7F5);
            box-shadow: 0 0 0 2px color-mix(in srgb, var(--ts-focus, #8AC7F5) 20%, transparent);
        }
        .ts-locale-actions {
            display: flex;
            justify-content: flex-end;
            gap: 8px;
        }
        .ts-switch {
            position: relative;
            display: inline-flex;
            align-items: center;
            flex: 0 0 auto;
            cursor: pointer;
            margin: 0;
            user-select: none;
        }
        .ts-switch-input {
            position: absolute;
            opacity: 0;
            width: 1px;
            height: 1px;
            margin: 0;
            pointer-events: none;
        }
        .ts-switch-track {
            position: relative;
            display: inline-block;
            width: 40px;
            height: 22px;
            border-radius: 999px;
            border: 1px solid color-mix(in srgb, var(--ts-input-border, #6B7B89) 80%, var(--ts-rule, #2C3741));
            background-color: var(--ts-bg-deep, #070B0E);
            box-sizing: border-box;
            transition: background-color 140ms ease, border-color 140ms ease;
        }
        .ts-switch:hover .ts-switch-track {
            border-color: var(--ts-ink-secondary, #9AA8B5);
        }
        .ts-switch-thumb {
            position: absolute;
            top: 3px;
            left: 3px;
            width: 14px;
            height: 14px;
            border-radius: 50%;
            background-color: var(--ts-ink-muted, #6C7B88);
            transition: transform 140ms ease, background-color 140ms ease;
        }
        .ts-switch-input:checked + .ts-switch-track {
            background-color: var(--ts-btn-primary-bg, #162736);
            border-color: var(--ts-state-run, #75CDF2);
        }
        .ts-switch-input:checked + .ts-switch-track .ts-switch-thumb {
            transform: translateX(18px);
            background-color: var(--ts-state-run, #75CDF2);
        }
        .ts-switch:hover .ts-switch-input:checked + .ts-switch-track {
            border-color: var(--ts-focus, #8AC7F5);
        }
        .ts-switch-input:focus-visible + .ts-switch-track {
            outline: 2px solid var(--ts-focus, #8AC7F5);
            outline-offset: 2px;
        }
        .ts-seg-group {
            display: inline-flex;
            flex-wrap: wrap;
            gap: 2px;
            padding: 2px;
            flex: 0 0 auto;
            max-width: 100%;
            border: 1px solid var(--ts-rule, #2C3741);
            border-radius: 4px;
            background-color: var(--ts-bg-deep, #070B0E);
            box-sizing: border-box;
        }
        .ts-seg-opt {
            position: relative;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            height: 24px;
            padding: 0 10px;
            margin: 0;
            border-radius: 4px;
            font-size: 12px;
            font-weight: 500;
            line-height: 1;
            color: var(--ts-ink-secondary, #9AA8B5);
            background-color: transparent;
            cursor: pointer;
            white-space: nowrap;
            flex: 0 0 auto;
            user-select: none;
            transition: background-color 120ms ease, color 120ms ease, box-shadow 120ms ease;
        }
        .ts-seg-opt:hover {
            background-color: var(--ts-bg-surface, #10161B);
            color: var(--ts-ink-primary, #E7EDF3);
        }
        .ts-seg-opt input {
            position: absolute;
            opacity: 0;
            width: 1px;
            height: 1px;
            margin: 0;
            pointer-events: none;
        }
        .ts-seg-opt.is-active {
            background-color: var(--ts-btn-primary-bg, #162736);
            color: var(--ts-btn-primary-ink, #E7EDF3);
            box-shadow:
                0 1px 2px rgba(0, 0, 0, 0.22),
                inset 0 0 0 1px color-mix(in srgb, var(--ts-state-run, #75CDF2) 68%, var(--ts-rule, #2C3741));
        }
        .ts-seg-opt:has(input:focus-visible) {
            outline: 2px solid var(--ts-focus, #8AC7F5);
            outline-offset: -2px;
            z-index: 1;
        }
        .ts-field {
            height: 28px;
            padding: 0 9px;
            border-radius: 4px;
            border: 1px solid color-mix(in srgb, var(--ts-input-border, #6B7B89) 55%, var(--ts-rule, #2C3741));
            background-color: var(--ts-bg-surface, #10161B);
            color: var(--ts-ink-primary, #E7EDF3);
            font-size: 12px;
            outline: none;
            box-sizing: border-box;
            max-width: 100%;
            transition: border-color 120ms ease, box-shadow 120ms ease;
        }
        .ts-field:focus {
            border-color: var(--ts-focus, #8AC7F5);
            box-shadow: 0 0 0 2px color-mix(in srgb, var(--ts-focus, #8AC7F5) 20%, transparent);
        }
        .ts-field-num { width: 108px; flex: 0 0 auto; }
        .ts-field-token { width: min(240px, 100%); flex: 0 1 240px; min-width: 160px; }
        .ts-field-grow { flex: 1 1 auto; min-width: 0; }
        .ts-s-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            height: 26px;
            padding: 0 9px;
            border-radius: 4px;
            border: 1px solid var(--ts-rule, #2C3741);
            background-color: var(--ts-bg-surface, #10161B);
            color: var(--ts-ink-primary, #E7EDF3);
            font-size: 11.5px;
            font-weight: 500;
            line-height: 1;
            cursor: pointer;
            white-space: nowrap;
            flex: 0 0 auto;
            transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
        }
        .ts-s-btn:hover {
            background-color: var(--ts-bg-elevated, #151C23);
            border-color: var(--ts-input-border, #6B7B89);
        }
        .ts-s-btn-ghost {
            background-color: transparent;
            border-color: transparent;
            color: var(--ts-ink-secondary, #9AA8B5);
        }
        .ts-s-btn-ghost:hover {
            background-color: color-mix(in srgb, var(--ts-ink-primary, #E7EDF3) 7%, transparent);
            border-color: transparent;
            color: var(--ts-ink-primary, #E7EDF3);
        }
        .ts-s-btn-primary {
            background-color: var(--ts-btn-primary-bg, #162736);
            border-color: color-mix(in srgb, var(--ts-state-run, #75CDF2) 56%, var(--ts-rule, #2C3741));
            color: var(--ts-btn-primary-ink, #E7EDF3);
        }
        .ts-s-btn-primary:hover {
            background-color: var(--ts-btn-primary-hover, #1D354A);
            border-color: var(--ts-focus, #8AC7F5);
        }
        .ts-s-btn-danger {
            background-color: var(--ts-btn-danger-bg, #2A1617);
            border-color: color-mix(in srgb, var(--ts-state-err, #FF827B) 75%, var(--ts-rule, #2C3741));
            color: var(--ts-state-err, #FF827B);
        }
        .ts-s-btn-danger:hover {
            background-color: var(--ts-btn-danger-hover, #381C1E);
            border-color: var(--ts-state-err, #FF827B);
        }
        .ts-s-btn-quiet-danger {
            background-color: transparent;
            border-color: transparent;
            color: var(--ts-ink-muted, #6C7B88);
        }
        .ts-s-btn-quiet-danger:hover,
        .ts-s-btn-quiet-danger:focus-visible {
            background-color: var(--ts-btn-danger-bg, #2A1617);
            border-color: color-mix(in srgb, var(--ts-state-err, #FF827B) 68%, var(--ts-rule, #2C3741));
            color: var(--ts-state-err, #FF827B);
        }
        .ts-s-btn-warn {
            background-color: var(--ts-btn-warn-bg, #2A2112);
            border-color: color-mix(in srgb, var(--ts-state-wait, #F4BA59) 72%, var(--ts-rule, #2C3741));
            color: var(--ts-state-wait, #F4BA59);
        }
        .ts-s-btn-warn:hover {
            background-color: var(--ts-btn-warn-hover, #362A16);
            border-color: var(--ts-state-wait, #F4BA59);
        }
        .ts-s-btn:disabled {
            opacity: 0.45;
            cursor: default;
        }
        .ts-sec4-desc {
            padding: 8px 0 6px;
        }
        .ts-client-table {
            display: flex;
            flex-direction: column;
        }
        .ts-client-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px 12px;
            flex-wrap: wrap;
            padding: 8px 0;
            border-bottom: 1px solid var(--ts-rule-subtle, #1C252D);
        }
        .ts-client-row.is-undetected {
            opacity: 0.68;
        }
        .ts-client-info {
            flex: 1 1 220px;
            min-width: 0;
            display: flex;
            flex-direction: column;
            gap: 2px;
        }
        .ts-client-title-line {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;
        }
        .ts-client-tag {
            font-size: 10px;
            font-weight: 600;
            line-height: 1.2;
            padding: 1px 6px;
            border-radius: 4px;
            border: 1px solid var(--ts-rule, #2C3741);
            color: var(--ts-ink-muted, #6C7B88);
            white-space: nowrap;
            flex: 0 0 auto;
        }
        .ts-client-tag.is-detected {
            border-color: color-mix(in srgb, var(--ts-state-run, #75CDF2) 55%, var(--ts-rule, #2C3741));
            background-color: color-mix(in srgb, var(--ts-state-run, #75CDF2) 10%, transparent);
            color: var(--ts-state-run, #75CDF2);
        }
        .ts-client-state {
            font-size: 11.5px;
            font-weight: 600;
            color: var(--ts-ink-muted, #6C7B88);
            white-space: nowrap;
            flex: 0 0 auto;
        }
        .ts-client-state.is-installed { color: var(--ts-state-ok, #76C9A1); }
        .ts-client-state.is-outdated { color: var(--ts-state-wait, #F4BA59); }
        .ts-client-state.is-err { color: var(--ts-state-err, #FF827B); }
        .ts-client-path {
            font-size: 11.5px;
            color: var(--ts-ink-secondary, #9AA8B5);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .ts-client-err {
            font-size: 11.5px;
            color: var(--ts-state-err, #FF827B);
        }
        .ts-client-warn {
            font-size: 11.5px;
            color: var(--ts-state-wait, #F4BA59);
        }
        .ts-manual-wrap {
            margin-top: 12px;
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            gap: 10px;
        }
        .ts-manual-body {
            width: 100%;
        }
        .ts-s-btn.is-copied {
            background-color: var(--ts-bg-surface, #10161B);
            background-image: none;
            border-color: var(--ts-state-ok, #76C9A1);
            color: var(--ts-state-ok, #76C9A1);
        }
        .ts-add-row {
            display: flex;
            gap: 8px;
            padding: 12px 0;
            border-bottom: 1px solid var(--ts-rule-subtle, #1C252D);
        }
        .ts-space-table {
            display: flex;
            flex-direction: column;
        }
        .ts-space-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            min-height: 36px;
            border-bottom: 1px solid var(--ts-rule-subtle, #1C252D);
        }
        .ts-space-left {
            display: flex;
            align-items: center;
            gap: 10px;
            min-width: 0;
        }
        .ts-color-bar {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            flex: 0 0 8px;
        }
        .ts-space-name {
            font-size: 13px;
            font-weight: 500;
            color: var(--ts-ink-primary, #E7EDF3);
        }
        .ts-space-id {
            font-size: 11.5px;
            color: var(--ts-ink-muted, #6C7B88);
        }
        .ts-snippet-tabs {
            display: inline-flex;
            flex-wrap: wrap;
            gap: 2px;
            padding: 2px;
            max-width: 100%;
            border: 1px solid var(--ts-rule, #2C3741);
            border-radius: 6px;
            background-color: var(--ts-bg-deep, #070B0E);
            box-sizing: border-box;
        }
        .ts-tab-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            height: 24px;
            padding: 0 10px;
            border: none;
            border-radius: 4px;
            background: transparent;
            color: var(--ts-ink-secondary, #9AA8B5);
            font-size: 12px;
            font-weight: 500;
            line-height: 1;
            white-space: nowrap;
            flex: 0 0 auto;
            cursor: pointer;
            transition: background-color 120ms ease, color 120ms ease;
        }
        .ts-tab-btn:hover {
            background-color: var(--ts-bg-surface, #10161B);
            color: var(--ts-ink-primary, #E7EDF3);
        }
        .ts-tab-btn.is-active {
            background-color: var(--ts-bg-elevated, #151C23);
            color: var(--ts-ink-primary, #E7EDF3);
            box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ts-state-run, #75CDF2) 55%, var(--ts-rule, #2C3741));
        }
        .ts-snippet-box {
            margin-top: 10px;
            border-radius: 6px;
            overflow: hidden;
            border: 1px solid var(--ts-rule, #2C3741);
            background-color: var(--ts-bg-deep, #070B0E);
        }
        .ts-snippet-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 7px 10px;
            border-bottom: 1px solid var(--ts-rule-subtle, #1C252D);
            background-color: var(--ts-bg-surface, #10161B);
        }
        .ts-code {
            margin: 0;
            padding: 12px;
            color: var(--ts-ink-primary, #E7EDF3);
            font-size: 12px;
            line-height: 1.5;
            white-space: pre-wrap;
            word-break: break-all;
        }
        .ts-seg-btn {
            height: 24px;
            padding: 0 8px;
            border: none;
            border-radius: 4px;
            background: transparent;
            color: var(--ts-ink-secondary, #9AA8B5);
            font-size: 11.5px;
            font-weight: 500;
            white-space: nowrap;
            cursor: pointer;
        }
        .ts-seg-btn:hover {
            color: var(--ts-ink-primary, #E7EDF3);
        }
        .ts-seg-btn.is-active {
            background-color: var(--ts-bg-elevated, #151C23);
            color: var(--ts-ink-primary, #E7EDF3);
            box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ts-state-run, #75CDF2) 52%, var(--ts-rule, #2C3741));
        }
        .ts-field-days {
            width: 58px;
        }
        .ts-history-box {
            margin-top: 12px;
            border: 1px solid var(--ts-rule, #2C3741);
            border-radius: 7px;
            background-color: var(--ts-bg-surface, #10161B);
            overflow: hidden;
        }
        .ts-history-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px 12px;
            flex-wrap: wrap;
            padding: 9px 12px;
            border-bottom: 1px solid var(--ts-rule, #2C3741);
            background-color: var(--ts-bg-elevated, #151C23);
        }
        .ts-history-select {
            max-width: 190px;
        }
        .ts-history-search {
            width: 210px;
            max-width: 100%;
        }
        .ts-history-empty {
            padding: 20px 12px;
            text-align: center;
            font-size: 12px;
            color: var(--ts-ink-muted, #6C7B88);
        }
        .ts-history-list {
            --ts-scrollbar-thumb: color-mix(in srgb, var(--ts-ink-muted, #6C7B88) 72%, var(--ts-rule, #2C3741));
            --ts-scrollbar-track: transparent;
            max-height: 320px;
            overflow-y: auto;
            overflow-x: hidden;
            overscroll-behavior: contain;
            scrollbar-gutter: stable;
            scrollbar-width: thin;
            scrollbar-color: var(--ts-scrollbar-thumb) var(--ts-scrollbar-track);
            display: flex;
            flex-direction: column;
        }
        @supports not (scrollbar-color: auto) {
            .ts-history-list {
                scrollbar-width: auto;
            }
            .ts-history-list::-webkit-scrollbar {
                width: 7px;
                height: 7px;
            }
            .ts-history-list::-webkit-scrollbar-track {
                background: var(--ts-scrollbar-track);
            }
            .ts-history-list::-webkit-scrollbar-thumb {
                background: var(--ts-scrollbar-thumb);
                border-radius: 999px;
            }
            .ts-history-list::-webkit-scrollbar-thumb:hover {
                background: var(--ts-ink-secondary, #9AA8B5);
            }
        }
        .ts-history-item {
            flex: 0 0 auto;
            border-bottom: 1px solid var(--ts-rule-subtle, #1C252D);
        }
        .ts-history-item.is-err {
            background-color: color-mix(in srgb, var(--ts-state-err, #FF827B) 7%, transparent);
        }
        .ts-history-item:last-child {
            border-bottom: none;
        }
        .ts-history-row {
            width: 100%;
            display: flex;
            flex-direction: column;
            gap: 4px;
            min-height: 44px;
            padding: 8px 12px;
            border: none;
            background: transparent;
            color: var(--ts-ink-primary, #E7EDF3);
            font-size: 11.5px;
            text-align: left;
            cursor: pointer;
            box-sizing: border-box;
        }
        .ts-history-row:hover {
            background-color: var(--ts-bg-elevated, #151C23);
        }
        .ts-history-row-top {
            display: flex;
            align-items: center;
            gap: 7px;
            width: 100%;
            min-width: 0;
        }
        .ts-history-time,
        .ts-history-dur {
            color: var(--ts-ink-muted, #6C7B88);
            white-space: nowrap;
            flex: 0 0 auto;
        }
        .ts-history-dur {
            margin-left: auto;
        }
        .ts-history-space,
        .ts-history-tool {
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            min-width: 0;
            flex: 0 1 auto;
        }
        .ts-history-space {
            color: var(--ts-ink-secondary, #9AA8B5);
        }
        .ts-history-tool {
            color: var(--ts-ink-muted, #6C7B88);
            font-size: 11px;
        }
        .ts-history-summary {
            width: 100%;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            font-size: 12px;
            color: var(--ts-ink-primary, #E7EDF3);
        }
        .ts-history-badge {
            display: inline-flex;
            align-items: center;
            height: 17px;
            padding: 0 5px;
            border-radius: 4px;
            border: 1px solid var(--ts-rule-subtle, #1C252D);
            font-size: 10px;
            font-weight: 600;
            line-height: 1;
            white-space: nowrap;
            flex: 0 0 auto;
        }
        .ts-history-badge.is-ok { display: none; }
        .ts-history-badge.is-err { color: var(--ts-state-err, #FF827B); border-color: color-mix(in srgb, var(--ts-state-err, #FF827B) 45%, var(--ts-rule, #2C3741)); background-color: color-mix(in srgb, var(--ts-state-err, #FF827B) 10%, transparent); }
        .ts-history-badge.is-warn { color: var(--ts-state-wait, #F4BA59); border-color: color-mix(in srgb, var(--ts-state-wait, #F4BA59) 42%, var(--ts-rule, #2C3741)); }
        .ts-history-badge.is-run { color: var(--ts-state-run, #75CDF2); border-color: color-mix(in srgb, var(--ts-state-run, #75CDF2) 42%, var(--ts-rule, #2C3741)); }
        .ts-history-detail {
            padding: 8px 12px 10px;
            border-top: 1px solid var(--ts-rule-subtle, #1C252D);
            background-color: var(--ts-bg-deep, #070B0E);
            display: flex;
            flex-direction: column;
            gap: 6px;
        }
        .ts-history-meta {
            font-size: 11px;
            color: var(--ts-ink-secondary, #9AA8B5);
        }
        .ts-history-code-wrap {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        .ts-history-code-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 10.5px;
            color: var(--ts-ink-muted, #6C7B88);
        }
        .ts-history-copy-btn {
            display: inline-flex;
            align-items: center;
            height: 19px;
            padding: 0 6px;
            border-radius: 4px;
            border: 1px solid var(--ts-rule, #2C3741);
            background-color: var(--ts-bg-surface, #10161B);
            color: var(--ts-ink-secondary, #9AA8B5);
            font-size: 10px;
            line-height: 1;
            white-space: nowrap;
            cursor: pointer;
        }
        .ts-history-copy-btn:hover {
            color: var(--ts-ink-primary, #E7EDF3);
            border-color: var(--ts-input-border, #6B7B89);
        }
        .ts-history-pre {
            margin: 0;
            padding: 7px 9px;
            border-radius: 4px;
            border: 1px solid var(--ts-rule-subtle, #1C252D);
            background-color: var(--ts-bg-canvas, #0B1014);
            color: var(--ts-ink-primary, #E7EDF3);
            font-size: 11px;
            line-height: 1.45;
            max-height: 140px;
            overflow: auto;
            overscroll-behavior: contain;
            white-space: pre-wrap;
            word-break: break-all;
        }
    `],
})
export class TabbySpaceSettingsTabComponent implements OnInit, OnDestroy {
    readonly defaultSpaceId = DEFAULT_USER_SPACE_ID
    readonly defaultMcpPort = DEFAULT_MCP_PORT
    readonly retentionPresets = [1, 7, 14, 30] as const
    cfg: TabbySpaceConfig
    mcpStatus: McpServerStatus
    userSpaces: SpaceRecord[] = []
    newSpaceName = ''
    portDraft = ''
    portDirty = false
    portError: string | null = null
    retentionDraft = String(DEFAULT_ACTIVITY_RETENTION_DAYS)
    retentionDirty = false
    retentionError: string | null = null
    clearLogsConfirming = false
    activityStats: ActivityLogStats
    historySpaces: ActivitySpaceSummary[] = []
    historyEntries: ActivityLogEntry[] = []
    historySpaceFilter = ''
    historySearch = ''
    expandedHistoryId: string | null = null
    activeSnippet: ClientSnippetTab = 'claude'
    copied = false
    endpointCopied = false
    aiBatchSynced = false
    activeSchemeName = ''
    activeThemePreview: ResolvedThemePalette['preview'] | null = null
    localeEditorOpen = false
    customLocaleDraft = ''
    customLocaleError: string | null = null
    mcpClients: McpClientStatus[] = []
    legacyPluginInstalled = false
    manualSnippetsOpen = false
    advancedOpen = false

    private readonly subs = new Subscription()
    private unsubMcp: (() => void) | null = null
    private unsubSpace: (() => void) | null = null
    private unsubActivityLog: (() => void) | null = null
    private copyResetTimer: ReturnType<typeof setTimeout> | null = null
    private endpointCopyResetTimer: ReturnType<typeof setTimeout> | null = null
    private aiBatchResetTimer: ReturnType<typeof setTimeout> | null = null

    constructor (
        private readonly bridge: TabbySpaceBridge,
        private readonly notifications: NotificationsService,
        private readonly zone: NgZone,
    ) {
        this.cfg = this.bridge.getConfig()
        this.portDraft = String(this.cfg.mcpPort)
        this.retentionDraft = String(this.cfg.activityRetentionDays)
        this.customLocaleDraft = this.cfg.customLocaleJson
        this.advancedOpen = Boolean(this.cfg.mcpEnableLegacySse || this.cfg.mcpAuthToken.trim().length > 0)
        this.mcpStatus = this.bridge.mcpServer.getStatus()
        this.activityStats = this.bridge.getActivityLogStats()
        this.refreshThemeSummary()
    }

    ngOnInit (): void {
        this.refreshSpaces()
        this.refreshThemeSummary()
        this.refreshMcpClients()
        this.refreshActivityHistory()
        this.unsubMcp = this.bridge.mcpServer.subscribeStatus(status => {
            this.zone.run(() => {
                this.mcpStatus = status
            })
        })
        this.unsubSpace = this.bridge.spaceManager.subscribe(() => {
            this.zone.run(() => {
                this.refreshSpaces()
                this.refreshActivityHistory()
            })
        })
        this.unsubActivityLog = this.bridge.activityLog.subscribe(() => {
            this.zone.run(() => {
                this.refreshActivityHistory()
            })
        })
        this.subs.add(this.bridge.config.changed$.subscribe(() => {
            this.zone.run(() => {
                this.cfg = this.bridge.getConfig()
                if (!this.portDirty) {
                    this.portDraft = String(this.cfg.mcpPort)
                }
                if (!this.retentionDirty) {
                    this.retentionDraft = String(this.cfg.activityRetentionDays)
                }
                if (!this.localeEditorOpen) {
                    this.customLocaleDraft = this.cfg.customLocaleJson
                }
                this.refreshThemeSummary()
                this.refreshMcpClients()
                this.refreshActivityHistory()
            })
        }))
        if (this.bridge.themes?.themeChanged$) {
            this.subs.add(this.bridge.themes.themeChanged$.subscribe(() => {
                queueMicrotask(() => this.zone.run(() => this.refreshThemeSummary()))
            }))
        }
        if (this.bridge.locale?.localeChanged$) {
            this.subs.add(this.bridge.locale.localeChanged$.subscribe(() => {
                this.zone.run(() => this.refreshThemeSummary())
            }))
        }
    }

    ngOnDestroy (): void {
        this.subs.unsubscribe()
        this.unsubMcp?.()
        this.unsubSpace?.()
        this.unsubActivityLog?.()
        if (this.copyResetTimer) {
            clearTimeout(this.copyResetTimer)
            this.copyResetTimer = null
        }
        if (this.endpointCopyResetTimer) {
            clearTimeout(this.endpointCopyResetTimer)
            this.endpointCopyResetTimer = null
        }
        if (this.aiBatchResetTimer) {
            clearTimeout(this.aiBatchResetTimer)
            this.aiBatchResetTimer = null
        }
    }

    t (key: MessageKey, vars?: Record<string, string | number>): string {
        return this.bridge.t(key, vars)
    }

    get statusLabel (): string {
        switch (this.mcpStatus.state) {
            case 'running': return this.t('mcp.running')
            case 'port_in_use': return this.t('mcp.portInUse')
            case 'error': return this.t('common.error')
            default: return this.t('common.stopped')
        }
    }

    get statusClass (): Record<string, boolean> {
        return {
            'is-live': this.mcpStatus.state === 'running',
            'is-warn': this.mcpStatus.state === 'port_in_use',
            'is-err': this.mcpStatus.state === 'error',
        }
    }

    get customPatchStatusLabel (): string {
        const parsed = this.bridge.getCustomLocalePatch()
        if (parsed.error) {
            return parsed.error
        }
        return parsed.count > 0
            ? this.t('settings.patchApplied', { count: parsed.count })
            : this.t('settings.patchNone')
    }

    get detectedClientCount (): number {
        return this.mcpClients.filter(c => c.detected).length
    }

    get pendingDetectedCount (): number {
        return this.mcpClients.filter(c => c.detected && c.state !== 'installed').length
    }

    get batchRegisterButtonLabel (): string {
        if (this.aiBatchSynced) {
            return this.t('mcp.registerAiDone')
        }
        if (this.pendingDetectedCount > 0) {
            return this.t('settings.installAllDetected', { count: this.pendingDetectedCount })
        }
        return this.detectedClientCount > 0
            ? this.t('settings.reRegisterAllDetected')
            : this.t('mcp.registerAiBtn')
    }

    get primaryEndpointUrl (): string {
        return this.mcpStatus.state === 'running'
            ? this.mcpStatus.mcpUrl
            : `http://127.0.0.1:${this.cfg.mcpPort}/space`
    }

    get legacySseEndpointUrl (): string {
        return (this.mcpStatus.state === 'running' && this.mcpStatus.sseUrl)
            ? this.mcpStatus.sseUrl
            : `http://127.0.0.1:${this.cfg.mcpPort}/sse`
    }

    async copyEndpointUrl (): Promise<void> {
        try {
            await navigator.clipboard.writeText(this.primaryEndpointUrl)
            this.endpointCopied = true
            if (this.endpointCopyResetTimer) {
                clearTimeout(this.endpointCopyResetTimer)
            }
            this.endpointCopyResetTimer = setTimeout(() => {
                this.zone.run(() => {
                    this.endpointCopied = false
                })
            }, 1800)
            this.notifications.notice(this.t('settings.copySuccess'))
        } catch {
            this.notifications.error(this.t('settings.copyFailed'))
        }
    }

    get activeSnippetLabel (): string {
        if (this.activeSnippet === 'claude') {
            return this.t('settings.snippetClaude')
        }
        if (this.activeSnippet === 'codex') {
            return this.t('settings.snippetCodex')
        }
        if (this.activeSnippet === 'agy') {
            return this.t('settings.snippetAgy')
        }
        return this.t('settings.snippetJson')
    }

    get activeSnippetText (): string {
        const url = `http://127.0.0.1:${this.cfg.mcpPort}/space`
        if (this.activeSnippet === 'claude') {
            return this.cfg.mcpAuthToken.trim()
                ? `claude mcp add --scope user --transport http tabby-space ${url} --header "Authorization: Bearer <YOUR_TOKEN>"`
                : `claude mcp add --scope user --transport http tabby-space ${url}`
        }
        if (this.activeSnippet === 'codex') {
            return `codex mcp add tabby-space --url ${url}`
        }
        if (this.activeSnippet === 'agy') {
            return this.cfg.mcpAuthToken.trim()
                ? `agy mcp add --header "Authorization: Bearer <YOUR_TOKEN>" tabby-space ${url}`
                : `agy mcp add tabby-space ${url}`
        }
        const entry: Record<string, unknown> = { type: 'http', url }
        if (this.cfg.mcpAuthToken.trim()) {
            entry.headers = { Authorization: 'Bearer <YOUR_TOKEN>' }
        }
        return JSON.stringify({ mcpServers: { 'tabby-space': entry } }, null, 2)
    }

    refreshMcpClients (): void {
        this.mcpClients = this.bridge.inspectAiClients()
        this.legacyPluginInstalled = this.bridge.inspectLegacyPluginConflict().installed
    }

    clientStateLabel (client: McpClientStatus): string {
        if (client.state === 'installed') return this.t('settings.clientInstalled')
        if (client.state === 'outdated') return this.t('settings.clientOutdated')
        if (client.state === 'error') return this.t('common.error')
        return this.t('settings.clientNotInstalled')
    }

    clientStateClass (client: McpClientStatus): Record<string, boolean> {
        return {
            'is-installed': client.state === 'installed',
            'is-outdated': client.state === 'outdated',
            'is-err': client.state === 'error',
        }
    }

    installOneClient (client: McpClientStatus): void {
        this.runClientInstall(client.id, client.name)
    }

    removeOneClient (client: McpClientStatus): void {
        try {
            uninstallMcpClient(client.id, { port: this.cfg.mcpPort, authToken: this.cfg.mcpAuthToken })
            this.refreshMcpClients()
            this.notifications.notice(this.t('settings.clientRemovedNotice', { name: client.name }))
        } catch (err) {
            this.notifications.error(this.t('settings.clientInstallFailed', {
                name: client.name,
                error: (err as Error).message,
            }))
        }
    }

    cleanLegacyConflict (client: McpClientStatus): void {
        try {
            const res = removeLegacyMcpConflicts(client.id, { port: this.cfg.mcpPort, authToken: this.cfg.mcpAuthToken })
            this.refreshMcpClients()
            if (res.removed.length > 0) {
                this.notifications.notice(this.t('settings.clientConflictCleanedNotice', {
                    name: client.name,
                    count: res.removed.length,
                }))
            }
        } catch (err) {
            this.notifications.error(this.t('settings.clientInstallFailed', {
                name: client.name,
                error: (err as Error).message,
            }))
        }
    }

    registerAllAiClients (): void {
        const result = this.bridge.registerAllDetectedAiClients()
        this.refreshMcpClients()
        if (result.installed.length > 0 && result.failed.length === 0) {
            this.aiBatchSynced = true
            if (this.aiBatchResetTimer) {
                clearTimeout(this.aiBatchResetTimer)
            }
            this.aiBatchResetTimer = setTimeout(() => {
                this.zone.run(() => {
                    this.aiBatchSynced = false
                })
            }, 1800)
        }
    }

    installAllDetected (): void {
        this.registerAllAiClients()
    }

    private runClientInstall (clientId: McpClientId, clientName: string): void {
        try {
            installMcpClient(clientId, { port: this.cfg.mcpPort, authToken: this.cfg.mcpAuthToken })
            this.refreshMcpClients()
            this.notifications.notice(this.t('settings.clientInstalledNotice', { name: clientName }))
        } catch (err) {
            this.notifications.error(this.t('settings.clientInstallFailed', {
                name: clientName,
                error: (err as Error).message,
            }))
        }
    }

    selectSnippet (tab: ClientSnippetTab): void {
        this.activeSnippet = tab
        this.copied = false
    }

    get portChanged (): boolean {
        return this.portDraft.trim() !== String(this.cfg.mcpPort)
    }

    get canResetPort (): boolean {
        return this.cfg.mcpPort !== this.defaultMcpPort || this.portDraft.trim() !== String(this.defaultMcpPort)
    }

    onPortInput (): void {
        this.portDirty = true
        this.portError = null
    }

    async applyPort (): Promise<void> {
        const parsed = parseMcpPort(this.portDraft)
        if (parsed === null) {
            this.portError = this.t('settings.mcpPortInvalid')
            return
        }
        this.portError = null
        this.portDirty = false
        this.portDraft = String(parsed)
        this.cfg.mcpPort = parsed
        this.bridge.updateConfig({ mcpPort: parsed }, false)
        this.refreshMcpClients()
        const status = await this.bridge.reconcileMcpServer(true)
        this.zone.run(() => {
            this.mcpStatus = status
            this.refreshMcpClients()
            if (status.state === 'running') {
                this.notifications.notice(this.t('settings.mcpPortApplied', { port: status.port }))
            } else if (status.state === 'port_in_use' || status.state === 'error') {
                this.notifications.error(status.error ?? this.t('mcp.serverError'))
            }
        })
    }

    async resetPort (): Promise<void> {
        this.portDraft = String(this.defaultMcpPort)
        await this.applyPort()
    }

    setBoolean (
        key: 'syncColorScheme' | 'promptOnSpaceCreate' | 'persistSpacesOnExit',
        value: boolean,
    ): void {
        this.cfg[key] = value
        this.save(false)
    }

    save (restartServer: boolean): void {
        const mode: ApprovalMode = this.cfg.approvalMode === 'approve' ? 'approve' : 'auto'
        this.cfg.approvalMode = mode
        this.bridge.updateConfig({ ...this.cfg }, restartServer)
        this.refreshThemeSummary()
        this.refreshMcpClients()
    }

    async restartServer (): Promise<void> {
        if (this.portChanged) {
            await this.applyPort()
            return
        }
        await this.bridge.reconcileMcpServer(true)
    }

    addUserSpace (): void {
        const name = this.newSpaceName.trim()
        if (!name) {
            this.bridge.spaceManager.createAutoUserSpace()
            this.bridge.persistUserSpaces()
            return
        }
        const color = SPACE_COLOR_PALETTE[this.userSpaces.length % SPACE_COLOR_PALETTE.length]
        this.bridge.spaceManager.createUserSpace(name, { color })
        this.bridge.persistUserSpaces()
        this.newSpaceName = ''
    }

    removeUserSpace (spaceId: string): void {
        this.bridge.deleteUserSpaceAndSwitch(spaceId)
    }

    applyCustomLocale (): void {
        const parsed = parseCustomLocalePatch(this.customLocaleDraft)
        if (parsed.error) {
            this.customLocaleError = parsed.error
            return
        }
        this.customLocaleError = null
        this.cfg.customLocaleJson = this.customLocaleDraft.trim()
        this.bridge.updateConfig({ customLocaleJson: this.cfg.customLocaleJson }, false)
        this.notifications.notice(this.t('settings.patchSavedNotice'))
    }

    resetCustomLocale (): void {
        this.customLocaleDraft = ''
        this.customLocaleError = null
        this.cfg.customLocaleJson = ''
        this.bridge.updateConfig({ customLocaleJson: '' }, false)
        this.notifications.notice(this.t('settings.patchResetNotice'))
    }

    async copyLocaleTemplate (): Promise<void> {
        try {
            await navigator.clipboard.writeText(exportLocaleTemplate(this.bridge.getResolvedLanguage()))
            this.notifications.notice(this.t('settings.templateCopied'))
        } catch {
            this.notifications.error(this.t('settings.copyFailed'))
        }
    }

    importLocaleFile (ev: Event): void {
        const input = ev.target as HTMLInputElement | null
        const file = input?.files?.[0]
        if (!file) {
            return
        }
        const reader = new FileReader()
        reader.onload = () => {
            this.zone.run(() => {
                const raw = typeof reader.result === 'string' ? reader.result : ''
                this.customLocaleDraft = raw
                this.localeEditorOpen = true
                this.applyCustomLocale()
            })
        }
        reader.readAsText(file, 'utf8')
        input.value = ''
    }

    async copyActiveSnippet (): Promise<void> {
        try {
            await navigator.clipboard.writeText(this.activeSnippetText)
            this.copied = true
            if (this.copyResetTimer) {
                clearTimeout(this.copyResetTimer)
            }
            this.copyResetTimer = setTimeout(() => {
                this.zone.run(() => {
                    this.copied = false
                })
            }, 1800)
            this.notifications.notice(this.t('settings.copySuccess'))
        } catch {
            this.notifications.error(this.t('settings.copyFailed'))
        }
    }

    private refreshSpaces (): void {
        this.userSpaces = this.bridge.spaceManager.listSpaces().filter(s => s.kind === 'user')
    }

    private refreshThemeSummary (): void {
        const palette = this.bridge.getActiveThemePalette()
        this.activeSchemeName = palette?.schemeName ?? this.bridge.getActiveColorSchemeName()
        this.activeThemePreview = palette?.preview ?? null
    }

    get retentionChanged (): boolean {
        return this.retentionDraft.trim() !== String(this.cfg.activityRetentionDays)
    }

    get activityStatsText (): string {
        return this.t('settings.activityStatsSummary', {
            spaces: this.activityStats.spaceCount,
            count: this.activityStats.totalEntries,
            size: formatBytesCompact(this.activityStats.fileSizeBytes) || '0 B',
        })
    }

    setRetentionPreset (days: number): void {
        this.retentionError = null
        this.retentionDirty = false
        this.retentionDraft = String(days)
        this.cfg.activityRetentionDays = days
        this.bridge.updateConfig({ activityRetentionDays: days }, false)
        this.refreshActivityHistory()
        this.notifications.notice(this.t('settings.retentionApplied', { days }))
    }

    applyRetention (): void {
        const parsed = parseRetentionDays(this.retentionDraft)
        if (parsed === null) {
            this.retentionError = this.t('settings.retentionCustomInvalid')
            return
        }
        this.setRetentionPreset(parsed)
    }

    async copyActivityLogPath (): Promise<void> {
        if (!this.activityStats.filePath) {
            return
        }
        try {
            await navigator.clipboard.writeText(this.activityStats.filePath)
            this.notifications.notice(this.t('settings.copySuccess'))
        } catch {
            this.notifications.error(this.t('settings.copyFailed'))
        }
    }

    pruneActivityLogs (): void {
        const { removed } = this.bridge.pruneActivityLog()
        this.refreshActivityHistory()
        this.notifications.notice(this.t('settings.pruneDoneNotice', { count: removed }))
    }

    confirmClearActivityLogs (): void {
        const { removed } = this.bridge.clearActivityLog()
        this.clearLogsConfirming = false
        this.expandedHistoryId = null
        this.refreshActivityHistory()
        this.notifications.notice(this.t('settings.clearLogsDoneNotice', { count: removed }))
    }

    refreshActivityHistory (): void {
        const liveIds = new Set(this.bridge.spaceManager.listSpaces().map(s => s.id))
        this.activityStats = this.bridge.getActivityLogStats()
        this.historySpaces = this.bridge.activityLog.listSpaceSummaries(liveIds)
        if (this.historySpaceFilter && !this.historySpaces.some(s => s.spaceId === this.historySpaceFilter)) {
            this.historySpaceFilter = ''
        }
        this.historyEntries = this.bridge.activityLog.query({
            spaceId: this.historySpaceFilter || undefined,
            search: this.historySearch,
            limit: 50,
        })
    }

    toggleHistoryEntry (id: string): void {
        this.expandedHistoryId = this.expandedHistoryId === id ? null : id
    }

    formatEntryTime (ts: number): string {
        return `${formatDateKey(ts).slice(5)} ${formatClockTime(ts)}`
    }

    formatEntrySpace (entry: ActivityLogEntry): string {
        const live = this.bridge.spaceManager.getSpace(entry.spaceId)
        return live ? entry.spaceName : `${entry.spaceName} [${this.t('timeline.spaceClosedTag')}]`
    }

    formatEntryDuration (ms: number | null): string {
        return formatDurationCompact(ms)
    }

    formatEntryStatus (entry: ActivityLogEntry): string {
        return getStatusBadgeLabel(entry, this.bridge.t.bind(this.bridge))
    }

    isHistoryError (entry: ActivityLogEntry): boolean {
        return entry.status === 'error'
            || (entry.actionKind === 'exec' && entry.exitCode !== null && entry.exitCode !== 0)
    }

    async copyHistoryText (text: string): Promise<void> {
        try {
            await navigator.clipboard.writeText(text)
            this.notifications.notice(this.t('settings.copySuccess'))
        } catch {
            this.notifications.error(this.t('settings.copyFailed'))
        }
    }

    entryStatusClass (entry: ActivityLogEntry): Record<string, boolean> {
        const isErr = this.isHistoryError(entry)
        return {
            'is-ok': !isErr && entry.status === 'ok',
            'is-run': entry.status === 'running',
            'is-warn': entry.status === 'timeout' || entry.status === 'denied',
            'is-err': isErr,
        }
    }
}
