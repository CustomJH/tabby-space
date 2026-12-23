import {
    ApprovalDecision,
    ApprovalMode,
    ApprovalRequestInfo,
    SpaceError,
} from '../types'

interface PendingApprovalEntry {
    info: ApprovalRequestInfo
    resolve: (decision: ApprovalDecision) => void
    reject: (err: SpaceError) => void
    timer: ReturnType<typeof setTimeout>
}

type ApprovalListener = (pending: ApprovalRequestInfo[]) => void

export class ApprovalManager {
    private pending = new Map<string, PendingApprovalEntry>()
    private listeners = new Set<ApprovalListener>()
    private seq = 0

    subscribe (listener: ApprovalListener): () => void {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    getPending (): ApprovalRequestInfo[] {
        return Array.from(this.pending.values()).map(entry => ({ ...entry.info }))
    }

    /**
     * Resolves immediately when effective mode is `auto`; otherwise blocks until
     * the user decides in Tabby UI or the safety timeout expires (fail-closed).
     */
    async requestApproval (params: {
        effectiveMode: ApprovalMode
        timeoutSec: number
        spaceId: string
        spaceName: string
        tabLabel: string | null
        tool: string
        summary: string
        detail: string
        mandatory?: boolean
        signal?: AbortSignal
    }): Promise<ApprovalDecision> {
        if (params.effectiveMode === 'auto') {
            return 'allow'
        }
        if (params.signal?.aborted) {
            throw new SpaceError(
                'APPROVAL_DENIED',
                `MCP client disconnected before approval for ${params.tool} in space '${params.spaceName}'`,
                { spaceId: params.spaceId, tool: params.tool },
            )
        }

        const safeTimeoutSec = Number.isFinite(params.timeoutSec)
            ? Math.min(86_400, Math.max(5, Math.floor(params.timeoutSec)))
            : 50
        const timeoutMs = safeTimeoutSec * 1000
        const now = Date.now()
        const id = `appr-${++this.seq}-${now.toString(36)}`
        const info: ApprovalRequestInfo = {
            id,
            spaceId: params.spaceId,
            spaceName: params.spaceName,
            tabLabel: params.tabLabel,
            tool: params.tool,
            summary: params.summary,
            detail: params.detail,
            createdAt: now,
            expiresAt: now + timeoutMs,
            mandatory: Boolean(params.mandatory),
        }

        return new Promise<ApprovalDecision>((resolve, reject) => {
            const onAbort = (): void => {
                if (!this.pending.has(id)) {
                    return
                }
                clearTimeout(timer)
                this.pending.delete(id)
                this.emit()
                reject(new SpaceError(
                    'APPROVAL_DENIED',
                    `MCP client disconnected before approval for ${params.tool} in space '${params.spaceName}'`,
                    { approvalId: id, spaceId: params.spaceId, tool: params.tool },
                ))
            }
            const timer = setTimeout(() => {
                params.signal?.removeEventListener('abort', onAbort)
                if (!this.pending.has(id)) {
                    return
                }
                this.pending.delete(id)
                this.emit()
                reject(new SpaceError(
                    'APPROVAL_TIMEOUT',
                    `Approval timed out after ${safeTimeoutSec}s for ${params.tool} in space '${params.spaceName}'`,
                    { approvalId: id, spaceId: params.spaceId, tool: params.tool },
                ))
            }, timeoutMs)

            // Do not keep Node test processes alive on lingering approval timers.
            if (typeof timer.unref === 'function') {
                timer.unref()
            }

            params.signal?.addEventListener('abort', onAbort, { once: true })
            this.pending.set(id, {
                info,
                resolve: (decision) => {
                    params.signal?.removeEventListener('abort', onAbort)
                    resolve(decision)
                },
                reject: (err) => {
                    params.signal?.removeEventListener('abort', onAbort)
                    reject(err)
                },
                timer,
            })
            this.emit()
        })
    }

    decide (approvalId: string, decision: ApprovalDecision): boolean {
        const entry = this.pending.get(approvalId)
        if (!entry) {
            return false
        }
        clearTimeout(entry.timer)
        this.pending.delete(approvalId)
        this.emit()

        if (decision === 'deny') {
            entry.reject(new SpaceError(
                'APPROVAL_DENIED',
                `User denied ${entry.info.tool} in space '${entry.info.spaceName}'`,
                { approvalId, spaceId: entry.info.spaceId, tool: entry.info.tool },
            ))
        } else {
            const effectiveDecision: ApprovalDecision = entry.info.mandatory && decision === 'allow_space'
                ? 'allow'
                : decision
            entry.resolve(effectiveDecision)
        }
        return true
    }

    denyAllForSpace (spaceId: string, reason = 'Space control changed'): void {
        let changed = false
        for (const [id, entry] of this.pending.entries()) {
            if (entry.info.spaceId !== spaceId) {
                continue
            }
            clearTimeout(entry.timer)
            this.pending.delete(id)
            changed = true
            entry.reject(new SpaceError(
                'APPROVAL_DENIED',
                `${reason}: cancelled pending ${entry.info.tool}`,
                { approvalId: id, spaceId, tool: entry.info.tool },
            ))
        }
        if (changed) {
            this.emit()
        }
    }

    dispose (): void {
        for (const [id, entry] of this.pending.entries()) {
            clearTimeout(entry.timer)
            entry.reject(new SpaceError('APPROVAL_DENIED', 'Approval manager disposed', { approvalId: id }))
        }
        this.pending.clear()
        this.emit()
        this.listeners.clear()
    }

    private emit (): void {
        const list = this.getPending()
        for (const listener of this.listeners) {
            listener(list)
        }
    }
}
