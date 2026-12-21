import { ActivityLogStore } from '../core/activityLog'
import { TranslateFn } from '../i18n'
import {
    ActivityLogEntry,
    ActivitySpaceSummary,
    ActivityStatus,
    SpaceRecord,
} from '../types'
import {
    createActionKindSvg,
    createChevronSvg,
    createCloseSvg,
    createHistorySvg,
    wrapSvgIcon,
} from './icons'

export type TimelineScope = 'space' | 'all'
export type TimelineFilter = 'all' | 'actions' | 'sftp' | 'errors'

export type TimelineBurstKind = 'sftp' | 'read'

export type TimelineRenderItem =
    | { kind: 'entry', entry: ActivityLogEntry }
    | {
        kind: 'burst'
        id: string
        burstKind: TimelineBurstKind
        spaceId: string
        spaceName: string
        entries: ActivityLogEntry[]
        startedAt: number
        endedAt: number
        totalBytes: number
        totalDurationMs: number
        previewNames: string[]
        autoExpanded: boolean
    }

const BURST_MIN_ITEMS = 3
const BURST_MAX_GAP_MS = 30_000

function burstKindOf (entry: ActivityLogEntry): TimelineBurstKind | null {
    if (entry.status !== 'ok') {
        return null
    }
    if (entry.exitCode !== null && entry.exitCode !== 0) {
        return null
    }
    if (entry.category === 'sftp') {
        return 'sftp'
    }
    if (entry.actionKind === 'read' || entry.actionKind === 'wait') {
        return 'read'
    }
    return null
}

function entryShortLabel (entry: ActivityLogEntry): string {
    if (entry.path) {
        const parts = entry.path.split(/[\\/]/).filter(Boolean)
        return parts.length > 0 ? parts[parts.length - 1] : entry.path
    }
    if (entry.lineRange) {
        return entry.lineRange
    }
    if (entry.pattern) {
        return entry.pattern
    }
    return entry.summary
}

function makeBurstItem (group: ActivityLogEntry[], burstKind: TimelineBurstKind, expandedId: string | null): TimelineRenderItem {
    let minStart = group[0].startedAt
    let maxEnd = group[0].endedAt ?? group[0].startedAt
    let totalBytes = 0
    let totalDurationMs = 0
    const seen = new Set<string>()
    const previewNames: string[] = []
    let autoExpanded = false

    for (const item of group) {
        if (item.startedAt < minStart) minStart = item.startedAt
        const endTs = item.endedAt ?? item.startedAt
        if (endTs > maxEnd) maxEnd = endTs
        if (item.bytes !== null && Number.isFinite(item.bytes)) totalBytes += item.bytes
        if (item.durationMs !== null && Number.isFinite(item.durationMs)) totalDurationMs += item.durationMs
        if (expandedId && item.id === expandedId) autoExpanded = true
        const label = entryShortLabel(item)
        if (label && !seen.has(label) && previewNames.length < 3) {
            seen.add(label)
            previewNames.push(label)
        }
    }

    return {
        kind: 'burst',
        id: `burst-${group[0].id}-${group.length}`,
        burstKind,
        spaceId: group[0].spaceId,
        spaceName: group[0].spaceName,
        entries: group,
        startedAt: minStart,
        endedAt: maxEnd,
        totalBytes,
        totalDurationMs,
        previewNames,
        autoExpanded,
    }
}

/**
 * Collapses consecutive ok SFTP or read/wait runs from the same space within 30s into burst groups.
 */
export function groupTimelineEntries (
    entries: readonly ActivityLogEntry[],
    opts: { enabled: boolean, expandedId?: string | null },
): TimelineRenderItem[] {
    if (!opts.enabled || entries.length < BURST_MIN_ITEMS) {
        return entries.map(entry => ({ kind: 'entry', entry }))
    }

    const expandedId = opts.expandedId ?? null
    const out: TimelineRenderItem[] = []
    let i = 0
    while (i < entries.length) {
        const first = entries[i]
        const bKind = burstKindOf(first)
        if (!bKind) {
            out.push({ kind: 'entry', entry: first })
            i++
            continue
        }
        const run: ActivityLogEntry[] = [first]
        let j = i + 1
        while (j < entries.length) {
            const prev = entries[j - 1]
            const curr = entries[j]
            if (burstKindOf(curr) !== bKind || curr.spaceId !== first.spaceId) {
                break
            }
            if (Math.abs(prev.startedAt - curr.startedAt) > BURST_MAX_GAP_MS) {
                break
            }
            run.push(curr)
            j++
        }
        if (run.length >= BURST_MIN_ITEMS) {
            out.push(makeBurstItem(run, bKind, expandedId))
            i = j
        } else {
            for (const item of run) {
                out.push({ kind: 'entry', entry: item })
            }
            i = j
        }
    }
    return out
}

function getKindPillLabel (entry: ActivityLogEntry, t: TranslateFn): string {
    switch (entry.actionKind) {
        case 'exec': return t('timeline.kindExec')
        case 'input': return t('timeline.kindInput')
        case 'signal': return t('timeline.kindSignal')
        case 'read': return t('timeline.kindRead')
        case 'wait': return t('timeline.kindWait')
        case 'sftp_transfer': return entry.tool === 'sftp_download' ? t('timeline.kindDownload') : t('timeline.kindUpload')
        case 'sftp_file': return entry.tool === 'sftp_write' ? t('timeline.kindWrite') : t('timeline.kindSftp')
        case 'session': return t('timeline.kindSession')
        case 'tab': return t('timeline.kindTab')
        case 'approval': return t('timeline.kindApproval')
        default: return t('timeline.kindSpace')
    }
}

function isErrorLikeEntry (entry: ActivityLogEntry): boolean {
    return entry.status === 'error'
        || (entry.actionKind === 'exec' && entry.exitCode !== null && entry.exitCode !== 0)
}

function entryStatusClass (entry: ActivityLogEntry): string {
    if (isErrorLikeEntry(entry)) {
        return 'is-err'
    }
    return statusClass(entry.status)
}

function splitPathParts (rawPath: string): { dir: string, name: string } {
    const idx = Math.max(rawPath.lastIndexOf('/'), rawPath.lastIndexOf('\\'))
    if (idx < 0 || idx === rawPath.length - 1) {
        return { dir: '', name: rawPath }
    }
    return { dir: rawPath.slice(0, idx + 1), name: rawPath.slice(idx + 1) }
}

export interface AgentHudCallbacks {
    onOpenTimeline: (spaceId: string, entryId?: string) => void
}

export interface TimelineDrawerCallbacks {
    onClose: () => void
    onScopeChange: (scope: TimelineScope) => void
    onSpaceFilterChange: (spaceId: string | null) => void
    onCopyText: (text: string) => void
}

export function formatClockTime (timestamp: number): string {
    const d = new Date(timestamp)
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    const ss = String(d.getSeconds()).padStart(2, '0')
    return `${hh}:${mm}:${ss}`
}

export function formatDateKey (timestamp: number): string {
    const d = new Date(timestamp)
    const yyyy = d.getFullYear()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    return `${yyyy}-${mm}-${dd}`
}

export function formatTimestampFull (timestamp: number): string {
    const d = new Date(timestamp)
    const ms = String(d.getMilliseconds()).padStart(3, '0')
    return `${formatDateKey(timestamp)} ${formatClockTime(timestamp)}.${ms}`
}

export function formatDurationCompact (durationMs: number | null | undefined): string {
    if (durationMs === null || durationMs === undefined || !Number.isFinite(durationMs)) {
        return '-'
    }
    if (durationMs < 1000) {
        return `${Math.max(0, Math.round(durationMs))}ms`
    }
    if (durationMs < 60_000) {
        return `${(durationMs / 1000).toFixed(1)}s`
    }
    const mins = Math.floor(durationMs / 60_000)
    const secs = Math.floor((durationMs % 60_000) / 1000)
    return `${mins}m ${secs}s`
}

export function formatBytesCompact (bytes: number | null | undefined): string {
    if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
        return ''
    }
    if (bytes < 1024) {
        return `${bytes} B`
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`
    }
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function getStatusBadgeLabel (entry: ActivityLogEntry, t: TranslateFn): string {
    if (entry.status === 'running') {
        return t('hud.statusRunning')
    }
    if (entry.status === 'timeout') {
        return t('hud.statusTimeout')
    }
    if (entry.status === 'denied') {
        return t('hud.statusDenied')
    }
    if (entry.status === 'cancelled') {
        return t('hud.statusCancelled')
    }
    if (entry.actionKind === 'exec' && entry.exitCode !== null) {
        return `EXIT ${entry.exitCode}`
    }
    if (entry.status === 'error') {
        return t('hud.statusError')
    }
    return t('hud.statusOk')
}

export function getActionModeLabel (entry: ActivityLogEntry, t: TranslateFn): string {
    if (entry.actionKind === 'exec') {
        return t('hud.modeExec')
    }
    if (entry.actionKind === 'input') {
        return t('hud.modeInput')
    }
    if (entry.actionKind === 'signal') {
        return t('hud.modeSignal')
    }
    if (entry.actionKind === 'read') {
        return t('hud.modeRead')
    }
    if (entry.actionKind === 'wait') {
        return t('hud.modeWait')
    }
    if (entry.actionKind === 'sftp_transfer') {
        return entry.tool === 'sftp_download' ? t('hud.modeSftpDownload') : t('hud.modeSftpUpload')
    }
    if (entry.actionKind === 'sftp_file') {
        return entry.tool === 'sftp_write' ? t('hud.modeSftpWrite') : t('hud.modeSftp')
    }
    if (entry.actionKind === 'session') {
        return t('hud.modeSession')
    }
    if (entry.actionKind === 'tab') {
        return t('hud.modeTab')
    }
    if (entry.actionKind === 'approval') {
        return t('hud.modeApproval')
    }
    return t('hud.modeSpace')
}

function statusClass (status: ActivityStatus): string {
    if (status === 'running') {
        return 'is-run'
    }
    if (status === 'ok') {
        return 'is-ok'
    }
    if (status === 'timeout' || status === 'denied') {
        return 'is-warn'
    }
    if (status === 'error') {
        return 'is-err'
    }
    return 'is-muted'
}

/**
 * Interactive floating HUD rendered in Agent Spaces showing live command typing,
 * keycaps, buffer scan beams, wait radar, and SFTP flow directions.
 */
export class AgentManipulationHudController {
    private collapsed = false
    private lastEntryKey = ''
    private lastCueId = ''
    private cueTimer: ReturnType<typeof setTimeout> | null = null
    private tickTimer: ReturnType<typeof setInterval> | null = null
    private liveTimerEl: HTMLSpanElement | null = null
    private liveEntry: ActivityLogEntry | null = null

    constructor (private readonly callbacks: AgentHudCallbacks) {}

    sync (
        hudEl: HTMLElement,
        cueEl: HTMLElement,
        opts: {
            activeSpace: SpaceRecord | null
            enabled: boolean
            drawerOpen: boolean
            activityLog: ActivityLogStore
            t: TranslateFn
        },
    ): void {
        const { activeSpace, enabled, drawerOpen, activityLog, t } = opts
        if (!activeSpace || activeSpace.kind !== 'agent' || !enabled || drawerOpen) {
            this.hide(hudEl, cueEl)
            return
        }

        const activeEntry = activityLog.getActiveForSpace(activeSpace.id)
        const latest = activeEntry ?? activityLog.getLatestForSpace(activeSpace.id)
        const recent = activityLog.getRecentForSpace(activeSpace.id, 3)
            .filter(item => !latest || item.id !== latest.id)
            .slice(0, 2)
        const count = activityLog.countForSpace(activeSpace.id)

        if (!latest) {
            this.hide(hudEl, cueEl)
            return
        }

        this.liveEntry = activeEntry
        this.syncCue(cueEl, activeEntry)
        this.syncTicker()

        const nextKey = [
            activeSpace.id,
            latest.id,
            latest.status,
            latest.exitCode ?? '',
            latest.outputPreview?.slice(0, 48) ?? '',
            recent.map(r => `${r.id}:${r.status}`).join(','),
            count,
            this.collapsed ? 'c' : 'e',
            t('hud.modeExec'),
        ].join('|')

        hudEl.style.display = 'flex'
        hudEl.style.setProperty('--ts-accent', activeSpace.color)
        hudEl.classList.toggle('is-collapsed', this.collapsed)
        hudEl.classList.toggle('is-running', latest.status === 'running')

        if (this.lastEntryKey === nextKey && hudEl.childElementCount > 0) {
            if (!this.liveTimerEl && activeEntry) {
                this.liveTimerEl = hudEl.querySelector('.ts-hud-status, .ts-hud-timer') as HTMLSpanElement | null
            }
            if (this.liveTimerEl && activeEntry) {
                this.liveTimerEl.textContent = formatDurationCompact(Date.now() - activeEntry.startedAt)
            }
            return
        }
        this.lastEntryKey = nextKey
        this.liveTimerEl = null

        if (this.collapsed) {
            this.renderCollapsed(hudEl, activeSpace, latest, recent, count, t)
            return
        }
        this.renderExpanded(hudEl, activeSpace, latest, recent, count, t)
    }

    hide (hudEl: HTMLElement, cueEl: HTMLElement): void {
        hudEl.style.display = 'none'
        cueEl.style.display = 'none'
        cueEl.className = 'ts-agent-manip-cue'
        this.lastEntryKey = ''
        this.liveEntry = null
        this.liveTimerEl = null
        this.clearTicker()
        this.clearCueTimer()
    }

    dispose (): void {
        this.clearTicker()
        this.clearCueTimer()
    }

    private renderCollapsed (
        hudEl: HTMLElement,
        space: SpaceRecord,
        latest: ActivityLogEntry,
        recent: ActivityLogEntry[],
        count: number,
        t: TranslateFn,
    ): void {
        const pill = document.createElement('button')
        pill.type = 'button'
        pill.className = `ts-hud-pill ${statusClass(latest.status)}`
        pill.title = t('hud.expandTitle')
        pill.addEventListener('click', () => {
            this.collapsed = false
            this.lastEntryKey = ''
            hudEl.classList.remove('is-collapsed')
            this.renderExpanded(hudEl, space, latest, recent, count, t)
        })

        const dot = document.createElement('span')
        dot.className = `ts-hud-dot ${statusClass(latest.status)}`
        const mode = document.createElement('span')
        mode.className = 'ts-hud-pill-mode'
        mode.appendChild(wrapSvgIcon(createActionKindSvg(latest.actionKind, latest.tool)))
        const modeText = document.createElement('span')
        modeText.textContent = getActionModeLabel(latest, t)
        mode.appendChild(modeText)

        const metric = document.createElement('span')
        metric.className = 'ts-hud-timer ts-mono'
        metric.textContent = latest.status === 'running'
            ? formatDurationCompact(Date.now() - latest.startedAt)
            : (count > 0 ? String(count) : getStatusBadgeLabel(latest, t))
        if (latest.status === 'running') {
            this.liveTimerEl = metric
        }

        const expand = document.createElement('span')
        expand.className = 'ts-hud-expand-mark'
        expand.textContent = '+'
        pill.append(dot, mode, metric, expand)
        hudEl.replaceChildren(pill)
    }

    private renderExpanded (
        hudEl: HTMLElement,
        space: SpaceRecord,
        latest: ActivityLogEntry,
        recent: ActivityLogEntry[],
        count: number,
        t: TranslateFn,
    ): void {
        const head = document.createElement('div')
        head.className = 'ts-hud-head'

        const left = document.createElement('div')
        left.className = 'ts-hud-head-left'
        const dot = document.createElement('span')
        dot.className = `ts-hud-dot ${statusClass(latest.status)}`
        const mode = document.createElement('span')
        mode.className = 'ts-hud-mode'
        mode.appendChild(wrapSvgIcon(createActionKindSvg(latest.actionKind, latest.tool)))
        const modeText = document.createElement('span')
        modeText.textContent = getActionModeLabel(latest, t)
        mode.appendChild(modeText)
        left.append(dot, mode)

        if (latest.tabLabel || latest.target) {
            const targetChip = document.createElement('span')
            targetChip.className = 'ts-hud-chip ts-mono'
            targetChip.textContent = latest.tabLabel && latest.target
                ? `${latest.tabLabel} · ${latest.target}`
                : (latest.tabLabel ?? latest.target ?? '')
            left.appendChild(targetChip)
        }

        const right = document.createElement('div')
        right.className = 'ts-hud-head-right'

        const statusBadge = document.createElement('span')
        statusBadge.className = `ts-hud-status ts-mono ${statusClass(latest.status)}`
        if (latest.status === 'running') {
            statusBadge.textContent = formatDurationCompact(Date.now() - latest.startedAt)
            this.liveTimerEl = statusBadge
        } else {
            statusBadge.textContent = getStatusBadgeLabel(latest, t)
        }

        const logBtn = document.createElement('button')
        logBtn.type = 'button'
        logBtn.className = 'ts-hud-icon-btn'
        logBtn.title = t('hud.openLogTitle')
        logBtn.setAttribute('aria-label', t('hud.openLogTitle'))
        logBtn.appendChild(wrapSvgIcon(createHistorySvg()))
        const countEl = document.createElement('span')
        countEl.className = 'ts-mono'
        countEl.textContent = String(count)
        logBtn.appendChild(countEl)
        logBtn.addEventListener('click', ev => {
            ev.stopPropagation()
            this.callbacks.onOpenTimeline(space.id, latest.id)
        })

        const minBtn = document.createElement('button')
        minBtn.type = 'button'
        minBtn.className = 'ts-hud-icon-btn'
        minBtn.textContent = '–'
        minBtn.title = t('hud.collapseTitle')
        minBtn.setAttribute('aria-label', t('hud.collapseTitle'))
        minBtn.addEventListener('click', ev => {
            ev.stopPropagation()
            this.collapsed = true
            this.lastEntryKey = ''
            hudEl.classList.add('is-collapsed')
            this.renderCollapsed(hudEl, space, latest, recent, count, t)
        })

        right.append(statusBadge, logBtn, minBtn)
        head.append(left, right)

        const stage = document.createElement('button')
        stage.type = 'button'
        stage.className = 'ts-hud-stage'
        stage.title = t('hud.openLogTitle')
        stage.addEventListener('click', () => {
            this.callbacks.onOpenTimeline(space.id, latest.id)
        })
        stage.appendChild(this.buildStageContent(latest, t))

        const nodes: HTMLElement[] = [head, stage]

        if (recent.length > 0) {
            const trail = document.createElement('div')
            trail.className = 'ts-hud-trail'
            for (const item of recent) {
                const row = document.createElement('button')
                row.type = 'button'
                row.className = 'ts-hud-trail-row'
                row.addEventListener('click', () => {
                    this.callbacks.onOpenTimeline(space.id, item.id)
                })
                const timeEl = document.createElement('span')
                timeEl.className = 'ts-hud-trail-time ts-mono'
                timeEl.textContent = formatClockTime(item.startedAt)
                const textEl = document.createElement('span')
                textEl.className = 'ts-hud-trail-text'
                textEl.textContent = item.command || item.path || item.summary
                const stateEl = document.createElement('span')
                stateEl.className = `ts-hud-trail-state ts-mono ${statusClass(item.status)}`
                stateEl.textContent = getStatusBadgeLabel(item, t)
                row.append(timeEl, textEl, stateEl)
                trail.appendChild(row)
            }
            nodes.push(trail)
        }

        hudEl.replaceChildren(...nodes)
    }

    private buildStageContent (entry: ActivityLogEntry, t: TranslateFn): HTMLElement {
        const box = document.createElement('div')
        box.className = 'ts-hud-stage-inner'

        if (entry.actionKind === 'exec') {
            const line = document.createElement('div')
            line.className = 'ts-hud-cmd-line ts-mono'
            const prompt = document.createElement('span')
            prompt.className = 'ts-hud-prompt'
            prompt.textContent = '$ '
            const cmd = document.createElement('span')
            cmd.className = 'ts-hud-cmd-text'
            cmd.textContent = entry.command || entry.summary
            line.append(prompt, cmd)
            if (entry.status === 'running') {
                const cursor = document.createElement('span')
                cursor.className = 'ts-hud-cursor'
                cursor.textContent = '▊'
                line.appendChild(cursor)
            }
            box.appendChild(line)
            const firstOut = firstNonEmptyLine(entry.outputPreview)
            if (firstOut && entry.status !== 'running') {
                const out = document.createElement('div')
                out.className = 'ts-hud-output-line ts-mono'
                out.textContent = firstOut
                box.appendChild(out)
            }
            return box
        }

        if (entry.actionKind === 'input' || entry.actionKind === 'signal') {
            const row = document.createElement('div')
            row.className = 'ts-hud-keycaps'
            const caps = entry.inputKeycaps && entry.inputKeycaps.length > 0
                ? entry.inputKeycaps
                : [entry.summary]
            for (let i = 0; i < caps.length; i++) {
                if (i > 0) {
                    const plus = document.createElement('span')
                    plus.className = 'ts-hud-key-sep'
                    plus.textContent = '+'
                    row.appendChild(plus)
                }
                const kbd = document.createElement('kbd')
                kbd.className = 'ts-hud-keycap ts-mono'
                kbd.textContent = caps[i]
                row.appendChild(kbd)
            }
            box.appendChild(row)
            return box
        }

        if (entry.actionKind === 'read') {
            const label = document.createElement('div')
            label.className = 'ts-hud-meta-line ts-mono'
            label.textContent = entry.lineRange
                ? t('hud.linesScanned', { range: entry.lineRange })
                : entry.summary
            const bar = document.createElement('div')
            bar.className = 'ts-hud-scan-bar'
            const pulse = document.createElement('span')
            pulse.className = 'ts-hud-scan-pulse'
            bar.appendChild(pulse)
            box.append(label, bar)
            return box
        }

        if (entry.actionKind === 'wait') {
            const label = document.createElement('div')
            label.className = 'ts-hud-meta-line ts-mono'
            if (entry.pattern) {
                label.textContent = entry.matched
                    ? t('hud.patternMatched', { pattern: entry.pattern })
                    : t('hud.patternWait', { pattern: entry.pattern })
            } else {
                label.textContent = t('hud.idleWait')
            }
            const bar = document.createElement('div')
            bar.className = entry.status === 'running' ? 'ts-hud-radar-bar is-active' : 'ts-hud-radar-bar'
            const sweep = document.createElement('span')
            sweep.className = 'ts-hud-radar-sweep'
            bar.appendChild(sweep)
            box.append(label, bar)
            return box
        }

        if (entry.actionKind === 'sftp_transfer' || entry.actionKind === 'sftp_file') {
            const flow = document.createElement('div')
            flow.className = 'ts-hud-flow-line ts-mono'
            if (entry.actionKind === 'sftp_transfer') {
                const dir = document.createElement('span')
                dir.className = 'ts-hud-flow-dir'
                dir.textContent = entry.tool === 'sftp_download' ? t('hud.remoteToLocal') : t('hud.localToRemote')
                flow.appendChild(dir)
            }
            const pathEl = document.createElement('span')
            pathEl.className = 'ts-hud-cmd-text'
            pathEl.textContent = entry.path || entry.summary
            flow.appendChild(pathEl)
            if (entry.bytes !== null) {
                const sizeEl = document.createElement('span')
                sizeEl.className = 'ts-hud-size'
                sizeEl.textContent = formatBytesCompact(entry.bytes)
                flow.appendChild(sizeEl)
            }
            box.appendChild(flow)
            return box
        }

        const plain = document.createElement('div')
        plain.className = 'ts-hud-meta-line'
        plain.textContent = entry.summary
        box.appendChild(plain)
        return box
    }

    private syncCue (cueEl: HTMLElement, activeEntry: ActivityLogEntry | null): void {
        if (!activeEntry) {
            cueEl.style.display = 'none'
            return
        }
        cueEl.style.display = 'block'
        const isScan = activeEntry.actionKind === 'read'
        const isWait = activeEntry.actionKind === 'wait'
        const isSftp = activeEntry.actionKind === 'sftp_transfer' || activeEntry.actionKind === 'sftp_file'
        const kindClass = isScan ? 'is-scan' : (isWait ? 'is-wait' : (isSftp ? 'is-sftp' : 'is-pulse'))
        if (this.lastCueId !== activeEntry.id) {
            this.lastCueId = activeEntry.id
            cueEl.className = 'ts-agent-manip-cue'
            void cueEl.offsetWidth
            cueEl.className = `ts-agent-manip-cue ${kindClass}`
            this.clearCueTimer()
            this.cueTimer = setTimeout(() => {
                this.cueTimer = null
                if (!this.liveEntry) {
                    cueEl.style.display = 'none'
                }
            }, 900)
        }
    }

    private syncTicker (): void {
        if (this.liveEntry && !this.tickTimer) {
            this.tickTimer = setInterval(() => {
                if (this.liveEntry && this.liveTimerEl) {
                    this.liveTimerEl.textContent = formatDurationCompact(Date.now() - this.liveEntry.startedAt)
                }
            }, 100)
        } else if (!this.liveEntry) {
            this.clearTicker()
        }
    }

    private clearTicker (): void {
        if (this.tickTimer) {
            clearInterval(this.tickTimer)
            this.tickTimer = null
        }
    }

    private clearCueTimer (): void {
        if (this.cueTimer) {
            clearTimeout(this.cueTimer)
            this.cueTimer = null
        }
    }
}

/**
 * Right slide-over timeline drawer for inspecting timestamped agent activity
 * across both live and previously closed agent spaces.
 */
export class AgentTimelineDrawerController {
    private scope: TimelineScope = 'space'
    private selectedSpaceId: string | null = null
    private lastActiveSpaceId: string | null = null
    private filter: TimelineFilter = 'all'
    private searchQuery = ''
    private groupBursts = true
    private expandedId: string | null = null
    private expandedBurstIds = new Set<string>()
    private pendingScrollEntryId: string | null = null
    private pendingEnterAnim = false
    private enterAnimTimer: ReturnType<typeof setTimeout> | null = null
    private lastFilterSignature = ''
    private drawerElRef: HTMLElement | null = null

    private shellBuilt = false
    private titleEl: HTMLHeadingElement | null = null
    private countEl: HTMLSpanElement | null = null
    private scopeSpaceBtn: HTMLButtonElement | null = null
    private scopeAllBtn: HTMLButtonElement | null = null
    private groupToggleBtn: HTMLButtonElement | null = null
    private spaceSelectEl: HTMLSelectElement | null = null
    private searchInputEl: HTMLInputElement | null = null
    private searchClearBtn: HTMLButtonElement | null = null
    private jumpTopBtn: HTMLButtonElement | null = null
    private filterBtns = new Map<TimelineFilter, HTMLButtonElement>()
    private listEl: HTMLDivElement | null = null
    private footerEl: HTMLDivElement | null = null
    private lastRenderKey = ''
    private lastTriggerRefresh: (() => void) | null = null

    constructor (private readonly callbacks: TimelineDrawerCallbacks) {}

    open (opts: { scope: TimelineScope, spaceId: string | null, focusEntryId?: string | null }): void {
        this.scope = opts.scope
        this.selectedSpaceId = opts.spaceId
        this.lastActiveSpaceId = null
        this.pendingEnterAnim = true
        if (opts.focusEntryId) {
            this.expandedId = opts.focusEntryId
            this.pendingScrollEntryId = opts.focusEntryId
        }
        this.lastRenderKey = ''
    }

    sync (
        drawerEl: HTMLElement,
        opts: {
            open: boolean
            activeSpaceId: string | null
            liveSpaceIds: ReadonlySet<string>
            activityLog: ActivityLogStore
            t: TranslateFn
            onRerender: () => void
        },
    ): void {
        const { open, activeSpaceId, liveSpaceIds, activityLog, t, onRerender } = opts
        this.lastTriggerRefresh = onRerender
        this.drawerElRef = drawerEl

        if (!open) {
            this.lastActiveSpaceId = null
            this.clearEnterTimer()
            drawerEl.style.display = 'none'
            drawerEl.classList.remove('is-open', 'is-entering')
            return
        }

        this.ensureShell(drawerEl, t)
        drawerEl.style.display = 'flex'
        drawerEl.classList.add('is-open')

        if (this.scope === 'space' && activeSpaceId && this.lastActiveSpaceId && activeSpaceId !== this.lastActiveSpaceId) {
            // Follow live space switches made while the drawer is already open.
            this.selectedSpaceId = activeSpaceId
        }
        this.lastActiveSpaceId = activeSpaceId

        const summaries = activityLog.listSpaceSummaries(liveSpaceIds)
        if (this.scope === 'all' && this.selectedSpaceId && !summaries.some(s => s.spaceId === this.selectedSpaceId)) {
            this.selectedSpaceId = null
        }
        const resolvedSpaceId = this.scope === 'space'
            ? (this.selectedSpaceId ?? activeSpaceId)
            : this.selectedSpaceId

        const baseEntries = activityLog.query({
            spaceId: resolvedSpaceId || undefined,
            includeReads: true,
            search: this.searchQuery,
            limit: 300,
        })
        const counts: Record<TimelineFilter, number> = {
            all: baseEntries.length,
            actions: baseEntries.filter(e => e.actionKind !== 'read').length,
            sftp: baseEntries.filter(e => e.category === 'sftp').length,
            errors: baseEntries.filter(e => isErrorLikeEntry(e) || e.status === 'timeout' || e.status === 'denied').length,
        }
        const entries = baseEntries.filter(entry => {
            if (this.filter === 'actions') return entry.actionKind !== 'read'
            if (this.filter === 'sftp') return entry.category === 'sftp'
            if (this.filter === 'errors') return isErrorLikeEntry(entry) || entry.status === 'timeout' || entry.status === 'denied'
            return true
        })

        const filterSignature = `${this.scope}|${resolvedSpaceId ?? ''}|${this.filter}|${this.searchQuery}|${this.groupBursts ? 1 : 0}`
        const filterChanged = filterSignature !== this.lastFilterSignature
        if (filterChanged) {
            this.lastFilterSignature = filterSignature
            if (this.lastRenderKey !== '') {
                this.pendingEnterAnim = true
            }
        }

        const effectiveGrouping = this.groupBursts && this.searchQuery.trim().length === 0
        const renderKey = [
            filterSignature,
            effectiveGrouping ? 1 : 0,
            this.expandedId ?? '',
            Array.from(this.expandedBurstIds).sort().join(','),
            entries.map(e => `${e.id}:${e.status}:${e.endedAt ?? ''}:${e.exitCode ?? ''}`).join(','),
            summaries.map(s => `${s.spaceId}:${s.count}:${s.isLive ? 1 : 0}`).join(','),
            t('timeline.title'),
            activityLog.getRetentionDays(),
        ].join('|')

        if (this.lastRenderKey === renderKey) {
            return
        }
        this.lastRenderKey = renderKey

        if (this.pendingEnterAnim) {
            this.triggerEnterAnimation(drawerEl)
            this.pendingEnterAnim = false
        }

        const prevScrollTop = this.listEl?.scrollTop ?? 0
        this.updateHeaderAndFilters(entries.length, counts, summaries, t)
        this.renderEntries(entries, liveSpaceIds, effectiveGrouping, t)
        if (this.listEl) {
            if (this.pendingScrollEntryId) {
                const target = this.listEl.querySelector(`[data-entry-id="${escapeAttrValue(this.pendingScrollEntryId)}"]`) as HTMLElement | null
                if (target && typeof target.scrollIntoView === 'function') {
                    target.scrollIntoView({ block: 'nearest' })
                }
                this.pendingScrollEntryId = null
            } else if (filterChanged) {
                this.listEl.scrollTop = 0
            } else {
                this.listEl.scrollTop = prevScrollTop
            }
            this.syncJumpTopVisibility()
        }
        if (this.footerEl) {
            this.footerEl.textContent = t('timeline.retentionFooter', {
                days: activityLog.getRetentionDays(),
                count: activityLog.getTotalCount(),
            })
        }
    }

    private triggerEnterAnimation (drawerEl: HTMLElement): void {
        drawerEl.classList.remove('is-entering')
        void drawerEl.offsetWidth
        drawerEl.classList.add('is-entering')
        this.clearEnterTimer()
        this.enterAnimTimer = setTimeout(() => {
            this.enterAnimTimer = null
            this.drawerElRef?.classList.remove('is-entering')
        }, 380)
    }

    private clearEnterTimer (): void {
        if (this.enterAnimTimer) {
            clearTimeout(this.enterAnimTimer)
            this.enterAnimTimer = null
        }
    }

    private syncJumpTopVisibility (): void {
        if (!this.jumpTopBtn || !this.listEl) {
            return
        }
        this.jumpTopBtn.style.display = this.listEl.scrollTop > 140 ? 'inline-flex' : 'none'
    }

    private ensureShell (drawerEl: HTMLElement, t: TranslateFn): void {
        if (this.shellBuilt && drawerEl.firstElementChild?.classList.contains('ts-tl-head')) {
            return
        }
        this.shellBuilt = true
        this.filterBtns.clear()

        const head = document.createElement('div')
        head.className = 'ts-tl-head'
        const titleWrap = document.createElement('div')
        titleWrap.className = 'ts-tl-title-wrap'
        const title = document.createElement('h4')
        title.className = 'ts-tl-title'
        title.textContent = t('timeline.title')
        const count = document.createElement('span')
        count.className = 'ts-tl-count ts-mono'
        titleWrap.append(title, count)
        const closeBtn = document.createElement('button')
        closeBtn.type = 'button'
        closeBtn.className = 'ts-btn ts-btn-ghost ts-tl-close'
        closeBtn.appendChild(wrapSvgIcon(createCloseSvg()))
        closeBtn.setAttribute('aria-label', t('common.close'))
        closeBtn.addEventListener('click', () => this.callbacks.onClose())
        head.append(titleWrap, closeBtn)

        const controls = document.createElement('div')
        controls.className = 'ts-tl-controls'

        const topRow = document.createElement('div')
        topRow.className = 'ts-tl-ctrl-row'

        const scopeGroup = document.createElement('div')
        scopeGroup.className = 'ts-home-filters ts-tl-scope-group'
        const scopeSpaceBtn = document.createElement('button')
        scopeSpaceBtn.type = 'button'
        scopeSpaceBtn.className = 'ts-home-filter'
        scopeSpaceBtn.addEventListener('click', () => {
            this.scope = 'space'
            this.selectedSpaceId = null
            this.callbacks.onScopeChange('space')
            this.lastTriggerRefresh?.()
        })
        const scopeAllBtn = document.createElement('button')
        scopeAllBtn.type = 'button'
        scopeAllBtn.className = 'ts-home-filter'
        scopeAllBtn.addEventListener('click', () => {
            this.scope = 'all'
            this.selectedSpaceId = null
            this.callbacks.onScopeChange('all')
            this.lastTriggerRefresh?.()
        })
        scopeGroup.append(scopeSpaceBtn, scopeAllBtn)

        const groupToggleBtn = document.createElement('button')
        groupToggleBtn.type = 'button'
        groupToggleBtn.className = 'ts-btn ts-btn-ghost ts-tl-group-toggle'
        groupToggleBtn.addEventListener('click', () => {
            this.groupBursts = !this.groupBursts
            this.lastRenderKey = ''
            this.lastTriggerRefresh?.()
        })
        topRow.append(scopeGroup, groupToggleBtn)

        const spaceSelect = document.createElement('select')
        spaceSelect.className = 'ts-tl-select'
        spaceSelect.setAttribute('aria-label', t('timeline.allSpaces'))
        spaceSelect.addEventListener('change', () => {
            this.selectedSpaceId = spaceSelect.value || null
            this.callbacks.onSpaceFilterChange(this.selectedSpaceId)
            this.lastTriggerRefresh?.()
        })

        const searchBox = document.createElement('div')
        searchBox.className = 'ts-tl-search-box'
        const searchInput = document.createElement('input')
        searchInput.type = 'text'
        searchInput.className = 'ts-tl-search-input'
        searchInput.placeholder = t('timeline.searchPlaceholder')
        searchInput.setAttribute('aria-label', t('timeline.searchAria'))
        searchInput.addEventListener('input', () => {
            this.searchQuery = searchInput.value
            this.lastTriggerRefresh?.()
        })
        const searchClearBtn = document.createElement('button')
        searchClearBtn.type = 'button'
        searchClearBtn.className = 'ts-tl-search-clear'
        searchClearBtn.textContent = '×'
        searchClearBtn.style.display = 'none'
        searchClearBtn.setAttribute('aria-label', t('timeline.clearSearch'))
        searchClearBtn.title = t('timeline.clearSearch')
        searchClearBtn.addEventListener('click', () => {
            this.searchQuery = ''
            if (this.searchInputEl) {
                this.searchInputEl.value = ''
                this.searchInputEl.focus()
            }
            this.lastTriggerRefresh?.()
        })
        searchBox.append(searchInput, searchClearBtn)

        const filterBar = document.createElement('div')
        filterBar.className = 'ts-tl-ctrl-row'
        const filterRow = document.createElement('div')
        filterRow.className = 'ts-home-filters ts-tl-filter-row'
        const filterDefs: TimelineFilter[] = ['all', 'actions', 'sftp', 'errors']
        for (const id of filterDefs) {
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.className = id === 'errors' ? 'ts-home-filter is-err-filter' : 'ts-home-filter'
            btn.addEventListener('click', () => {
                this.filter = id
                this.lastTriggerRefresh?.()
            })
            this.filterBtns.set(id, btn)
            filterRow.appendChild(btn)
        }
        const jumpTopBtn = document.createElement('button')
        jumpTopBtn.type = 'button'
        jumpTopBtn.className = 'ts-btn ts-btn-ghost ts-tl-jump-top'
        jumpTopBtn.style.display = 'none'
        jumpTopBtn.addEventListener('click', () => {
            this.listEl?.scrollTo({ top: 0, behavior: 'smooth' })
        })
        filterBar.append(filterRow, jumpTopBtn)

        controls.append(topRow, spaceSelect, searchBox, filterBar)

        const list = document.createElement('div')
        list.className = 'ts-tl-list'
        list.tabIndex = 0
        list.addEventListener('scroll', () => this.syncJumpTopVisibility(), { passive: true })

        const footer = document.createElement('div')
        footer.className = 'ts-tl-footer ts-mono'

        this.titleEl = title
        this.countEl = count
        this.scopeSpaceBtn = scopeSpaceBtn
        this.scopeAllBtn = scopeAllBtn
        this.groupToggleBtn = groupToggleBtn
        this.spaceSelectEl = spaceSelect
        this.searchInputEl = searchInput
        this.searchClearBtn = searchClearBtn
        this.jumpTopBtn = jumpTopBtn
        this.listEl = list
        this.footerEl = footer
        drawerEl.replaceChildren(head, controls, list, footer)
    }

    private updateHeaderAndFilters (
        count: number,
        counts: Record<TimelineFilter, number>,
        summaries: ActivitySpaceSummary[],
        t: TranslateFn,
    ): void {
        if (this.titleEl) this.titleEl.textContent = t('timeline.title')
        if (this.countEl) this.countEl.textContent = String(count)
        if (this.scopeSpaceBtn) {
            this.scopeSpaceBtn.textContent = t('timeline.scopeCurrent')
            this.scopeSpaceBtn.classList.toggle('is-active', this.scope === 'space')
        }
        if (this.scopeAllBtn) {
            this.scopeAllBtn.textContent = t('timeline.scopeAll')
            this.scopeAllBtn.classList.toggle('is-active', this.scope === 'all')
        }
        if (this.groupToggleBtn) {
            const bypassed = this.searchQuery.trim().length > 0
            this.groupToggleBtn.textContent = t('timeline.groupBursts')
            this.groupToggleBtn.title = t('timeline.groupBurstsTitle')
            this.groupToggleBtn.setAttribute('aria-pressed', this.groupBursts && !bypassed ? 'true' : 'false')
            this.groupToggleBtn.classList.toggle('is-active', this.groupBursts && !bypassed)
            this.groupToggleBtn.disabled = bypassed
        }
        if (this.searchInputEl) {
            this.searchInputEl.placeholder = t('timeline.searchPlaceholder')
            this.searchInputEl.setAttribute('aria-label', t('timeline.searchAria'))
            if (this.searchInputEl.value !== this.searchQuery) {
                this.searchInputEl.value = this.searchQuery
            }
        }
        if (this.searchClearBtn) {
            this.searchClearBtn.style.display = this.searchQuery.length > 0 ? 'inline-flex' : 'none'
            this.searchClearBtn.setAttribute('aria-label', t('timeline.clearSearch'))
            this.searchClearBtn.title = t('timeline.clearSearch')
        }
        if (this.jumpTopBtn) {
            const label = document.createElement('span')
            label.textContent = t('timeline.jumpLatest')
            this.jumpTopBtn.replaceChildren(wrapSvgIcon(createChevronSvg('up')), label)
            this.jumpTopBtn.title = t('timeline.jumpLatestTitle')
        }
        if (this.spaceSelectEl) {
            this.spaceSelectEl.style.display = this.scope === 'all' ? 'block' : 'none'
            const opts: HTMLOptionElement[] = []
            const allOpt = document.createElement('option')
            allOpt.value = ''
            allOpt.textContent = t('timeline.allSpaces')
            opts.push(allOpt)
            for (const s of summaries) {
                const opt = document.createElement('option')
                opt.value = s.spaceId
                opt.textContent = s.isLive
                    ? `${s.spaceName} (${s.count})`
                    : `${s.spaceName} [${t('timeline.spaceClosedTag')}] (${s.count})`
                opts.push(opt)
            }
            this.spaceSelectEl.replaceChildren(...opts)
            this.spaceSelectEl.value = this.selectedSpaceId ?? ''
        }

        const filterLabels: Record<TimelineFilter, string> = {
            all: t('timeline.filterAll'),
            actions: t('timeline.filterActions'),
            sftp: t('timeline.filterSftp'),
            errors: t('timeline.filterErrors'),
        }
        for (const [id, btn] of this.filterBtns.entries()) {
            const labelSpan = document.createElement('span')
            labelSpan.textContent = filterLabels[id]
            const cntSpan = document.createElement('span')
            cntSpan.className = 'ts-tl-filter-count ts-mono'
            cntSpan.textContent = String(counts[id])
            btn.replaceChildren(labelSpan, cntSpan)
            btn.classList.toggle('is-active', this.filter === id)
            if (id === 'errors') {
                btn.classList.toggle('has-errors', counts.errors > 0)
            }
        }
    }

    private renderEntries (
        entries: ActivityLogEntry[],
        liveSpaceIds: ReadonlySet<string>,
        enableGrouping: boolean,
        t: TranslateFn,
    ): void {
        if (!this.listEl) {
            return
        }
        if (entries.length === 0) {
            const empty = document.createElement('div')
            empty.className = 'ts-tl-empty'
            empty.textContent = t('timeline.empty')
            this.listEl.replaceChildren(empty)
            return
        }

        const dateCounts = new Map<string, number>()
        for (const e of entries) {
            const key = formatDateKey(e.startedAt)
            dateCounts.set(key, (dateCounts.get(key) ?? 0) + 1)
        }

        const items = groupTimelineEntries(entries, {
            enabled: enableGrouping,
            expandedId: this.expandedId,
        })

        const nodes: HTMLElement[] = []
        let lastDate = ''
        let animIndex = 0
        for (const item of items) {
            const ts = item.kind === 'entry' ? item.entry.startedAt : item.endedAt
            const dateKey = formatDateKey(ts)
            if (dateKey !== lastDate) {
                lastDate = dateKey
                const sep = document.createElement('div')
                sep.className = 'ts-tl-date-sep ts-mono'
                const dLabel = document.createElement('span')
                dLabel.textContent = dateKey
                const dCount = document.createElement('span')
                dCount.className = 'ts-tl-date-count'
                dCount.textContent = String(dateCounts.get(dateKey) ?? 0)
                sep.append(dLabel, dCount)
                nodes.push(sep)
            }
            if (item.kind === 'burst') {
                nodes.push(this.buildBurstNode(item, liveSpaceIds.has(item.spaceId), t, animIndex++))
            } else {
                nodes.push(this.buildEntryNode(item.entry, liveSpaceIds.has(item.entry.spaceId), t, animIndex++))
            }
        }
        this.listEl.replaceChildren(...nodes)
    }

    private buildBurstNode (
        burst: Extract<TimelineRenderItem, { kind: 'burst' }>,
        isLiveSpace: boolean,
        t: TranslateFn,
        index: number,
    ): HTMLDivElement {
        const isExpanded = this.expandedBurstIds.has(burst.id) || burst.autoExpanded
        const wrap = document.createElement('div')
        wrap.className = isExpanded ? 'ts-tl-burst is-expanded' : 'ts-tl-burst'
        wrap.style.setProperty('--ts-tl-stagger', `${Math.min(index, 6) * 12}ms`)

        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'ts-tl-burst-head'
        btn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false')
        btn.addEventListener('click', () => {
            if (isExpanded) {
                this.expandedBurstIds.delete(burst.id)
                if (burst.autoExpanded) {
                    this.expandedId = null
                }
            } else {
                this.expandedBurstIds.add(burst.id)
            }
            this.lastRenderKey = ''
            this.lastTriggerRefresh?.()
        })

        const top = document.createElement('div')
        top.className = 'ts-tl-row-top'
        const time = document.createElement('span')
        time.className = 'ts-tl-time ts-mono'
        time.textContent = `${formatClockTime(burst.startedAt)}–${formatClockTime(burst.endedAt)}`
        const dot = document.createElement('span')
        dot.className = 'ts-hud-dot is-ok'
        const kind = document.createElement('span')
        kind.className = 'ts-tl-kind ts-mono'
        kind.textContent = burst.burstKind === 'sftp' ? t('timeline.kindSftp') : t('timeline.kindRead')
        const spacer = document.createElement('span')
        spacer.className = 'ts-tl-spacer'
        const dur = document.createElement('span')
        dur.className = 'ts-tl-dur-inline ts-mono'
        dur.textContent = formatDurationCompact(burst.totalDurationMs)
        const cue = document.createElement('span')
        cue.className = 'ts-tl-badge ts-mono'
        cue.textContent = isExpanded
            ? `${t('timeline.burstCollapse')} ▴`
            : `${t('timeline.burstExpand', { count: burst.entries.length })} ▾`
        top.append(time, dot, kind, spacer, dur, cue)

        const main = document.createElement('div')
        main.className = 'ts-tl-burst-summary'
        const title = document.createElement('span')
        title.className = 'ts-tl-burst-title'
        title.textContent = burst.burstKind === 'sftp'
            ? t('timeline.burstSftpTitle', { count: burst.entries.length })
            : t('timeline.burstReadTitle', { count: burst.entries.length })
        main.appendChild(title)
        if (burst.totalBytes > 0) {
            const bytesPill = document.createElement('span')
            bytesPill.className = 'ts-tl-size-pill ts-mono'
            bytesPill.textContent = formatBytesCompact(burst.totalBytes)
            main.appendChild(bytesPill)
        }

        const meta = document.createElement('div')
        meta.className = 'ts-tl-row-meta ts-mono'
        if (burst.previewNames.length > 0) {
            const names = document.createElement('span')
            names.className = 'ts-tl-burst-names'
            const remain = Math.max(0, burst.entries.length - burst.previewNames.length)
            names.textContent = remain > 0
                ? `${burst.previewNames.join(', ')} ${t('timeline.burstMore', { count: remain })}`
                : burst.previewNames.join(', ')
            meta.appendChild(names)
        }
        const spaceTag = document.createElement('span')
        spaceTag.className = 'ts-tl-meta-space'
        spaceTag.textContent = isLiveSpace
            ? burst.spaceName
            : `${burst.spaceName} [${t('timeline.spaceClosedTag')}]`
        meta.appendChild(spaceTag)

        btn.append(top, main, meta)
        wrap.appendChild(btn)

        if (isExpanded) {
            const children = document.createElement('div')
            children.className = 'ts-tl-burst-children'
            for (let i = 0; i < burst.entries.length; i++) {
                children.appendChild(this.buildEntryNode(burst.entries[i], isLiveSpace, t, i))
            }
            wrap.appendChild(children)
        }
        return wrap
    }

    private buildEntryNode (
        entry: ActivityLogEntry,
        isLiveSpace: boolean,
        t: TranslateFn,
        index: number,
    ): HTMLDivElement {
        const expanded = this.expandedId === entry.id
        const stCls = entryStatusClass(entry)
        const wrap = document.createElement('div')
        const classes = ['ts-tl-item', stCls]
        if (expanded) classes.push('is-expanded')
        wrap.className = classes.join(' ')
        wrap.dataset.entryId = entry.id
        wrap.style.setProperty('--ts-tl-stagger', `${Math.min(index, 6) * 12}ms`)

        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'ts-tl-row'
        btn.setAttribute('aria-expanded', expanded ? 'true' : 'false')
        btn.addEventListener('click', () => {
            this.expandedId = expanded ? null : entry.id
            this.lastRenderKey = ''
            this.lastTriggerRefresh?.()
        })

        const top = document.createElement('div')
        top.className = 'ts-tl-row-top'
        const time = document.createElement('span')
        time.className = 'ts-tl-time ts-mono'
        time.textContent = formatClockTime(entry.startedAt)
        const dot = document.createElement('span')
        dot.className = `ts-hud-dot ${stCls}`
        const kind = document.createElement('span')
        kind.className = `ts-tl-kind ts-mono is-${entry.actionKind}`
        kind.textContent = getKindPillLabel(entry, t)
        const spacer = document.createElement('span')
        spacer.className = 'ts-tl-spacer'
        const durInline = document.createElement('span')
        durInline.className = 'ts-tl-dur-inline ts-mono'
        durInline.textContent = formatDurationCompact(
            entry.status === 'running' ? Date.now() - entry.startedAt : entry.durationMs,
        )
        const badge = document.createElement('span')
        badge.className = `ts-tl-badge ts-mono ${stCls}`
        badge.textContent = getStatusBadgeLabel(entry, t)
        const chevron = document.createElement('span')
        chevron.className = 'ts-tl-chevron'
        chevron.setAttribute('aria-hidden', 'true')
        chevron.textContent = expanded ? '▾' : '▸'
        top.append(time, dot, kind, spacer, durInline, badge, chevron)

        const body = this.buildPrimaryBody(entry, t)

        const nodes: HTMLElement[] = [top, body]

        const firstOut = entry.actionKind === 'exec' && entry.status !== 'running'
            ? firstNonEmptyLine(entry.outputPreview)
            : null
        if (firstOut && !expanded) {
            const outLine = document.createElement('div')
            outLine.className = isErrorLikeEntry(entry) ? 'ts-tl-row-output is-err ts-mono' : 'ts-tl-row-output ts-mono'
            outLine.textContent = firstOut
            nodes.push(outLine)
        }

        const metaParts: HTMLElement[] = []
        if (this.scope === 'all') {
            const spaceTag = document.createElement('span')
            spaceTag.textContent = isLiveSpace
                ? entry.spaceName
                : `${entry.spaceName} [${t('timeline.spaceClosedTag')}]`
            metaParts.push(spaceTag)
        }
        if (entry.tabLabel) {
            if (metaParts.length > 0) {
                const sep = document.createElement('span')
                sep.className = 'ts-tl-meta-sep'
                sep.textContent = '·'
                metaParts.push(sep)
            }
            const tabEl = document.createElement('span')
            tabEl.textContent = entry.target ? `${entry.tabLabel} · ${entry.target}` : entry.tabLabel
            metaParts.push(tabEl)
        }
        if (this.scope === 'all') {
            const toolTag = document.createElement('span')
            toolTag.className = 'ts-tl-meta-tool'
            toolTag.textContent = entry.tool
            metaParts.push(toolTag)
        }
        if (metaParts.length > 0) {
            const meta = document.createElement('div')
            meta.className = 'ts-tl-row-meta ts-mono'
            meta.append(...metaParts)
            nodes.push(meta)
        }

        btn.append(...nodes)
        wrap.appendChild(btn)

        if (expanded) {
            wrap.appendChild(this.buildDetailNode(entry, t))
        }
        return wrap
    }

    private buildPrimaryBody (entry: ActivityLogEntry, t: TranslateFn): HTMLDivElement {
        const body = document.createElement('div')
        body.className = 'ts-tl-row-summary ts-mono'

        if (entry.actionKind === 'exec') {
            const prompt = document.createElement('span')
            prompt.className = 'ts-tl-prompt'
            prompt.textContent = '$ '
            const cmd = document.createElement('span')
            cmd.className = 'ts-tl-primary-text'
            cmd.textContent = entry.command || entry.summary
            body.append(prompt, cmd)
            return body
        }

        if ((entry.actionKind === 'sftp_transfer' || entry.actionKind === 'sftp_file') && entry.path) {
            const glyph = document.createElement('span')
            glyph.className = 'ts-tl-path-glyph'
            glyph.appendChild(wrapSvgIcon(createActionKindSvg(entry.actionKind, entry.tool)))
            const pathWrap = document.createElement('span')
            pathWrap.className = 'ts-tl-path-wrap'
            const { dir, name } = splitPathParts(entry.path)
            if (dir) {
                const dirEl = document.createElement('span')
                dirEl.className = 'ts-tl-path-dir'
                dirEl.textContent = dir
                pathWrap.appendChild(dirEl)
            }
            const nameEl = document.createElement('span')
            nameEl.className = 'ts-tl-primary-text'
            nameEl.textContent = name
            pathWrap.appendChild(nameEl)
            body.append(glyph, pathWrap)
            if (entry.bytes !== null && Number.isFinite(entry.bytes)) {
                const sizePill = document.createElement('span')
                sizePill.className = 'ts-tl-size-pill ts-mono'
                sizePill.textContent = formatBytesCompact(entry.bytes)
                body.appendChild(sizePill)
            }
            return body
        }

        if ((entry.actionKind === 'input' || entry.actionKind === 'signal') && entry.inputKeycaps && entry.inputKeycaps.length > 0) {
            body.classList.add('is-keycaps')
            for (let i = 0; i < entry.inputKeycaps.length; i++) {
                if (i > 0) {
                    const sep = document.createElement('span')
                    sep.className = 'ts-hud-key-sep'
                    sep.textContent = '+'
                    body.appendChild(sep)
                }
                const kbd = document.createElement('kbd')
                kbd.className = 'ts-hud-keycap ts-tl-keycap ts-mono'
                kbd.textContent = entry.inputKeycaps[i]
                body.appendChild(kbd)
            }
            return body
        }

        const text = document.createElement('span')
        text.className = 'ts-tl-primary-text'
        if (entry.actionKind === 'read' && entry.lineRange) {
            text.textContent = t('hud.linesScanned', { range: entry.lineRange })
        } else if (entry.actionKind === 'wait') {
            if (entry.pattern) {
                text.textContent = entry.matched
                    ? t('hud.patternMatched', { pattern: entry.pattern })
                    : t('hud.patternWait', { pattern: entry.pattern })
            } else {
                text.textContent = t('hud.idleWait')
            }
        } else {
            text.textContent = entry.command || entry.path || entry.lineRange || entry.pattern || entry.summary
        }
        body.appendChild(text)
        return body
    }

    private buildDetailNode (entry: ActivityLogEntry, t: TranslateFn): HTMLDivElement {
        const detail = document.createElement('div')
        detail.className = 'ts-tl-detail'

        const addLine = (label: string, value: string): void => {
            const row = document.createElement('div')
            row.className = 'ts-tl-detail-row'
            const k = document.createElement('span')
            k.className = 'ts-tl-detail-key'
            k.textContent = label
            const v = document.createElement('span')
            v.className = 'ts-tl-detail-val ts-mono'
            v.textContent = value
            row.append(k, v)
            detail.appendChild(row)
        }

        addLine(t('timeline.detailStarted'), formatTimestampFull(entry.startedAt))
        if (entry.endedAt) {
            addLine(t('timeline.detailEnded'), formatTimestampFull(entry.endedAt))
        }
        if (entry.durationMs !== null) {
            addLine(t('timeline.detailDuration'), formatDurationCompact(entry.durationMs))
        }
        if (entry.target) {
            addLine(t('timeline.detailTarget'), entry.paneIndex !== null ? `${entry.target} (pane ${entry.paneIndex})` : entry.target)
        }
        if (entry.lineRange) {
            addLine(t('timeline.detailLines'), entry.lineRange)
        }
        if (entry.pattern) {
            addLine(t('timeline.detailPattern'), entry.pattern)
        }
        if (entry.errorCode) {
            addLine(t('timeline.detailError'), entry.errorCode)
        }
        if (entry.inputKeycaps && entry.inputKeycaps.length > 0) {
            const row = document.createElement('div')
            row.className = 'ts-tl-detail-row'
            const k = document.createElement('span')
            k.className = 'ts-tl-detail-key'
            k.textContent = t('timeline.detailKeycaps')
            const capsWrap = document.createElement('div')
            capsWrap.className = 'ts-hud-keycaps'
            for (const cap of entry.inputKeycaps) {
                const kbd = document.createElement('kbd')
                kbd.className = 'ts-hud-keycap ts-mono'
                kbd.textContent = cap
                capsWrap.appendChild(kbd)
            }
            row.append(k, capsWrap)
            detail.appendChild(row)
        }

        if (entry.command) {
            detail.appendChild(this.buildCodeBlock(t('timeline.detailCommand'), entry.command, t('timeline.copyCommand')))
        }
        if (entry.path) {
            detail.appendChild(this.buildCodeBlock(t('timeline.detailPath'), entry.path, t('timeline.copyPath')))
        }
        if (entry.outputPreview) {
            detail.appendChild(this.buildCodeBlock(t('timeline.detailOutput'), entry.outputPreview, t('timeline.copyOutput')))
        }
        return detail
    }

    private buildCodeBlock (label: string, text: string, copyLabel: string): HTMLDivElement {
        const wrap = document.createElement('div')
        wrap.className = 'ts-tl-code-wrap'
        const bar = document.createElement('div')
        bar.className = 'ts-tl-code-bar'
        const lbl = document.createElement('span')
        lbl.textContent = label
        const copyBtn = document.createElement('button')
        copyBtn.type = 'button'
        copyBtn.className = 'ts-tl-copy-btn'
        copyBtn.textContent = copyLabel
        copyBtn.addEventListener('click', ev => {
            ev.stopPropagation()
            this.callbacks.onCopyText(text)
        })
        bar.append(lbl, copyBtn)
        const pre = document.createElement('pre')
        pre.className = 'ts-tl-pre ts-mono'
        pre.textContent = text
        wrap.append(bar, pre)
        return wrap
    }
}

function firstNonEmptyLine (text: string | null | undefined): string | null {
    if (!text) {
        return null
    }
    const line = text.split('\n').find(item => item.trim().length > 0)
    return line ? line.trim().slice(0, 96) : null
}

function escapeAttrValue (value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}
