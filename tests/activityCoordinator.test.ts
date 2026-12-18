import assert from 'node:assert/strict'
import test from 'node:test'
import {
    AgentActivityCoordinator,
    runWithoutStealingTabSelection,
} from '../src/core/activityCoordinator'
import { EN_MESSAGES } from '../src/i18n/en'
import { KO_MESSAGES } from '../src/i18n/ko'
import { TABBY_SPACE_CSS } from '../src/ui/styles'

test('AgentActivityCoordinator holds busy steady across consecutive tool calls without blinking false in between', async () => {
    const events: Array<{ spaceId: string, busy: boolean, tool: string | null, summary: string | null }> = []
    const timers = new Map<number, { fn: () => void, delayMs: number }>()
    let nextId = 1

    const coord = new AgentActivityCoordinator(
        (spaceId, patch) => {
            events.push({
                spaceId,
                busy: Boolean(patch.busy),
                tool: patch.tool ?? null,
                summary: patch.summary ?? null,
            })
        },
        {
            holdMs: 550,
            setTimer: (fn, delayMs) => {
                const id = nextId++
                timers.set(id, { fn, delayMs })
                return id as unknown as ReturnType<typeof setTimeout>
            },
            clearTimer: handle => {
                timers.delete(handle as unknown as number)
            },
        },
    )

    // Tool 1 runs and finishes -> schedules hold timer instead of immediately dropping busy to false.
    await coord.run('space-a1', 'exec_command', 'uname -a', async () => 'ok1')
    assert.equal(events.length, 1)
    assert.deepEqual(events[0], { spaceId: 'space-a1', busy: true, tool: 'exec_command', summary: 'uname -a' })
    assert.equal(timers.size, 1)

    // Tool 2 starts before hold expires -> cancels hold timer, updates summary, never emitted busy=false!
    await coord.run('space-a1', 'tab_read', 'Read output', async () => 'ok2')
    assert.equal(events.filter(e => !e.busy).length, 0, 'busy must never blink false between consecutive tools')
    assert.equal(events[events.length - 1].tool, 'tab_read')
    assert.equal(timers.size, 1)

    // Hold timer finally expires after agent goes idle -> transitions cleanly to busy=false once.
    const pending = Array.from(timers.entries())[0]
    timers.delete(pending[0])
    pending[1].fn()
    assert.deepEqual(events[events.length - 1], { spaceId: 'space-a1', busy: false, tool: null, summary: null })
})

test('AgentActivityCoordinator reference-counts concurrent operations and clears immediately on takeover or dispose', async () => {
    const events: Array<{ spaceId: string, busy: boolean, tool: string | null }> = []
    const timers = new Map<number, () => void>()
    let nextId = 1

    const coord = new AgentActivityCoordinator(
        (spaceId, patch) => {
            events.push({ spaceId, busy: Boolean(patch.busy), tool: patch.tool ?? null })
        },
        {
            holdMs: 500,
            setTimer: fn => {
                const id = nextId++
                timers.set(id, fn)
                return id as unknown as ReturnType<typeof setTimeout>
            },
            clearTimer: handle => {
                timers.delete(handle as unknown as number)
            },
        },
    )

    let finishFirst!: () => void
    let finishSecond!: () => void
    const p1 = coord.run('space-a1', 'exec_command', 'cmd1', () => new Promise<void>(r => { finishFirst = r }))
    const p2 = coord.run('space-a1', 'sftp_ls', 'cmd2', () => new Promise<void>(r => { finishSecond = r }))

    finishFirst()
    await p1
    // Second op is still in flight -> no release timer scheduled yet and busy remains true.
    assert.equal(timers.size, 0)
    assert.equal(events.every(e => e.busy), true)

    finishSecond()
    await p2
    assert.equal(timers.size, 1)

    // User takes control -> clearSpace cancels pending timer and immediately clears busy.
    coord.clearSpace('space-a1')
    assert.equal(timers.size, 0)
    assert.deepEqual(events[events.length - 1], { spaceId: 'space-a1', busy: false, tool: null })

    // Stale in-flight op settled AFTER clearSpace + new op must not reset or extend the new slot.
    let finishStale!: () => void
    const stalePromise = coord.run('space-a1', 'exec_command', 'stale', () => new Promise<void>(r => { finishStale = r }))
    coord.clearSpace('space-a1')
    await coord.run('space-a1', 'tab_read', 'fresh', async () => {})
    assert.equal(timers.size, 1)
    const freshTimerHandle = Array.from(timers.keys())[0]

    finishStale()
    await stalePromise
    assert.equal(timers.size, 1)
    assert.equal(Array.from(timers.keys())[0], freshTimerHandle, 'stale op must not replace fresh release timer')
})

test('runWithoutStealingTabSelection blocks AppService.selectTab hijack and restores DOM focus on background agent opens', async () => {
    const userTab = { id: 'user-tab' }
    let focusedCount = 0
    let blurredCount = 0
    const agentTab = {
        id: 'agent-tab',
        emitFocused: () => { focusedCount++ },
        emitBlurred: () => { blurredCount++ },
        getAllTabs: () => [],
    }

    let currentActive: any = userTab
    const selectedHistory: any[] = []
    const mockApp = {
        get activeTab () {
            return currentActive
        },
        selectTab (tab: any) {
            currentActive = tab
            selectedHistory.push(tab)
        },
    }

    let activeDomEl: any = {
        id: 'user-rail-btn',
        isConnected: true,
        focusCalls: 0,
        focus () {
            this.focusCalls++
            activeDomEl = this
        },
    }
    const userFocusedRef = activeDomEl
    const hiddenXtermTextarea = {
        id: 'bg-xterm',
        isConnected: true,
        focus () {
            activeDomEl = this
        },
    }

    const opened = await runWithoutStealingTabSelection({
        app: mockApp,
        isBackgroundSpace: true,
        getActiveElement: () => activeDomEl,
        openFn: async () => {
            // Simulate Tabby AppService.addTabRaw calling this.selectTab(newTab) and xterm calling frontend.focus().
            mockApp.selectTab(agentTab)
            hiddenXtermTextarea.focus()
            return agentTab
        },
    })

    assert.equal(opened, agentTab)
    // User's activeTab was NEVER switched to agentTab!
    assert.equal(mockApp.activeTab, userTab)
    assert.deepEqual(selectedHistory, [])
    // Background tab still received focused$/blurred$ pulse so xterm attaches without activeTab hijack.
    assert.equal(focusedCount, 1)
    assert.equal(blurredCount, 1)
    // User's previously focused DOM element was restored after xterm stole focus.
    assert.equal(activeDomEl, userFocusedRef)
    assert.equal(userFocusedRef.focusCalls, 1)

    // Original app.selectTab is cleanly restored afterward.
    mockApp.selectTab(agentTab)
    assert.equal(mockApp.activeTab, agentTab)

    // Throwing inside openFn still restores both app.selectTab and stolen DOM focus, and allowed user tab switches pass through.
    currentActive = userTab
    activeDomEl = userFocusedRef
    userFocusedRef.focusCalls = 0
    const existingUserTab2 = { id: 'user-tab-2' }
    await assert.rejects(
        () => runWithoutStealingTabSelection({
            app: mockApp,
            isBackgroundSpace: true,
            getActiveElement: () => activeDomEl,
            canSelectDuringOpen: candidate => candidate === existingUserTab2,
            openFn: async () => {
                mockApp.selectTab(existingUserTab2)
                hiddenXtermTextarea.focus()
                throw new Error('open failed')
            },
        }),
        /open failed/,
    )
    assert.equal(mockApp.activeTab, existingUserTab2)
    assert.equal(activeDomEl, userFocusedRef)
    assert.equal(userFocusedRef.focusCalls, 1)
})

test('Rail busy CSS and i18n show steady blue LED + 동작중/RUN without inactive clicked-box background or border', () => {
    assert.equal((KO_MESSAGES as Record<string, string>)['rail.busyShort'], '동작중')
    assert.equal((EN_MESSAGES as Record<string, string>)['rail.busyShort'], 'RUN')

    // .ts-space-btn.is-agent-busy must NOT paint background-color or border-color (which mimicked a clicked tile).
    const busyRuleMatch = TABBY_SPACE_CSS.match(/\.ts-space-btn\.is-agent-busy\s*\{([^}]*)\}/)
    assert.ok(busyRuleMatch, 'expected .ts-space-btn.is-agent-busy rule in TABBY_SPACE_CSS')
    assert.doesNotMatch(busyRuleMatch[1], /background-color:/)
    assert.doesNotMatch(busyRuleMatch[1], /border-color:/)

    // Steady blue dot without pulsing ping animation.
    assert.match(TABBY_SPACE_CSS, /\.ts-space-btn\.is-agent-busy\s+\.ts-space-dot\s*\{[^}]*background-color:\s*var\(--ts-busy-blue/)
    assert.doesNotMatch(TABBY_SPACE_CSS, /animation:\s*ts-aurora-ping/)
})
