import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')
const auditDir = path.join(projectRoot, 'dist', '.audit')
const shotsDir = path.join(auditDir, 'shots')
const saveShots = process.argv.includes('--screenshots')

const require = createRequire(path.join(projectRoot, 'package.json'))
const webpack = require('webpack')

const AUDIT_CASES = [
    { name: 'settings-460', screen: 'settings', width: 460, height: 900 },
    { name: 'settings-580', screen: 'settings', width: 580, height: 900 },
    { name: 'settings-680', screen: 'settings', width: 680, height: 900 },
    { name: 'settings-820', screen: 'settings', width: 820, height: 900 },
    { name: 'home-620', screen: 'home', width: 620, height: 600, openMenu: true },
    { name: 'home-720', screen: 'home', width: 720, height: 600, openMenu: true },
    { name: 'home-920', screen: 'home', width: 920, height: 640, openMenu: true },
    { name: 'home-grouped-620', screen: 'home-grouped', width: 620, height: 600 },
    { name: 'home-grouped-920', screen: 'home-grouped', width: 920, height: 640 },
    { name: 'overview-680', screen: 'overview', width: 680, height: 640, openMenu: true },
    { name: 'overview-760', screen: 'overview', width: 760, height: 640, openMenu: true },
    { name: 'overview-1040', screen: 'overview', width: 1040, height: 680, openMenu: true },
    { name: 'agent-delegated-680', screen: 'agent-delegated', width: 680, height: 520 },
    { name: 'agent-delegated-760', screen: 'agent-delegated', width: 760, height: 520 },
    { name: 'agent-delegated-980', screen: 'agent-delegated', width: 980, height: 520 },
    { name: 'agent-busy-760', screen: 'agent-busy', width: 760, height: 520 },
    { name: 'agent-standby-760', screen: 'agent-standby', width: 760, height: 520 },
    { name: 'agent-hud-680', screen: 'agent-hud', width: 680, height: 520 },
    { name: 'agent-hud-760', screen: 'agent-hud', width: 760, height: 520 },
    { name: 'agent-timeline-760', screen: 'agent-timeline', width: 760, height: 560 },
    { name: 'agent-timeline-flat-760', screen: 'agent-timeline-flat', width: 760, height: 560 },
    { name: 'agent-timeline-1440', screen: 'agent-timeline', width: 1440, height: 760 },
    { name: 'overview-timeline-760', screen: 'overview-timeline', width: 760, height: 640 },
    { name: 'overview-1440', screen: 'overview', width: 1440, height: 760, openMenu: true },
    { name: 'agent-dracula-760', screen: 'agent-busy', width: 760, height: 520, theme: 'dracula' },
    { name: 'agent-gruvbox-760', screen: 'agent-busy', width: 760, height: 520, theme: 'gruvbox' },
    { name: 'agent-solarized-light-760', screen: 'agent-busy', width: 760, height: 520, theme: 'solarized-light' },
    { name: 'modal-500', screen: 'modal', width: 500, height: 520 },
    { name: 'modal-680', screen: 'modal', width: 680, height: 520 },
]

function extractSettingsCss () {
    const src = fs.readFileSync(path.join(projectRoot, 'src/ui/settingsTab.component.ts'), 'utf8')
    const match = src.match(/styles:\s*\[\`([\s\S]*?)\`\],/)
    if (!match) {
        throw new Error('Could not extract Angular component styles from src/ui/settingsTab.component.ts')
    }
    return match[1]
}

function buildClientRowsSnippet () {
    return `
function escapeHtml (str: string): string {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function renderClientRowsHtml (t: (k: MessageKey, v?: Record<string, string | number>) => string): string {
    const clients = [
        { name: 'Claude Code', detected: true, state: 'installed', path: '~/.claude.json', conflicts: ['tabby-mcp'] },
        { name: 'Codex CLI', detected: true, state: 'outdated', path: '~/.codex/config.toml', conflicts: [] },
        { name: 'Antigravity (agy)', detected: true, state: 'not_installed', path: '~/.gemini/config/mcp_config.json', conflicts: [] },
        { name: 'Cursor', detected: false, state: 'not_installed', path: '~/.cursor/mcp.json', conflicts: [] },
        { name: 'Windsurf', detected: false, state: 'error', path: '~/.codeium/windsurf/mcp_config.json', conflicts: [], error: 'Unexpected token in JSON' },
        { name: 'VS Code', detected: false, state: 'not_installed', path: '~/Library/Application Support/Code/User/mcp.json', conflicts: [] },
    ]
    const labelOf = (s: string) => s === 'installed' ? t('settings.clientInstalled') : s === 'outdated' ? t('settings.clientOutdated') : s === 'error' ? t('common.error') : t('settings.clientNotInstalled')
    const clsOf = (s: string) => s === 'installed' ? 'is-installed' : s === 'outdated' ? 'is-outdated' : s === 'error' ? 'is-err' : ''
    return clients.map(c => \`
        <div class="ts-client-row">
            <div class="ts-client-info">
                <div class="ts-client-title-line">
                    <span class="ts-space-name">\${escapeHtml(c.name)}</span>
                    <span class="ts-client-tag ts-mono \${c.detected ? 'is-detected' : ''}">\${escapeHtml(c.detected ? t('settings.clientDetected') : t('settings.clientNotDetected'))}</span>
                    <span class="ts-client-state \${clsOf(c.state)}">\${escapeHtml(labelOf(c.state))}</span>
                </div>
                <div class="ts-client-path ts-mono">\${escapeHtml(c.path)}</div>
                \${c.conflicts.length > 0 ? \`<div class="ts-client-warn">\${escapeHtml(t('settings.clientLegacyConflict', { names: c.conflicts.join(', ') }))}</div>\` : ''}
                \${c.error ? \`<div class="ts-client-err">\${escapeHtml(c.error)}</div>\` : ''}
            </div>
            <div class="ts-inline-actions">
                \${c.conflicts.length > 0 ? \`<button type="button" class="ts-s-btn ts-s-btn-warn">\${escapeHtml(t('settings.clientCleanConflictBtn'))}</button>\` : ''}
                \${c.state !== 'installed' ? \`<button type="button" class="ts-s-btn ts-s-btn-primary">\${escapeHtml(c.state === 'outdated' ? t('settings.clientUpdateBtn') : t('settings.clientInstallBtn'))}</button>\` : ''}
                \${(c.state === 'installed' || c.state === 'outdated') ? \`<button type="button" class="ts-s-btn ts-s-btn-danger">\${escapeHtml(t('settings.clientRemoveBtn'))}</button>\` : ''}
            </div>
        </div>\`).join('')
}`
}

function buildSettingsSec1Snippet () {
    return `
function renderSettingsSec1Html (t: (k: MessageKey, v?: Record<string, string | number>) => string): string {
    return \`
        <section class="ts-section">
            <div class="ts-section-head">
                <h5 class="ts-section-title">\${escapeHtml(t('settings.sec1Title'))}</h5>
                <div class="ts-section-actions">
                    <span class="ts-muted">\${escapeHtml(t('mcp.loopbackOnly'))}</span>
                    <button type="button" class="ts-s-btn">\${escapeHtml(t('mcp.restart'))}</button>
                </div>
            </div>
            <div class="ts-endpoint-card">
                <div class="ts-endpoint-main">
                    <div class="ts-endpoint-primary">
                        <span class="ts-endpoint-label">\${escapeHtml(t('settings.endpointPrimaryLabel'))}</span>
                        <span class="ts-endpoint-url ts-mono">http://127.0.0.1:14232/space</span>
                    </div>
                    <div class="ts-inline-actions">
                        <button type="button" class="ts-s-btn">\${escapeHtml(t('common.copy'))}</button>
                        <button type="button" class="ts-s-btn ts-s-btn-primary">\${escapeHtml(t('mcp.registerAiBtn'))}</button>
                    </div>
                </div>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.mcpEnabled'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.mcpEnabledDesc'))}</div></div>
                <label class="ts-switch"><input type="checkbox" role="switch" class="ts-switch-input" checked /><span class="ts-switch-track"><span class="ts-switch-thumb"></span></span></label>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.mcpPort'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.mcpPortDesc'))}</div></div>
                <div class="ts-inline-actions">
                    <input type="text" inputmode="numeric" class="ts-field ts-field-num ts-mono" value="15232" />
                    <button type="button" class="ts-s-btn ts-s-btn-primary">\${escapeHtml(t('common.apply'))}</button>
                    <button type="button" class="ts-s-btn">\${escapeHtml(t('common.reset'))}</button>
                </div>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.mcpToolMode'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.mcpToolModeDesc'))}</div></div>
                <div class="ts-seg-group" role="radiogroup">
                    <label class="ts-seg-opt is-active"><input type="radio" name="tsMcpToolMode" checked /><span>\${escapeHtml(t('settings.mcpToolModeAdapter'))}</span></label>
                    <label class="ts-seg-opt"><input type="radio" name="tsMcpToolMode" /><span>\${escapeHtml(t('settings.mcpToolModeIndividual'))}</span></label>
                </div>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.legacySse'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.legacySseDesc'))}</div></div>
                <label class="ts-switch"><input type="checkbox" role="switch" class="ts-switch-input" /><span class="ts-switch-track"><span class="ts-switch-thumb"></span></span></label>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.authToken'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.authTokenDesc'))}</div></div>
                <input type="password" class="ts-field ts-field-token" placeholder="\${escapeHtml(t('settings.optionalPlaceholder'))}" />
            </div>
        </section>\`
}`
}

function buildSettingsSec2Snippet () {
    return `
function renderSettingsSec2Html (t: (k: MessageKey, v?: Record<string, string | number>) => string): string {
    return \`
        <section class="ts-section">
            <div class="ts-section-head">
                <h5 class="ts-section-title">\${escapeHtml(t('settings.sec2Title'))}</h5>
                <div class="ts-section-actions">
                    <button type="button" class="ts-s-btn ts-s-btn-primary">\${escapeHtml(t('settings.installAllDetected', { count: 2 }))}</button>
                    <button type="button" class="ts-s-btn">\${escapeHtml(t('settings.refreshClients'))}</button>
                </div>
            </div>
            <div class="ts-spec-desc ts-sec4-desc">\${escapeHtml(t('settings.sec4Desc'))}</div>
            <div class="ts-warn-bar">\${escapeHtml(t('settings.legacyPluginConflictWarn'))}</div>
            <div class="ts-client-table">\${renderClientRowsHtml(t)}</div>
            <div class="ts-manual-wrap">
                <button type="button" class="ts-s-btn">\${escapeHtml(t('settings.manualSnippetsToggle'))}</button>
                <div class="ts-manual-body">
                    <div class="ts-snippet-tabs" role="tablist">
                        <button type="button" class="ts-tab-btn is-active">Claude Code</button>
                        <button type="button" class="ts-tab-btn">Codex CLI</button>
                        <button type="button" class="ts-tab-btn">Antigravity</button>
                        <button type="button" class="ts-tab-btn">MCP JSON</button>
                    </div>
                </div>
            </div>
        </section>\`
}`
}

function buildSettingsBottomSectionsSnippet () {
    return `
function renderSettingsBottomHtml (lang: 'ko' | 'en', t: (k: MessageKey, v?: Record<string, string | number>) => string): string {
    return \`
        <section class="ts-section">
            <div class="ts-section-head"><h5 class="ts-section-title">\${escapeHtml(t('settings.sec3Title'))}</h5></div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.approvalMode'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.approvalModeDesc'))}</div></div>
                <div class="ts-seg-group" role="radiogroup">
                    <label class="ts-seg-opt is-active"><input type="radio" name="tsApprovalMode" checked /><span>\${escapeHtml(t('approval.modeAuto'))}</span></label>
                    <label class="ts-seg-opt"><input type="radio" name="tsApprovalMode" /><span>\${escapeHtml(t('approval.modeApprove'))}</span></label>
                </div>
            </div>
        </section>
        <section class="ts-section">
            <div class="ts-section-head"><h5 class="ts-section-title">\${escapeHtml(t('settings.sec4Title'))}</h5><span class="ts-mono ts-muted">2</span></div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.language'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.languageDesc'))}</div></div>
                <div class="ts-seg-group" role="radiogroup">
                    <label class="ts-seg-opt"><input type="radio" name="tsLanguage" /><span>\${escapeHtml(t('settings.langAuto'))}</span></label>
                    <label class="ts-seg-opt \${lang === 'ko' ? 'is-active' : ''}"><input type="radio" name="tsLanguage" \${lang === 'ko' ? 'checked' : ''} /><span>\${escapeHtml(t('settings.langKo'))}</span></label>
                    <label class="ts-seg-opt \${lang === 'en' ? 'is-active' : ''}"><input type="radio" name="tsLanguage" \${lang === 'en' ? 'checked' : ''} /><span>\${escapeHtml(t('settings.langEn'))}</span></label>
                </div>
            </div>
            <div class="ts-spec-row ts-spec-row-stack">
                <div class="ts-spec-top-line">
                    <div class="ts-spec-key">
                        <div class="ts-spec-label">\${escapeHtml(t('settings.customLocale'))}</div>
                        <div class="ts-spec-desc">\${escapeHtml(t('settings.customLocaleDesc'))}</div>
                        <div class="ts-theme-meta"><span class="ts-mono ts-muted">\${escapeHtml(t('settings.patchNone'))}</span></div>
                    </div>
                    <div class="ts-inline-actions">
                        <button type="button" class="ts-s-btn">\${escapeHtml(t('settings.copyTemplate'))}</button>
                        <label class="ts-s-btn ts-file-btn"><span>\${escapeHtml(t('settings.importJson'))}</span></label>
                        <button type="button" class="ts-s-btn">\${escapeHtml(t('common.edit'))}</button>
                    </div>
                </div>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key">
                    <div class="ts-spec-label">\${escapeHtml(t('settings.colorSync'))}</div>
                    <div class="ts-spec-desc">\${escapeHtml(t('settings.colorSyncDesc'))}</div>
                    <div class="ts-theme-meta">
                        <span class="ts-theme-swatches"><span class="ts-theme-chip" style="background:#0B1014"></span><span class="ts-theme-chip" style="background:#10161B"></span><span class="ts-theme-chip" style="background:#E7EDF3"></span><span class="ts-theme-chip" style="background:#75CDF2"></span></span>
                        <span class="ts-mono ts-muted">\${escapeHtml(t('settings.colorSyncApplied', { scheme: 'Dracula' }))}</span>
                    </div>
                </div>
                <div class="ts-seg-group" role="radiogroup">
                    <label class="ts-seg-opt is-active"><input type="radio" name="tsColorSync" checked /><span>\${escapeHtml(t('settings.colorSyncOn'))}</span></label>
                    <label class="ts-seg-opt"><input type="radio" name="tsColorSync" /><span>\${escapeHtml(t('settings.colorSyncOff'))}</span></label>
                </div>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.promptCreate'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.promptCreateDesc'))}</div></div>
                <div class="ts-seg-group" role="radiogroup">
                    <label class="ts-seg-opt is-active"><input type="radio" name="tsPromptCreate" checked /><span>\${escapeHtml(t('settings.promptCreateOff'))}</span></label>
                    <label class="ts-seg-opt"><input type="radio" name="tsPromptCreate" /><span>\${escapeHtml(t('settings.promptCreateOn'))}</span></label>
                </div>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.persistSpaces'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.persistSpacesDesc'))}</div></div>
                <div class="ts-seg-group" role="radiogroup">
                    <label class="ts-seg-opt is-active"><input type="radio" name="tsPersistSpaces" checked /><span>\${escapeHtml(t('settings.persistSpacesOff'))}</span></label>
                    <label class="ts-seg-opt"><input type="radio" name="tsPersistSpaces" /><span>\${escapeHtml(t('settings.persistSpacesOn'))}</span></label>
                </div>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.railVisible'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.railVisibleDesc'))}</div></div>
                <label class="ts-switch"><input type="checkbox" role="switch" class="ts-switch-input" /><span class="ts-switch-track"><span class="ts-switch-thumb"></span></span></label>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.railPosition'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.railPositionDesc'))}</div></div>
                <div class="ts-seg-group" role="radiogroup">
                    <label class="ts-seg-opt is-active"><input type="radio" name="tsRailPos" checked /><span>\${escapeHtml(t('common.left'))}</span></label>
                    <label class="ts-seg-opt"><input type="radio" name="tsRailPos" /><span>\${escapeHtml(t('common.right'))}</span></label>
                </div>
            </div>
        </section>
        <section class="ts-section">
            <div class="ts-section-head">
                <h5 class="ts-section-title">\${escapeHtml(t('settings.sec5Title'))}</h5>
                <span class="ts-mono ts-muted">\${escapeHtml(t('settings.activityStatsSummary', { spaces: 2, count: 3, size: '1.2 KB' }))}</span>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.activityEnabled'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.activityEnabledDesc'))}</div></div>
                <label class="ts-switch"><input type="checkbox" role="switch" class="ts-switch-input" checked /><span class="ts-switch-track"><span class="ts-switch-thumb"></span></span></label>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.activityHud'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.activityHudDesc'))}</div></div>
                <label class="ts-switch"><input type="checkbox" role="switch" class="ts-switch-input" checked /><span class="ts-switch-track"><span class="ts-switch-thumb"></span></span></label>
            </div>
            <div class="ts-spec-row">
                <div class="ts-spec-key"><div class="ts-spec-label">\${escapeHtml(t('settings.activityRetention'))}</div><div class="ts-spec-desc">\${escapeHtml(t('settings.activityRetentionDesc'))}</div></div>
                <div class="ts-inline-actions">
                    <div class="ts-seg-group" role="group">
                        <button type="button" class="ts-seg-btn">\${escapeHtml(t('settings.retentionDaysPreset', { days: 1 }))}</button>
                        <button type="button" class="ts-seg-btn is-active">\${escapeHtml(t('settings.retentionDaysPreset', { days: 7 }))}</button>
                        <button type="button" class="ts-seg-btn">\${escapeHtml(t('settings.retentionDaysPreset', { days: 14 }))}</button>
                        <button type="button" class="ts-seg-btn">\${escapeHtml(t('settings.retentionDaysPreset', { days: 30 }))}</button>
                    </div>
                    <input type="text" inputmode="numeric" class="ts-field ts-field-days ts-mono" value="7" />
                    <button type="button" class="ts-s-btn ts-s-btn-primary">\${escapeHtml(t('common.apply'))}</button>
                </div>
            </div>
            <div class="ts-endpoint-card">
                <div class="ts-endpoint-main">
                    <div class="ts-endpoint-primary">
                        <span class="ts-endpoint-label">\${escapeHtml(t('settings.activityPathLabel'))}</span>
                        <span class="ts-endpoint-url ts-mono">~/Library/Application Support/tabby/tabby-space/activity-log.jsonl</span>
                    </div>
                    <div class="ts-inline-actions">
                        <button type="button" class="ts-s-btn">\${escapeHtml(t('settings.copyPath'))}</button>
                        <button type="button" class="ts-s-btn">\${escapeHtml(t('settings.pruneLogs'))}</button>
                        <button type="button" class="ts-s-btn ts-s-btn-danger">\${escapeHtml(t('settings.clearLogs'))}</button>
                    </div>
                </div>
            </div>
            <div class="ts-history-box">
                <div class="ts-history-bar">
                    <span class="ts-spec-label">\${escapeHtml(t('settings.recentHistoryTitle'))}</span>
                    <div class="ts-inline-actions">
                        <select class="ts-field ts-history-select"><option>\${escapeHtml(t('timeline.allSpaces'))}</option></select>
                        <input type="text" class="ts-field ts-history-search" placeholder="\${escapeHtml(t('timeline.searchPlaceholder'))}" />
                    </div>
                </div>
                <div class="ts-history-list">
                    <div class="ts-history-item">
                        <button type="button" class="ts-history-row">
                            <span class="ts-history-row-top">
                                <span class="ts-mono ts-history-time">12-19 22:05</span>
                                <span class="ts-mono ts-history-space">Deploy Watcher</span>
                                <span class="ts-mono ts-history-tool">exec_command</span>
                                <span class="ts-mono ts-history-dur">1.4s</span>
                                <span class="ts-mono ts-history-badge is-ok">EXIT 0</span>
                            </span>
                            <span class="ts-mono ts-history-summary">terraform plan -out=tfplan</span>
                        </button>
                    </div>
                    <div class="ts-history-item is-err">
                        <button type="button" class="ts-history-row">
                            <span class="ts-history-row-top">
                                <span class="ts-mono ts-history-time">12-19 21:58</span>
                                <span class="ts-mono ts-history-space">Deploy Watcher</span>
                                <span class="ts-mono ts-history-tool">exec_command</span>
                                <span class="ts-mono ts-history-dur">820ms</span>
                                <span class="ts-mono ts-history-badge is-err">EXIT 1</span>
                            </span>
                            <span class="ts-mono ts-history-summary">systemctl restart nginx</span>
                        </button>
                    </div>
                    <div class="ts-history-item">
                        <button type="button" class="ts-history-row">
                            <span class="ts-history-row-top">
                                <span class="ts-mono ts-history-time">12-19 21:42</span>
                                <span class="ts-mono ts-history-space">DB Hotfix [\${escapeHtml(t('timeline.spaceClosedTag'))}]</span>
                                <span class="ts-mono ts-history-tool">sftp_write</span>
                                <span class="ts-mono ts-history-dur">140ms</span>
                                <span class="ts-mono ts-history-badge is-ok">OK</span>
                            </span>
                            <span class="ts-mono ts-history-summary">/etc/postgresql.conf</span>
                        </button>
                    </div>
                </div>
            </div>
        </section>\`
}`
}

function buildSettingsRendererSnippet () {
    return [
        buildClientRowsSnippet(),
        buildSettingsSec1Snippet(),
        buildSettingsSec2Snippet(),
        buildSettingsBottomSectionsSnippet(),
        `
function renderSettingsHtml (lang: 'ko' | 'en'): string {
    const t = createTranslator(lang, '')
    return \`
    <div class="ts-settings">
        <header class="ts-settings-head">
            <div>
                <h3 class="ts-settings-title">Spaces &amp; MCP</h3>
                <p class="ts-settings-sub">\${escapeHtml(t('settings.subtitle'))}</p>
            </div>
            <div class="ts-server-badge is-live">
                <span class="ts-status-sq"></span><span>\${escapeHtml(t('mcp.running'))}</span><span class="ts-mono">:14232</span>
            </div>
        </header>
        \${renderSettingsSec1Html(t)}
        \${renderSettingsSec2Html(t)}
        \${renderSettingsBottomHtml(lang, t)}
    </div>\`
}`,
    ].join('\n')
}

function buildHarnessImportsSnippet (rootPosix, settingsCss) {
    return `
import { Subject } from 'rxjs'
import { createTranslator, MessageKey } from '${rootPosix}/src/i18n'
import { TABBY_SPACE_CSS } from '${rootPosix}/src/ui/styles'
import { deriveAuroraTokensForScheme, deriveThemePalette, TABBY_SPACE_THEME_STYLE_ID, TabbyColorSchemeLike } from '${rootPosix}/src/ui/themeSync'
import { SpaceHomeController } from '${rootPosix}/src/ui/spaceHome'
import { SpaceOverviewController } from '${rootPosix}/src/ui/spacePopover'
import { SpaceOverlayService } from '${rootPosix}/src/ui/spaceOverlay.service'
import { AgentTimelineDrawerController } from '${rootPosix}/src/ui/agentTimeline'
import { ActivityLogStore } from '${rootPosix}/src/core/activityLog'
import { ApprovalManager } from '${rootPosix}/src/core/approvalManager'
import { SpaceManager } from '${rootPosix}/src/core/spaceManager'
import { DEFAULT_TABBY_SPACE_CONFIG, TabbySpaceConfig } from '${rootPosix}/src/types'

const SETTINGS_CSS = ${JSON.stringify(settingsCss)}
${buildSettingsRendererSnippet()}

const AUDIT_THEMES: Record<string, TabbyColorSchemeLike> = {
    dracula: {
        name: 'Dracula', foreground: '#f8f8f2', background: '#282a36',
        colors: ['#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2'],
    },
    gruvbox: {
        name: 'Gruvbox Dark', foreground: '#ebdbb2', background: '#282828', cursor: '#fe8019',
        colors: ['#282828', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984', '#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2'],
    },
    'solarized-light': {
        name: 'Solarized Light', foreground: '#657b83', background: '#fdf6e3',
        colors: ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5'],
    },
}`
}

function buildMockBridgeSnippet () {
    return `
function createMockBridge (lang: 'ko' | 'en', themeId?: string) {
    const scheme = themeId ? AUDIT_THEMES[themeId] ?? null : null
    const cfg: TabbySpaceConfig = { ...DEFAULT_TABBY_SPACE_CONFIG, language: lang, railVisible: true }
    const spaceManager = new SpaceManager()
    const devSpace = spaceManager.createUserSpace('Backend Dev', { color: '#76C9A1' })
    const agentBusy = spaceManager.createAgentSpace('Deploy Watcher')
    spaceManager.setActivity(agentBusy.id, { busy: true, tool: 'exec_command', summary: 'Running terraform plan on prod-cluster' })
    const agentStandby = spaceManager.createAgentSpace('Code Reviewer')
    const agentDelegated = spaceManager.createAgentSpace('SSH Bastion')
    spaceManager.handOffToUser(agentDelegated.id, 'Complete YubiKey 2FA prompt and return control')
    const agentUser = spaceManager.createAgentSpace('DB Migration')
    spaceManager.takeControlByUser(agentUser.id)
    let auditNow = Date.now() - 480_000
    const activityLog = new ActivityLogStore({ filePath: null, retentionDays: 7, now: () => auditNow })
    const pushAudit = (rec: Parameters<ActivityLogStore['recordInstant']>[0], stepMs = 1_500) => {
        auditNow += stepMs
        activityLog.recordInstant(rec)
    }
    const closedBase = { spaceId: 'agent-closed-9', spaceName: 'DB Hotfix', spaceColor: '#FB7185', tabLabel: 't1', target: 'ops@db-01' }
    pushAudit({ ...closedBase, category: 'sftp', actionKind: 'sftp_file', tool: 'sftp_write', summary: 'Write /etc/postgresql.conf', path: '/etc/postgresql.conf', bytes: 1240, status: 'ok', durationMs: 140 }, 1000)
    pushAudit({ ...closedBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'pg_ctl reload', command: 'pg_ctl reload', exitCode: 0, outputPreview: 'server signaled', status: 'ok', durationMs: 320 }, 4000)

    const busyBase = { spaceId: agentBusy.id, spaceName: agentBusy.name, spaceColor: agentBusy.color, tabLabel: 'prod-web-01', target: 'ops@prod-cluster' }
    const uploadBurstA = ['router.py', 'encoder.py', 'adjust.py', 'boundary.py', 'clauses.py', 'common.py']
    const uploadBurstB = ['styles.ts', 'agentTimeline.ts', 'settingsTab.component.ts', 'en.ts', 'ko.ts', 'icons.ts', 'bridgeHelpers.ts', 'index.ts']
    // 36 realistic entries on agentBusy producing 15+ top-level items/groups even when bursts collapse.
    pushAudit({ ...busyBase, category: 'tab', actionKind: 'tab', tool: 'tab_open', summary: 'Opened prod-web-01', status: 'ok', durationMs: 95 }, 2000)
    pushAudit({ ...busyBase, category: 'sftp', actionKind: 'sftp_file', tool: 'sftp_mkdir', summary: 'mkdir /opt/asgard/v10', path: '/opt/asgard/v10', status: 'ok', durationMs: 62 }, 1500)
    for (const f of uploadBurstA) {
        pushAudit({ ...busyBase, category: 'sftp', actionKind: 'sftp_transfer', tool: 'sftp_upload', summary: \`Upload \${f}\`, path: \`/opt/asgard/v10/\${f}\`, bytes: 8420 + f.length * 512, status: 'ok', durationMs: 210 + f.length * 14 }, 1200)
    }
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'ls -la /opt/asgard/v10', command: 'ls -la /opt/asgard/v10', exitCode: 0, outputPreview: 'total 68\\n-rw-r--r-- 1 ops ops 11492 router.py', status: 'ok', durationMs: 185 }, 6000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'read', tool: 'read_buffer', summary: 'Read buffer 120..200 / 240', lineRange: '120..200 / 240', status: 'ok', durationMs: 32 }, 4000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'pytest -q tests/test_router.py', command: 'pytest -q tests/test_router.py', exitCode: 1, outputPreview: 'FAILED tests/test_router.py::test_timeout - AssertionError: expected 200', status: 'error', errorCode: 'EXIT_1', durationMs: 2430 }, 12000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'input', tool: 'send_input', summary: 'Send Ctrl+C', inputKeycaps: ['Ctrl', 'C'], status: 'ok', durationMs: 18 }, 3000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'systemctl status asgard-api', command: 'systemctl status asgard-api --no-pager', exitCode: 0, outputPreview: 'Active: active (running) since Sun 2026-12-20 15:52:10 KST', status: 'ok', durationMs: 410 }, 9000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'wait', tool: 'wait_for_output', summary: 'Wait READY', pattern: 'READY', matched: true, status: 'ok', durationMs: 1200 }, 5000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'python3 scripts/check_schema.py', command: 'python3 scripts/check_schema.py --strict', exitCode: 0, outputPreview: 'OK: 41 schemas validated', status: 'ok', durationMs: 680 }, 11000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'read', tool: 'read_buffer', summary: 'Read buffer 1..80 / 240', lineRange: '1..80 / 240', status: 'ok', durationMs: 29 }, 2000)
    pushAudit({ ...busyBase, category: 'sftp', actionKind: 'sftp_file', tool: 'sftp_mkdir', summary: 'mkdir /srv/tabby-space/dist', path: '/srv/tabby-space/dist', status: 'ok', durationMs: 55 }, 1200)
    for (const f of uploadBurstB) {
        pushAudit({ ...busyBase, category: 'sftp', actionKind: 'sftp_transfer', tool: 'sftp_upload', summary: \`Upload \${f}\`, path: \`/srv/tabby-space/src/\${f}\`, bytes: 4200 + f.length * 640, status: 'ok', durationMs: 160 + f.length * 22 }, 1100)
    }
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'npm run build', command: 'npm --prefix /srv/tabby-space run build', exitCode: 0, outputPreview: 'webpack compiled successfully in 1842 ms', status: 'ok', durationMs: 1920 }, 14000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'curl healthz', command: 'curl -fsS http://127.0.0.1:8080/healthz', exitCode: 0, outputPreview: '{"status":"ok","version":"1.4.2"}', status: 'ok', durationMs: 145 }, 8000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'docker ps', command: 'docker ps --format "table {{.Names}}\\t{{.Status}}"', exitCode: 0, outputPreview: 'asgard-api   Up 4 minutes (healthy)', status: 'ok', durationMs: 390 }, 9000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'input', tool: 'send_input', summary: 'Send "yes" + Enter', inputKeycaps: ['"yes"', '↵ Enter'], status: 'ok', durationMs: 24 }, 5000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'kubectl rollout status', command: 'kubectl rollout status deploy/api-gateway -n prod', exitCode: 0, outputPreview: 'deployment "api-gateway" successfully rolled out', status: 'ok', durationMs: 4210 }, 12000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'tail logs', command: 'tail -n 20 /var/log/asgard/api.log', exitCode: 0, outputPreview: '[INFO] ready to accept connections', status: 'ok', durationMs: 230 }, 7000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'df -h /srv', command: 'df -h /srv', exitCode: 0, outputPreview: '/dev/nvme0n1p1  120G   42G   78G  35% /srv', status: 'ok', durationMs: 120 }, 6000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'git status -sb', command: 'git status -sb', exitCode: 0, outputPreview: '## main...origin/main', status: 'ok', durationMs: 88 }, 6000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'read', tool: 'read_buffer', summary: 'Read buffer 200..260 / 260', lineRange: '200..260 / 260', status: 'ok', durationMs: 28 }, 4000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'free -m', command: 'free -m', exitCode: 0, outputPreview: 'Mem: 15842 6210 4120 312 5512 9104', status: 'ok', durationMs: 74 }, 5000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'uptime', command: 'uptime', exitCode: 0, outputPreview: '16:01:08 up 14 days, 3:21, load average: 0.42', status: 'ok', durationMs: 65 }, 5000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'exec', tool: 'exec_command', summary: 'journalctl errors', command: 'journalctl -u asgard-api --since "5 min ago" -p err', exitCode: 0, outputPreview: '-- No entries --', status: 'ok', durationMs: 290 }, 5000)
    pushAudit({ ...busyBase, category: 'terminal', actionKind: 'wait', tool: 'wait_for_output', summary: 'Wait prompt', pattern: 'ops@prod', matched: true, status: 'ok', durationMs: 410 }, 4000)
    pushAudit({ ...busyBase, category: 'sftp', actionKind: 'sftp_transfer', tool: 'sftp_download', summary: 'Download report.json', path: '/srv/tabby-space/report.json', bytes: 19420, status: 'ok', durationMs: 310 }, 3000)
    auditNow = Date.now()
    activityLog.begin({
        ...busyBase,
        category: 'terminal',
        actionKind: 'exec',
        tool: 'exec_command',
        summary: 'terraform plan -out=tfplan',
        command: 'terraform plan -out=tfplan',
    })
    const approvalManager = new ApprovalManager()
    const configChanged$ = new Subject<void>()
    let translator = createTranslator(lang, '')
    const mcpStatus = { state: 'running' as const, port: 14232, mcpUrl: 'http://127.0.0.1:14232/space', sseUrl: 'http://127.0.0.1:14232/sse', error: null }
    return {
        spaceManager, activityLog, approvalManager,
        mcpServer: { getStatus: () => mcpStatus, subscribeStatus: () => () => {} },
        app: { ready$: new Subject(), tabsChanged$: new Subject(), tabOpened$: new Subject(), tabClosed$: new Subject(), activeTabChange$: new Subject(), tabs: [], activeTab: null },
        config: { ready$: new Subject(), changed$: configChanged$, store: {} },
        getConfig: () => ({ ...cfg }),
        getResolvedLanguage: () => cfg.language === 'ko' ? 'ko' : 'en',
        t: (key: MessageKey, params?: Record<string, string | number>) => translator(key, params),
        updateConfig: (patch: Partial<TabbySpaceConfig>) => { Object.assign(cfg, patch); if (patch.language) translator = createTranslator(patch.language === 'ko' ? 'ko' : 'en', ''); configChanged$.next() },
        getActiveThemePalette: () => deriveThemePalette(scheme),
        getActiveAuroraTokens: () => scheme ? deriveAuroraTokensForScheme(scheme) : null,
        getActiveColorSchemeName: () => scheme?.name ?? 'Tabby Default',
        getEffectiveApprovalMode: () => 'approve' as const,
        inspectAiClients: () => [],
        registerAllDetectedAiClients: () => ({ installed: ['claude-code'], failed: [] }),
        listProfiles: async () => ({
            profiles: [
                { id: 'local', name: 'OS Default Shell', type: 'local', group: 'Local', host: '/bin/zsh' },
                { id: 'ssh-1', name: '172.16.10.172-nuriadmin', type: 'ssh', group: 'Production', host: '172.16.10.172', port: 7980, user: 'nuriadmin' },
                { id: 'ssh-1b', name: '172.16.10.174-nuriapp', type: 'ssh', group: 'Production', host: '172.16.10.174', port: 7980, user: 'nuriapp' },
                { id: 'ssh-2', name: '122.199.180.197-rnd1', type: 'ssh', group: 'Staging', host: '122.199.180.197', port: 7980, user: 'rnd1' },
                { id: 'ssh-3', name: 'vn-dev-gateway', type: 'ssh', group: 'Imported from .ssh/config', host: '10.20.30.40', port: 22, user: 'dev' },
                { id: 'ssh-4', name: 'sandbox-standalone', type: 'ssh', group: null, host: '192.168.10.5', port: 22, user: 'yun' },
            ],
        }),
        getSpacePreview: (spaceId: string) => ({
            tabs: spaceId === 'space-main' ? [] : [{ id: 't1', label: 'nuriadmin@172.16.10.172' }, { id: 't2', label: 'zsh' }],
            activeTabTitle: spaceId === 'space-main' ? '' : 'nuriadmin@172.16.10.172',
            terminalLines: spaceId === 'space-main' ? [] : ['$ kubectl get pods -n production', 'api-gateway-7d8f9c6b4-x2k9p   1/1     Running   0          4d'],
            metaCaption: '',
        }),
        switchToSpace: (id: string) => spaceManager.selectSpace(id),
        toggleRail: () => {}, openDefaultTerminalInActiveSpace: async () => {}, openProfileSelectorInActiveSpace: async () => {},
        openProfileByIdInActiveSpace: async () => {}, takeControlByUser: () => {}, returnControlToAgent: () => {},
        closeSpaceFromUi: async () => {}, createAutoUserSpaceAndSwitch: () => {}, decideApproval: () => {}, sweepIdleAgentSpaces: async () => {},
        devSpace, agentBusy, agentStandby, agentDelegated, agentUser,
    }
}`
}

function buildRenderScreenTopSnippet () {
    return `
;(window as any).__renderAuditScreen = async function (opts: { screen: string, lang: 'ko' | 'en', width: number, height: number, openMenu?: boolean, theme?: string }) {
    try { (window as any).__activeAuditOverlay?.ngOnDestroy?.() } catch {}
    ;(window as any).__activeAuditOverlay = null
    document.head.querySelectorAll('style[data-audit]').forEach(s => s.remove())
    document.getElementById(TABBY_SPACE_THEME_STYLE_ID)?.remove()
    const styleEl = document.createElement('style')
    styleEl.dataset.audit = '1'
    styleEl.textContent = \`
        *, *::before, *::after { box-sizing: border-box; }
        html, body { margin: 0; padding: 0; background: #0B1014; color: #E7EDF3; font-size: 14px; line-height: 1.5; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif; }
        label { display: inline-block; }
        h1, h2, h3, h4, h5 { margin-top: 0; margin-bottom: 0.5rem; font-weight: 500; line-height: 1.2; }
        p { margin-top: 0; margin-bottom: 1rem; }
        button, input, select, textarea { margin: 0; font-family: inherit; font-size: inherit; line-height: inherit; }
        \${TABBY_SPACE_CSS}
        \${SETTINGS_CSS}\`
    document.head.appendChild(styleEl)
    document.body.replaceChildren()
    const stage = document.createElement('div')
    stage.id = 'audit-stage'
    stage.style.width = opts.width + 'px'
    stage.style.minHeight = opts.height + 'px'
    stage.style.position = 'relative'
    stage.style.background = '#0B1014'
    stage.style.overflow = opts.screen === 'settings' ? 'visible' : 'hidden'
    document.body.appendChild(stage)

    if (opts.screen === 'settings') {
        stage.style.padding = '20px 24px'
        stage.innerHTML = renderSettingsHtml(opts.lang)
        return
    }
    const bridge: any = createMockBridge(opts.lang, opts.theme)
    stage.style.height = opts.height + 'px'
    if (opts.screen === 'home' || opts.screen === 'home-grouped') {
        const container = document.createElement('div')
        container.className = 'ts-empty-space'
        stage.appendChild(container)
        const home = new SpaceHomeController(bridge, { onOpenOverview: () => {}, onCreateSpace: () => {}, onEditSpace: () => {} })
        home.sync(container, bridge.spaceManager.getSnapshot().spaces[0], bridge.spaceManager.getSnapshot(), bridge.mcpServer.getStatus())
        await new Promise(r => setTimeout(r, 40))
        if (opts.screen === 'home-grouped') {
            const groupedBtn = container.querySelectorAll('.ts-home-view-toggle button')[1] as HTMLButtonElement | undefined
            groupedBtn?.click()
        }
        if (opts.openMenu) (container.querySelector('.ts-menu-wrap button') as HTMLButtonElement | null)?.click()
        return
    }
    if (opts.screen === 'overview' || opts.screen === 'overview-timeline') {
        const ov = document.createElement('div')
        ov.className = 'ts-overview ts-platform-macos'
        ov.style.position = 'absolute'
        stage.appendChild(ov)
        const ctrl = new SpaceOverviewController()
        ctrl.sync(ov, bridge, bridge.spaceManager.getSnapshot(), bridge.mcpServer.getStatus(), {
            onCreateSpace: () => {},
            onEditSpace: () => {},
            onCloseOverview: () => {},
            onOpenTimeline: () => {},
        })
        if (opts.openMenu) (ov.querySelector('.ts-menu-wrap button') as HTMLButtonElement | null)?.click()
        if (opts.screen === 'overview-timeline') {
            const svc = new SpaceOverlayService(bridge)
            ;(window as any).__activeAuditOverlay = svc
            const drawer = document.createElement('aside')
            drawer.className = 'ts-timeline-drawer is-open'
            ov.appendChild(drawer)
            const tl = new AgentTimelineDrawerController({ onClose: () => {}, onScopeChange: () => {}, onSpaceFilterChange: () => {}, onCopyText: () => {} })
            tl.open({ scope: 'all', spaceId: null })
            tl.sync(drawer, {
                open: true,
                activeSpaceId: null,
                liveSpaceIds: new Set(bridge.spaceManager.listSpaces().map((s: any) => s.id)),
                activityLog: bridge.activityLog,
                t: bridge.t.bind(bridge),
                onRerender: () => {},
            })
        }
        return
    }
    renderAuditAgentScreen(stage, bridge, opts)
}`
}

function buildRenderScreenAgentSnippet () {
    return `
function renderAuditAgentScreen (stage: HTMLElement, bridge: any, opts: { screen: string, theme?: string }) {
    const activeScheme = opts.theme ? AUDIT_THEMES[opts.theme] : null
    const termBg = activeScheme?.background ?? '#070B0E'
    const termFg = activeScheme?.foreground ?? '#B4C1CD'
    stage.style.background = termBg
    const appRoot = document.createElement('app-root')
    appRoot.style.cssText = 'display:block;width:100%;height:100%;position:relative;'
    const content = document.createElement('div')
    content.className = 'content'
    content.style.cssText = 'width:100%;height:100%;position:relative;'
    const tabBody = document.createElement('tab-body')
    tabBody.className = 'content-tab-active'
    tabBody.style.cssText = \`position:absolute;inset:0;padding:12px 16px;background:\${termBg};color:\${termFg};font:12.5px/1.55 JetBrains Mono,SF Mono,Menlo,monospace;white-space:pre;overflow:hidden;\`
    tabBody.textContent = [
        'ops@prod-cluster:~$ terraform plan -out=tfplan',
        'module.ingress.kubernetes_deployment.gateway: Refreshing state...',
        'module.worker.aws_autoscaling_group.pool: Refreshing state...',
        '  ~ resource "kubernetes_deployment" "gateway" {',
        '      ~ replicas = 3 -> 4',
        '    }',
        'Plan: 0 to add, 1 to change, 0 to destroy.',
        'ops@prod-cluster:~$ kubectl get pods -n production',
        'NAME                           READY   STATUS    RESTARTS   AGE',
        'api-gateway-7d8f9c6b4-x2k9p    1/1     Running   0          4d',
        'worker-pool-6b54f79c8-m9q2l    1/1     Running   0          4d',
    ].join('\\n')
    content.appendChild(tabBody)
    appRoot.appendChild(content)
    stage.appendChild(appRoot)
    const targetSpace = opts.screen === 'agent-busy' || opts.screen === 'agent-hud' || opts.screen === 'agent-timeline' || opts.screen === 'agent-timeline-flat'
        ? bridge.agentBusy
        : opts.screen === 'agent-standby'
            ? bridge.agentStandby
            : bridge.agentDelegated
    bridge.spaceManager.registerTab('tab-1', { spaceId: targetSpace.id, label: 'prod-web-01', origin: 'agent' })
    bridge.spaceManager.selectSpace(targetSpace.id)
    const svc = new SpaceOverlayService(bridge)
    ;(window as any).__activeAuditOverlay = svc
    svc.init()
    if (opts.screen === 'agent-timeline' || opts.screen === 'agent-timeline-flat') {
        svc.openTimeline('space', targetSpace.id)
        if (opts.screen === 'agent-timeline-flat') {
            const toggle = document.querySelector('.ts-tl-group-toggle') as HTMLButtonElement | null
            toggle?.click()
        }
    }
    if (opts.screen === 'agent-delegated') {
        void bridge.approvalManager.requestApproval({ effectiveMode: 'approve', timeoutSec: 60, spaceId: targetSpace.id, spaceName: targetSpace.name, tabLabel: 'prod-web-01', tool: 'exec_command', summary: 'Restart nginx', detail: 'systemctl restart nginx && curl -fsS http://127.0.0.1:8080/health' }).catch(() => {})
        void bridge.approvalManager.requestApproval({ effectiveMode: 'approve', timeoutSec: 60, spaceId: bridge.agentBusy.id, spaceName: bridge.agentBusy.name, tabLabel: 'tf-runner', tool: 'sftp_write', summary: 'Write nginx config', detail: '/etc/nginx/conf.d/app.conf' }).catch(() => {})
    }
    if (opts.screen === 'modal') {
        ;(svc as any).openSpaceModal(bridge.devSpace)
        const backdrop = document.querySelector('.ts-modal-backdrop') as HTMLElement | null
        if (backdrop) { backdrop.style.position = 'absolute'; stage.appendChild(backdrop) }
    }
}`
}

function buildBridgeAndMountSnippet (rootPosix, settingsCss) {
    return [
        buildHarnessImportsSnippet(rootPosix, settingsCss),
        buildMockBridgeSnippet(),
        buildRenderScreenTopSnippet(),
        buildRenderScreenAgentSnippet(),
    ].join('\n')
}

function buildAuditHtml () {
    fs.mkdirSync(auditDir, { recursive: true })
    if (saveShots) {
        fs.mkdirSync(shotsDir, { recursive: true })
    }
    const entryPath = path.join(auditDir, 'harness-entry.ts')
    const stubBridgePath = path.join(auditDir, 'stub-bridge.js')
    const stubAngularPath = path.join(auditDir, 'stub-angular.js')
    fs.writeFileSync(stubBridgePath, 'export class TabbySpaceBridge {}\n', 'utf8')
    fs.writeFileSync(stubAngularPath, 'export function Injectable () { return function () {} }\n', 'utf8')
    fs.writeFileSync(entryPath, buildBridgeAndMountSnippet(projectRoot.replace(/\\/g, '/'), extractSettingsCss()), 'utf8')

    return new Promise((resolve, reject) => {
        const compiler = webpack({
            mode: 'development',
            devtool: false,
            target: 'web',
            entry: entryPath,
            output: { path: auditDir, filename: 'harness-bundle.js' },
            resolve: {
                extensions: ['.ts', '.js'],
                modules: [path.join(projectRoot, 'node_modules'), 'node_modules'],
                fallback: { fs: false, os: false, path: false, crypto: false },
                alias: {
                    [path.join(projectRoot, 'src/adapters/tabbyBridge')]: stubBridgePath,
                    '@angular/core': stubAngularPath,
                },
            },
            module: {
                rules: [{
                    test: /\.ts$/,
                    use: {
                        loader: require.resolve('ts-loader'),
                        options: {
                            configFile: path.join(projectRoot, 'tsconfig.json'),
                            transpileOnly: true,
                            compilerOptions: { rootDir: projectRoot, emitDecoratorMetadata: false },
                        },
                    },
                }],
            },
        })
        compiler.run((err, stats) => {
            if (err) {
                reject(err)
                return
            }
            if (stats?.hasErrors()) {
                reject(new Error(stats.toString({ colors: false })))
                return
            }
            const bundle = fs.readFileSync(path.join(auditDir, 'harness-bundle.js'), 'utf8')
            const htmlPath = path.join(auditDir, 'audit.html')
            fs.writeFileSync(htmlPath, `<!doctype html><html><head><meta charset="utf-8"><title>tabby-space layout audit</title></head><body><script>${bundle}</script></body></html>`, 'utf8')
            resolve(htmlPath)
        })
    })
}

function buildDomCheckScript () {
    return `() => {
        const stage = document.getElementById("audit-stage");
        const stageRect = stage.getBoundingClientRect();
        const findings = [];
        const isVisible = (el) => {
            const st = getComputedStyle(el);
            if (st.display === "none" || st.visibility === "hidden") return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        };
        const describe = (el) => {
            const cls = typeof el.className === "string" ? "." + el.className.trim().split(/\\s+/).join(".") : "";
            const txt = (el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 48);
            return el.tagName.toLowerCase() + cls + (txt ? ' "' + txt + '"' : "");
        };
        const singleLineSelectors = [
            ".ts-btn", ".ts-s-btn", ".ts-seg-opt", ".ts-seg-btn", ".ts-switch",
            ".ts-ov-act-btn", ".ts-tab-btn", ".ts-home-filter", ".ts-home-group-chip", ".ts-home-group-head",
            ".ts-client-tag", ".ts-client-state", ".ts-server-badge",
            ".ts-agent-bar-state", ".ts-agent-bar-name", ".ts-agent-bar-center-btn",
            ".ts-hud-pill", ".ts-hud-icon-btn", ".ts-hud-mode", ".ts-hud-status",
            ".ts-tl-badge", ".ts-tl-kind", ".ts-tl-copy-btn", ".ts-tl-group-toggle", ".ts-tl-jump-top", ".ts-history-badge", ".ts-history-copy-btn",
            ".ts-ov-menu-item", ".ts-home-menu-item",
            ".ts-ov-current-tag", ".ts-ov-foot-meta", ".ts-mcp-status", ".ts-ov-count", ".ts-menu-val"
        ];
        for (const el of stage.querySelectorAll(singleLineSelectors.join(","))) {
            if (!isVisible(el)) continue;
            const r = el.getBoundingClientRect();
            const st = getComputedStyle(el);
            if (el.scrollHeight > el.clientHeight + 2) {
                findings.push({ kind: "vertical-clip", el: describe(el), detail: "scrollH=" + Math.round(el.scrollHeight) + " > clientH=" + Math.round(el.clientHeight) });
            }
            if (st.textOverflow !== "ellipsis" && el.scrollWidth > el.clientWidth + 2) {
                findings.push({ kind: "horizontal-clip", el: describe(el), detail: "scrollW=" + Math.round(el.scrollWidth) + " > clientW=" + Math.round(el.clientWidth) });
            }
            if (r.height > 36) {
                findings.push({ kind: "control-wrapped", el: describe(el), detail: "height=" + Math.round(r.height) + "px (>36px)" });
            }
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
                if (!node.nodeValue || !node.nodeValue.trim()) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                const tops = new Set(Array.from(range.getClientRects()).filter(rr => rr.width > 1 && rr.height > 1).map(rr => Math.round(rr.top)));
                if (tops.size > 1) {
                    findings.push({ kind: "text-wrapped", el: describe(el), detail: tops.size + " lines for '" + node.nodeValue.trim().slice(0, 40) + "'" });
                    break;
                }
            }
        }
        const containers = stage.querySelectorAll(".ts-settings, .ts-home-toolbar, .ts-home-group-bar, .ts-home-header, .ts-ov-header, .ts-ov-tile, .ts-agent-bar, .ts-agent-hud, .ts-timeline-drawer, .ts-approval-card, .ts-modal, .ts-menu-pop");
        for (const box of containers) {
            if (!isVisible(box)) continue;
            const br = box.getBoundingClientRect();
            if (br.right > stageRect.right + 2 || br.left < stageRect.left - 2) {
                findings.push({ kind: "stage-overflow", el: describe(box), detail: "box=[" + Math.round(br.left) + ".." + Math.round(br.right) + "] stage=[" + Math.round(stageRect.left) + ".." + Math.round(stageRect.right) + "]" });
            }
            if (box.scrollWidth > box.clientWidth + 2) {
                findings.push({ kind: "container-scroll-overflow", el: describe(box), detail: "scrollW=" + Math.round(box.scrollWidth) + " > clientW=" + Math.round(box.clientWidth) });
            }
        }
        const rowSelectors = [".ts-spec-row", ".ts-spec-top-line", ".ts-section-head", ".ts-settings-head", ".ts-client-row", ".ts-home-header", ".ts-home-toolbar", ".ts-home-group-bar", ".ts-ov-header", ".ts-ov-tile-head", ".ts-ov-tile-foot", ".ts-agent-bar", ".ts-approval-head", ".ts-approval-actions"];
        for (const row of stage.querySelectorAll(rowSelectors.join(","))) {
            if (!isVisible(row)) continue;
            const rr = row.getBoundingClientRect();
            const kids = Array.from(row.children).filter(isVisible);
            for (let i = 0; i < kids.length; i++) {
                const kr = kids[i].getBoundingClientRect();
                if (kr.right > rr.right + 2) {
                    findings.push({ kind: "child-overflow-row", el: describe(kids[i]), detail: "childRight=" + Math.round(kr.right) + " > rowRight=" + Math.round(rr.right) });
                }
                for (let j = i + 1; j < kids.length; j++) {
                    const or = kids[j].getBoundingClientRect();
                    const ix = Math.min(kr.right, or.right) - Math.max(kr.left, or.left);
                    const iy = Math.min(kr.bottom, or.bottom) - Math.max(kr.top, or.top);
                    if (ix > 2 && iy > 2) {
                        findings.push({ kind: "sibling-overlap", el: describe(kids[i]) + " <> " + describe(kids[j]), detail: "overlap " + Math.round(ix) + "x" + Math.round(iy) + "px" });
                    }
                }
            }
        }
        const rail = stage.querySelector(".ts-rail");
        const agentBar = stage.querySelector(".ts-agent-bar");
        const shield = stage.querySelector(".ts-agent-shield");
        const aurora = stage.querySelector(".ts-agent-aurora");
        if (rail && agentBar && isVisible(rail) && isVisible(agentBar)) {
            const rr = rail.getBoundingClientRect();
            const ar = agentBar.getBoundingClientRect();
            if (Math.min(rr.right, ar.right) - Math.max(rr.left, ar.left) > 1 && Math.min(rr.bottom, ar.bottom) - Math.max(rr.top, ar.top) > 1) {
                findings.push({ kind: "rail-overlap", el: ".ts-rail <> .ts-agent-bar", detail: "rail overlaps agent bar" });
            }
        }
        if (shield && isVisible(shield)) {
            const sst = getComputedStyle(shield);
            if (sst.pointerEvents !== "auto") {
                findings.push({ kind: "shield-not-blocking", el: ".ts-agent-shield", detail: "pointerEvents=" + sst.pointerEvents });
            }
            const shr = shield.getBoundingClientRect();
            if (rail && isVisible(rail)) {
                const rr = rail.getBoundingClientRect();
                if (Math.min(rr.right, shr.right) - Math.max(rr.left, shr.left) > 1 && Math.min(rr.bottom, shr.bottom) - Math.max(rr.top, shr.top) > 1) {
                    findings.push({ kind: "shield-rail-overlap", el: ".ts-rail <> .ts-agent-shield", detail: "shield overlaps rail" });
                }
            }
            if (agentBar && isVisible(agentBar)) {
                const ar = agentBar.getBoundingClientRect();
                if (shr.top < ar.bottom - 1) {
                    findings.push({ kind: "shield-bar-overlap", el: ".ts-agent-bar <> .ts-agent-shield", detail: "shieldTop=" + Math.round(shr.top) + " < barBottom=" + Math.round(ar.bottom) });
                }
            }
        }
        if (aurora && isVisible(aurora)) {
            const ast = getComputedStyle(aurora);
            if (ast.pointerEvents !== "none") {
                findings.push({ kind: "aurora-blocks-input", el: ".ts-agent-aurora", detail: "pointerEvents=" + ast.pointerEvents });
            }
            const aur = aurora.getBoundingClientRect();
            if (rail && isVisible(rail)) {
                const rr = rail.getBoundingClientRect();
                if (Math.min(rr.right, aur.right) - Math.max(rr.left, aur.left) > 1 && Math.min(rr.bottom, aur.bottom) - Math.max(rr.top, aur.top) > 1) {
                    findings.push({ kind: "aurora-rail-overlap", el: ".ts-rail <> .ts-agent-aurora", detail: "aurora overlaps rail" });
                }
            }
            if (agentBar && isVisible(agentBar)) {
                const ar = agentBar.getBoundingClientRect();
                if (aur.top < ar.bottom - 1) {
                    findings.push({ kind: "aurora-bar-overlap", el: ".ts-agent-bar <> .ts-agent-aurora", detail: "auroraTop=" + Math.round(aur.top) + " < barBottom=" + Math.round(ar.bottom) });
                }
            }
            const auroraCanvas = aurora.querySelector(".ts-aurora-canvas");
            const auroraFallback = aurora.querySelector(".ts-aurora-mesh-fallback");
            if (!auroraCanvas || !auroraFallback) {
                findings.push({ kind: "aurora-canvas-missing", el: ".ts-aurora-canvas", detail: "missing fullscreen aurora canvas or fallback" });
            } else {
                const cst = getComputedStyle(auroraCanvas);
                if (cst.pointerEvents !== "none") {
                    findings.push({ kind: "aurora-canvas-blocks-input", el: ".ts-aurora-canvas", detail: "pointerEvents=" + cst.pointerEvents });
                }
                const cr = auroraCanvas.getBoundingClientRect();
                if (Math.abs(cr.width - aur.width) > 1 || Math.abs(cr.height - aur.height) > 1) {
                    findings.push({ kind: "aurora-canvas-not-fullscreen", el: ".ts-aurora-canvas", detail: Math.round(cr.width) + "x" + Math.round(cr.height) + " != " + Math.round(aur.width) + "x" + Math.round(aur.height) });
                }
                const hitCenter = document.elementFromPoint(aur.left + aur.width * 0.25, aur.top + aur.height * 0.75);
                if (hitCenter && (hitCenter === aurora || aurora.contains(hitCenter))) {
                    findings.push({ kind: "aurora-intercepts-hit-test", el: describe(hitCenter), detail: "elementFromPoint hit aurora layer" });
                }
            }
        }
        const tlList = stage.querySelector(".ts-tl-list");
        if (tlList && isVisible(tlList)) {
            const tlCards = Array.from(tlList.querySelectorAll(".ts-tl-item, .ts-tl-burst")).filter(isVisible);
            for (const card of tlCards) {
                const cr = card.getBoundingClientRect();
                if (card.scrollHeight > card.clientHeight + 2) {
                    findings.push({ kind: "tl-card-vertical-clip", el: describe(card), detail: "scrollH=" + Math.round(card.scrollHeight) + " > clientH=" + Math.round(card.clientHeight) });
                }
                if (cr.height < 42) {
                    findings.push({ kind: "tl-card-squashed", el: describe(card), detail: "height=" + Math.round(cr.height) + "px (<42px)" });
                }
            }
            if (tlCards.length >= 10) {
                if (tlList.scrollHeight <= tlList.clientHeight + 20) {
                    findings.push({ kind: "tl-list-not-overflowing", el: ".ts-tl-list", detail: "scrollH=" + Math.round(tlList.scrollHeight) + " <= clientH=" + Math.round(tlList.clientHeight) });
                } else {
                    const prevScroll = tlList.scrollTop;
                    tlList.scrollTop = 80;
                    if (tlList.scrollTop <= 0) {
                        findings.push({ kind: "tl-list-not-scrollable", el: ".ts-tl-list", detail: "scrollTop remained 0 after assigning 80" });
                    }
                    tlList.scrollTop = prevScroll;
                }
            }
        }
        const settingsHead = stage.querySelector(".ts-settings-head");
        const serverBadge = stage.querySelector(".ts-server-badge");
        const hud = stage.querySelector(".ts-agent-hud");
        const drawer = stage.querySelector(".ts-timeline-drawer");
        for (const panel of [hud, drawer]) {
            if (panel && isVisible(panel)) {
                const pr = panel.getBoundingClientRect();
                if (rail && isVisible(rail)) {
                    const rr = rail.getBoundingClientRect();
                    if (Math.min(rr.right, pr.right) - Math.max(rr.left, pr.left) > 1 && Math.min(rr.bottom, pr.bottom) - Math.max(rr.top, pr.top) > 1) {
                        findings.push({ kind: "panel-rail-overlap", el: describe(panel), detail: "panel overlaps rail" });
                    }
                }
                if (agentBar && isVisible(agentBar)) {
                    const ar = agentBar.getBoundingClientRect();
                    if (pr.top < ar.bottom - 1) {
                        findings.push({ kind: "panel-bar-overlap", el: describe(panel), detail: "panelTop=" + Math.round(pr.top) + " < barBottom=" + Math.round(ar.bottom) });
                    }
                }
            }
        }
        if (settingsHead && serverBadge && stageRect.width >= 580 && isVisible(serverBadge)) {
            const hr = settingsHead.getBoundingClientRect();
            const br = serverBadge.getBoundingClientRect();
            if (br.top > hr.top + 20) {
                findings.push({ kind: "header-badge-dropped", el: describe(serverBadge), detail: "badgeTop=" + Math.round(br.top) + " headTop=" + Math.round(hr.top) });
            }
        }
        return findings;
    }`
}

function runEgoAudit (fileUrl) {
    const egoScript = `
const existing = (await listTaskSpaces()).find(s => s.name === "tabby-space i18n layout audit");
const task = existing ? await taskSpace(existing.id) : await taskSpace("tabby-space i18n layout audit");
const page = (await task.pages())[0] ?? task.page("p1");
await page.goto(${JSON.stringify(fileUrl)});
const CASES = ${JSON.stringify(AUDIT_CASES)};
const allFindings = [];
for (const lang of ["ko", "en"]) {
    for (const c of CASES) {
        await page.evaluate(async (opts) => { await window.__renderAuditScreen(opts); }, { ...c, lang });
        await page.waitForTimeout(420);
        const issues = await page.evaluate(${buildDomCheckScript()});
        if (issues.length > 0) allFindings.push({ lang, case: c.name, width: c.width, issues });
        if (${JSON.stringify(saveShots)}) {
            await page.screenshot({ path: ${JSON.stringify(shotsDir)} + "/" + lang + "-" + c.name + ".png", fullPage: true });
        }
    }
}
console.log("__AUDIT_JSON_START__" + JSON.stringify({ taskSpaceId: task.spaceId, checked: CASES.length * 2, findingGroups: allFindings.length, allFindings }) + "__AUDIT_JSON_END__");
`
    const run = spawnSync('ego-browser', ['nodejs'], {
        input: egoScript,
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024,
    })
    const combined = `${run.stdout ?? ''}\n${run.stderr ?? ''}`
    const idMatch = combined.match(/"taskSpaceId":\s*(\d+)/)
    if (idMatch) {
        spawnSync('ego-browser', ['nodejs'], {
            input: `const task = await taskSpace(${idMatch[1]}); await task.finish({ keep: [] });`,
            encoding: 'utf8',
        })
    }
    const start = combined.indexOf('__AUDIT_JSON_START__')
    const end = combined.indexOf('__AUDIT_JSON_END__')
    if (start < 0 || end < 0) {
        throw new Error(`Layout audit runner failed:\n${combined}`)
    }
    return JSON.parse(combined.slice(start + '__AUDIT_JSON_START__'.length, end))
}

async function main () {
    const htmlPath = await buildAuditHtml()
    const report = runEgoAudit(`file://${htmlPath}`)
    let total = 0
    for (const group of report.allFindings) {
        console.log(`\n[${group.lang.toUpperCase()}] ${group.case} (${group.width}px) -> ${group.issues.length} issue(s):`)
        for (const issue of group.issues) {
            total++
            console.log(`  - [${issue.kind}] ${issue.el} :: ${issue.detail}`)
        }
    }
    if (total === 0) {
        console.log(`PASS: 0 layout issues across ${report.checked} KO/EN screen/viewport checks.`)
        process.exit(0)
    }
    console.log(`\nFAIL: ${total} layout issue(s) across ${report.findingGroups} case(s).`)
    process.exit(1)
}

main().catch(err => {
    console.error(err.message || err)
    process.exit(1)
})
