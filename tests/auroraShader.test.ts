import assert from 'node:assert/strict'
import test from 'node:test'
import {
    AuroraWebglController,
    buildMeshDriftUniforms,
    clampAuroraDpr,
    computeAuroraBufferSize,
    MESH_DRIFT_DEFAULT_COLORS,
    MESH_DRIFT_FRAGMENT_SHADER,
    MESH_DRIFT_VERTEX_SHADER,
    resolveAuroraColorScheme,
    resolveMeshDriftColors,
    shouldAnimateAurora,
} from '../src/ui/auroraShader'
import { TABBY_SPACE_CSS } from '../src/ui/styles'
import { contrastRatio, deriveAuroraTokensForScheme, deriveThemePalette, mixRgb, RgbColor } from '../src/ui/themeSync'

function screenBlendChannel (base: number, top: number, alpha: number): number {
    const b = base / 255
    const t = (top / 255) * alpha
    return Math.round((1 - (1 - b) * (1 - t)) * 255)
}

function screenBlendRgb (base: RgbColor, top: RgbColor, alpha: number): RgbColor {
    return {
        r: screenBlendChannel(base.r, top.r, alpha),
        g: screenBlendChannel(base.g, top.g, alpha),
        b: screenBlendChannel(base.b, top.b, alpha),
    }
}

function multiplyBlendChannel (base: number, top: number, alpha: number): number {
    const b = base / 255
    const t = top / 255
    return Math.round(b * (1 - alpha * (1 - t)) * 255)
}

function multiplyBlendRgb (base: RgbColor, top: RgbColor, alpha: number): RgbColor {
    return {
        r: multiplyBlendChannel(base.r, top.r, alpha),
        g: multiplyBlendChannel(base.g, top.g, alpha),
        b: multiplyBlendChannel(base.b, top.b, alpha),
    }
}

test('MESH_DRIFT_FRAGMENT_SHADER preserves exact WebGL1 packed uniform contract and fullscreen triangle vertex shader', () => {
    assert.match(MESH_DRIFT_VERTEX_SHADER, /attribute\s+vec2\s+a_position;/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /uniform\s+vec3\s+u_colors\[8\];/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /uniform\s+vec4\s+u_scene;/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /uniform\s+vec4\s+u_shape;/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /uniform\s+vec4\s+u_surface;/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /uniform\s+vec4\s+u_finish;/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /uniform\s+vec4\s+u_transform;/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /uniform\s+vec4\s+u_space;/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /uniform\s+vec4\s+u_cursor;/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /uniform\s+vec4\s+u_rim;/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /float\s+grainHash\(vec2\s+p\)/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /vec3\s+shade\(vec2\s+uv,\s*vec2\s+p,\s*float\s+t\)/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /float\s+hairline\s*=/)
    assert.match(MESH_DRIFT_FRAGMENT_SHADER, /gl_FragColor\s*=\s*vec4\(outCol\s*\*\s*outAlpha,\s*outAlpha\);/)
})

test('buildMeshDriftUniforms packs exact 21st.dev Mesh drift recipe uniforms and cursor-off state', () => {
    assert.deepEqual(MESH_DRIFT_DEFAULT_COLORS, [
        [0.012, 0.071, 0.055],
        [0.055, 0.486, 0.353],
        [0.486, 0.898, 0.467],
        [0.957, 1.000, 0.780],
    ])

    const pack = buildMeshDriftUniforms({
        width: 1600,
        height: 900,
        dpr: 2,
        elapsedSeconds: 10,
        mode: 'busy',
        scheme: 'dark',
    })

    assert.equal(pack.colors.length, 24)
    assert.ok(Math.abs(pack.colors[0] - 0.012) < 1e-6)
    assert.ok(Math.abs(pack.colors[1] - 0.071) < 1e-6)
    assert.ok(Math.abs(pack.colors[2] - 0.055) < 1e-6)
    assert.ok(Math.abs(pack.colors[3] - 0.055) < 1e-6)
    assert.ok(Math.abs(pack.colors[4] - 0.486) < 1e-6)
    assert.ok(Math.abs(pack.colors[5] - 0.353) < 1e-6)
    assert.ok(Math.abs(pack.colors[6] - 0.486) < 1e-6)
    assert.ok(Math.abs(pack.colors[7] - 0.898) < 1e-6)
    assert.ok(Math.abs(pack.colors[8] - 0.467) < 1e-6)
    assert.ok(Math.abs(pack.colors[9] - 0.957) < 1e-6)
    assert.ok(Math.abs(pack.colors[10] - 1.000) < 1e-6)
    assert.ok(Math.abs(pack.colors[11] - 0.780) < 1e-6)
    for (let i = 12; i < 24; i++) {
        assert.equal(pack.colors[i], 0)
    }

    assert.equal(pack.scene[0], 1600)
    assert.equal(pack.scene[1], 900)
    assert.ok(Math.abs(pack.scene[2] - 7.3) < 1e-6)
    assert.equal(pack.scene[3], 4.0)
    assert.deepEqual(pack.shape, [1.16, 0.34, 0.50, 0.00])
    assert.deepEqual(pack.surface, [2.40, 1.16, 0.00, 1.00])
    assert.deepEqual(pack.finish, [0.00, 0.00, 0.000, 0.09])
    assert.deepEqual(pack.transform, [1453.0, 0.00, 0.00, 0.0])
    assert.deepEqual(pack.space, [0.00, 0.00, 0.00, 0.00])
    assert.deepEqual(pack.cursor, [0.00, 2.0, 0.65, 0.46])
    assert.equal(pack.rim[0], 2)
    assert.ok(pack.rim[1] > 0.2 && pack.rim[1] <= 0.3, `expected translucent busy fillAlpha, got ${pack.rim[1]}`)
    assert.ok(pack.rim[2] > pack.rim[1] && pack.rim[2] <= 0.6, `expected subtle hairline peak alpha > fillAlpha, got ${pack.rim[2]}`)
    assert.equal(pack.rim[3], 0)
})

test('clampAuroraDpr and computeAuroraBufferSize cap devicePixelRatio at 2, preserve aspect ratio on 5K/ultrawide, and guard zero sizes', () => {
    assert.equal(clampAuroraDpr(undefined), 1)
    assert.equal(clampAuroraDpr(0), 1)
    assert.equal(clampAuroraDpr(-2), 1)
    assert.equal(clampAuroraDpr(Number.NaN), 1)
    assert.equal(clampAuroraDpr(1.5), 1.5)
    assert.equal(clampAuroraDpr(2), 2)
    assert.equal(clampAuroraDpr(3.5), 2)

    assert.deepEqual(computeAuroraBufferSize(800, 450, 3), { width: 1600, height: 900, dpr: 2 })
    assert.deepEqual(computeAuroraBufferSize(800, 450, 1.25), { width: 1000, height: 563, dpr: 1.25 })
    assert.deepEqual(computeAuroraBufferSize(0, 450, 2), { width: 0, height: 0, dpr: 2 })
    assert.deepEqual(computeAuroraBufferSize(800, -10, 2), { width: 0, height: 0, dpr: 2 })

    // 5K / ultrawide Retina (3440x1440 @ 2x = 6880 > 4096) scales both axes proportionally so aspect ratio & 1px rim stay uniform.
    const ultra = computeAuroraBufferSize(3440, 1440, 2)
    assert.equal(ultra.width, 4096)
    assert.equal(ultra.height, Math.round(1440 * (4096 / 3440)))
    assert.ok(Math.abs((ultra.width / ultra.height) - (3440 / 1440)) < 0.002)
    assert.ok(Math.abs(ultra.dpr - (4096 / 3440)) < 1e-6)
})

test('shouldAnimateAurora pauses RAF loop when hidden, inactive, reduced-motion, no-animations, or context-lost', () => {
    const base = {
        active: true,
        hasSize: true,
        documentHidden: false,
        reducedMotion: false,
        noAnimationsClass: false,
        contentSkipped: false,
        contextLost: false,
    }
    assert.equal(shouldAnimateAurora(base), true)
    assert.equal(shouldAnimateAurora({ ...base, active: false }), false)
    assert.equal(shouldAnimateAurora({ ...base, hasSize: false }), false)
    assert.equal(shouldAnimateAurora({ ...base, documentHidden: true }), false)
    assert.equal(shouldAnimateAurora({ ...base, reducedMotion: true }), false)
    assert.equal(shouldAnimateAurora({ ...base, noAnimationsClass: true }), false)
    assert.equal(shouldAnimateAurora({ ...base, contentSkipped: true }), false)
    assert.equal(shouldAnimateAurora({ ...base, contextLost: true }), false)
})

test('resolveMeshDriftColors separates emerald AI ramp and amber delegated ramp while preserving terminal text contrast', () => {
    const darkAurora = resolveMeshDriftColors('busy', 'dark')
    const darkDelegated = resolveMeshDriftColors('delegated', 'dark')
    const lightAurora = resolveMeshDriftColors('busy', 'light')

    // Delegated ramp shifts warmer (red > green > blue on mid-high stop) vs emerald (green > red).
    assert.ok(darkAurora[7] > darkAurora[6], 'emerald stop 2 should have green > red')
    assert.ok(darkDelegated[6] > darkDelegated[8], 'delegated stop 2 should have red > blue (warm amber)')

    // Dark terminal (#070B0E, fg #B4C1CD) keeps >= 4.5:1 WCAG AA contrast even over peak highlight stop at busy screen opacity (0.28).
    const darkBg: RgbColor = { r: 7, g: 11, b: 14 }
    const darkFg: RgbColor = { r: 180, g: 193, b: 205 }
    const peakDarkHighlight: RgbColor = {
        r: Math.round(darkAurora[9] * 255),
        g: Math.round(darkAurora[10] * 255),
        b: Math.round(darkAurora[11] * 255),
    }
    const blendedDarkBg = screenBlendRgb(darkBg, peakDarkHighlight, 0.34)
    const blendedDarkFg = screenBlendRgb(darkFg, peakDarkHighlight, 0.34)
    assert.ok(
        contrastRatio(blendedDarkFg, blendedDarkBg) >= 4.5,
        `expected dark terminal contrast >= 4.5 at peak aurora highlight, got ${contrastRatio(blendedDarkFg, blendedDarkBg)}`,
    )

    // Light terminal (#FFFFFF, fg #4D4D4C) keeps >= 7.0:1 contrast across all 4 light stops under multiply blend (0.23 peak near edge).
    const lightBg: RgbColor = { r: 255, g: 255, b: 255 }
    const lightFg: RgbColor = { r: 77, g: 77, b: 76 }
    // Solarized Light (#FDF6E3, fg #657B83) retains >= 95% of its native contrast across all 4 light & delegated stops.
    const solarizedBg: RgbColor = { r: 253, g: 246, b: 227 }
    const solarizedFg: RgbColor = { r: 101, g: 123, b: 131 }
    const nativeSolarizedContrast = contrastRatio(solarizedFg, solarizedBg)
    const lightDelegated = resolveMeshDriftColors('delegated', 'light')

    for (let stop = 0; stop < 4; stop++) {
        const c: RgbColor = {
            r: Math.round(lightAurora[stop * 3] * 255),
            g: Math.round(lightAurora[stop * 3 + 1] * 255),
            b: Math.round(lightAurora[stop * 3 + 2] * 255),
        }
        const compBg = multiplyBlendRgb(lightBg, c, 0.23)
        const compFg = multiplyBlendRgb(lightFg, c, 0.23)
        assert.ok(
            contrastRatio(compFg, compBg) >= 7.0,
            `expected light terminal contrast >= 7.0 on stop ${stop}, got ${contrastRatio(compFg, compBg)}`,
        )

        const solBg = multiplyBlendRgb(solarizedBg, c, 0.23)
        const solFg = multiplyBlendRgb(solarizedFg, c, 0.23)
        assert.ok(
            contrastRatio(solFg, solBg) >= nativeSolarizedContrast * 0.95,
            `expected Solarized Light contrast retention >= 95% on stop ${stop}, got ${contrastRatio(solFg, solBg)} vs ${nativeSolarizedContrast}`,
        )

        const dc: RgbColor = {
            r: Math.round(lightDelegated[stop * 3] * 255),
            g: Math.round(lightDelegated[stop * 3 + 1] * 255),
            b: Math.round(lightDelegated[stop * 3 + 2] * 255),
        }
        const solDelBg = multiplyBlendRgb(solarizedBg, dc, 0.16)
        const solDelFg = multiplyBlendRgb(solarizedFg, dc, 0.16)
        assert.ok(
            contrastRatio(solDelFg, solDelBg) >= nativeSolarizedContrast * 0.95,
            `expected Solarized Light delegated contrast retention >= 95% on stop ${stop}, got ${contrastRatio(solDelFg, solDelBg)}`,
        )
    }
})

test('AuroraWebglController drives fullscreen triangle WebGL1 draws, pauses on hidden/reduced-motion, and cleans up on dispose', () => {
    const rafQueue = new Map<number, (now: number) => void>()
    let nextRafId = 1
    const draws: Array<{ mode: number, first: number, count: number }> = []
    const sceneCalls: number[][] = []
    let deletedProgram = 0
    let deletedBuffer = 0
    let hidden = false
    let reducedMotion = false
    let noAnimations = false
    const visibilityListeners = new Set<() => void>()
    const resizeListeners = new Set<() => void>()
    const supportChanges: boolean[] = []

    const mockGl: any = {
        VERTEX_SHADER: 0x8b31,
        FRAGMENT_SHADER: 0x8b30,
        COMPILE_STATUS: 0x8b81,
        LINK_STATUS: 0x8b82,
        ARRAY_BUFFER: 0x8892,
        STATIC_DRAW: 0x88e4,
        FLOAT: 0x1406,
        TRIANGLES: 0x0004,
        createShader: (type: number) => ({ type }),
        shaderSource: () => {},
        compileShader: () => {},
        getShaderParameter: () => true,
        getShaderInfoLog: () => '',
        createProgram: () => ({ id: 'prog' }),
        attachShader: () => {},
        linkProgram: () => {},
        getProgramParameter: () => true,
        getProgramInfoLog: () => '',
        useProgram: () => {},
        createBuffer: () => ({ id: 'buf' }),
        bindBuffer: () => {},
        bufferData: (_target: number, data: Float32Array) => {
            assert.deepEqual(Array.from(data), [-1, -1, 3, -1, -1, 3])
        },
        getAttribLocation: () => 0,
        enableVertexAttribArray: () => {},
        vertexAttribPointer: () => {},
        getUniformLocation: (_prog: unknown, name: string) => ({ name }),
        uniform3fv: () => {},
        uniform4f: (loc: { name: string }, x: number, y: number, z: number, w: number) => {
            if (loc?.name === 'u_scene') {
                sceneCalls.push([x, y, z, w])
            }
        },
        viewport: () => {},
        drawArrays: (mode: number, first: number, count: number) => {
            draws.push({ mode, first, count })
        },
        deleteShader: () => {},
        deleteProgram: () => { deletedProgram++ },
        deleteBuffer: () => { deletedBuffer++ },
        isContextLost: () => false,
    }

    const canvasListeners = new Map<string, Set<(ev: any) => void>>()
    const mockCanvas: any = {
        width: 0,
        height: 0,
        clientWidth: 640,
        clientHeight: 360,
        getBoundingClientRect: () => ({ width: 640, height: 360 }),
        getContext: (type: string) => (type === 'webgl' ? mockGl : null),
        addEventListener: (evt: string, fn: (ev: any) => void) => {
            if (!canvasListeners.has(evt)) canvasListeners.set(evt, new Set())
            canvasListeners.get(evt)!.add(fn)
        },
        removeEventListener: (evt: string, fn: (ev: any) => void) => {
            canvasListeners.get(evt)?.delete(fn)
        },
    }

    const ctrl = new AuroraWebglController(mockCanvas, {
        getDpr: () => 2.5,
        isDocumentHidden: () => hidden,
        isReducedMotion: () => reducedMotion,
        hasNoAnimationsClass: () => noAnimations,
        requestFrame: cb => {
            const id = nextRafId++
            rafQueue.set(id, cb)
            return id
        },
        cancelFrame: id => {
            rafQueue.delete(id)
        },
        onVisibilityChange: cb => {
            visibilityListeners.add(cb)
            return () => visibilityListeners.delete(cb)
        },
        observeResize: (_el, cb) => {
            resizeListeners.add(cb)
            return () => resizeListeners.delete(cb)
        },
        onSupportChange: supported => {
            supportChanges.push(supported)
        },
    })

    assert.equal(ctrl.isSupported(), true)
    assert.equal(rafQueue.size, 0)

    // Activate in busy dark mode -> schedules RAF and caps DPR at 2 (1280 x 720).
    ctrl.sync({ active: true, mode: 'busy', scheme: 'dark' })
    assert.equal(rafQueue.size, 1)

    const stepFrame = (nowMs: number) => {
        const entry = rafQueue.entries().next().value as [number, (now: number) => void] | undefined
        assert.ok(entry, 'expected queued animation frame')
        rafQueue.delete(entry[0])
        entry[1](nowMs)
    }

    stepFrame(1000)
    assert.equal(mockCanvas.width, 1280)
    assert.equal(mockCanvas.height, 720)
    assert.equal(draws.length, 1)
    assert.deepEqual(draws[0], { mode: mockGl.TRIANGLES, first: 0, count: 3 })
    assert.equal(rafQueue.size, 1)

    stepFrame(1050)
    const timeBeforeHide = sceneCalls[sceneCalls.length - 1][2]
    assert.ok(timeBeforeHide > 0)

    // Hide document -> immediately cancels RAF loop!
    hidden = true
    for (const fn of visibilityListeners) fn()
    assert.equal(rafQueue.size, 0)

    // Unhide after 10 seconds -> resumes RAF without jumping 10s ahead.
    hidden = false
    for (const fn of visibilityListeners) fn()
    assert.equal(rafQueue.size, 1)
    stepFrame(11050)
    const timeAfterUnhide = sceneCalls[sceneCalls.length - 1][2]
    assert.ok(timeAfterUnhide - timeBeforeHide < 0.15, `expected no phase jump after unhide, delta=${timeAfterUnhide - timeBeforeHide}`)

    // Reduced motion / body.no-animations -> renders static frame and keeps RAF queue empty.
    noAnimations = true
    const drawsBeforeStatic = draws.length
    ctrl.sync({ active: true, mode: 'busy', scheme: 'dark' })
    assert.equal(rafQueue.size, 0)
    assert.ok(draws.length >= drawsBeforeStatic + 1)

    // Re-enable animations, collapse canvas to 0x0 -> stops scheduling RAF until ResizeObserver restores bounds.
    noAnimations = false
    mockCanvas.clientWidth = 0
    mockCanvas.clientHeight = 0
    mockCanvas.getBoundingClientRect = () => ({ width: 0, height: 0 })
    ctrl.sync({ active: true, mode: 'busy', scheme: 'dark' })
    assert.equal(rafQueue.size, 0)

    mockCanvas.clientWidth = 640
    mockCanvas.clientHeight = 360
    mockCanvas.getBoundingClientRect = () => ({ width: 640, height: 360 })
    for (const fn of resizeListeners) fn()
    assert.equal(rafQueue.size, 1)

    // WebGL context lost / restored notifies host support callback so CSS fallback stays synchronized.
    for (const fn of canvasListeners.get('webglcontextlost') ?? []) {
        fn({ preventDefault: () => {} })
    }
    assert.equal(ctrl.isSupported(), false)
    assert.equal(rafQueue.size, 0)
    assert.equal(supportChanges[supportChanges.length - 1], false)

    for (const fn of canvasListeners.get('webglcontextrestored') ?? []) {
        fn({})
    }
    assert.equal(ctrl.isSupported(), true)
    assert.equal(rafQueue.size, 1)
    assert.equal(supportChanges[supportChanges.length - 1], true)

    // Dispose cleans up GL resources and listeners.
    ctrl.dispose()
    assert.equal(rafQueue.size, 0)
    assert.equal(deletedProgram, 1)
    assert.equal(deletedBuffer, 1)
    assert.equal(visibilityListeners.size, 0)

    // Null WebGL context degrades gracefully without throwing.
    const fallbackCanvas: any = {
        ...mockCanvas,
        getContext: () => null,
    }
    const fallbackCtrl = new AuroraWebglController(fallbackCanvas, {
        requestFrame: () => 1,
        cancelFrame: () => {},
    })
    assert.equal(fallbackCtrl.isSupported(), false)
    fallbackCtrl.sync({ active: true, mode: 'busy', scheme: 'dark' })
    fallbackCtrl.dispose()
})

test('TABBY_SPACE_CSS styles fullscreen translucent aurora canvas with pointer-events: none and no 150vmax CSS spin rings', () => {
    assert.match(TABBY_SPACE_CSS, /\.ts-agent-aurora\s*\{[^}]*mix-blend-mode:\s*screen;/)
    assert.match(TABBY_SPACE_CSS, /\.ts-agent-aurora\.is-light\s*\{[^}]*mix-blend-mode:\s*multiply;/)
    assert.doesNotMatch(TABBY_SPACE_CSS, /\.ts-aurora-canvas\s*\{[^}]*mix-blend-mode:/)
    assert.match(TABBY_SPACE_CSS, /\.ts-aurora-canvas\s*\{[^}]*pointer-events:\s*none;/)
    assert.match(TABBY_SPACE_CSS, /\.ts-aurora-canvas\s*\{[^}]*width:\s*100%;/)
    assert.match(TABBY_SPACE_CSS, /\.ts-aurora-canvas\s*\{[^}]*height:\s*100%;/)
    assert.doesNotMatch(TABBY_SPACE_CSS, /150vmax/)
    assert.doesNotMatch(TABBY_SPACE_CSS, /\.ts-aurora-(?:frame|ring|bloom)/)
    assert.doesNotMatch(TABBY_SPACE_CSS, /ts-aurora-spin/)
})

test('resolveAuroraColorScheme distinguishes terminal luminance from outer UI chrome and per-tab overrides', () => {
    const draculaWithLightChrome = deriveThemePalette(
        { name: 'Dracula', background: '#282a36', foreground: '#f8f8f2' },
        { background: '#f5f5f5', foreground: '#222222' },
    )
    const solarizedLightTokens = deriveAuroraTokensForScheme({
        name: 'Solarized Light',
        background: '#fdf6e3',
        foreground: '#657b83',
    })

    // Active terminal tab over dark Dracula keeps 'dark' aurora blend even when outer Tabby UI chrome is light.
    assert.equal(
        resolveAuroraColorScheme({
            palette: draculaWithLightChrome,
            tabAuroraTokens: null,
            hasActiveSpaceTabs: true,
        }),
        'dark',
    )

    // Empty space (0 tabs) uses outer canvas background (--ts-bg-canvas = #f5f5f5), so it adapts to 'light'.
    assert.equal(
        resolveAuroraColorScheme({
            palette: draculaWithLightChrome,
            tabAuroraTokens: null,
            hasActiveSpaceTabs: false,
        }),
        'light',
    )

    // Per-tab Solarized Light scheme overrides global dark scheme to 'light'.
    assert.equal(
        resolveAuroraColorScheme({
            palette: deriveThemePalette({ name: 'Dracula', background: '#282a36', foreground: '#f8f8f2' }),
            tabAuroraTokens: solarizedLightTokens,
            hasActiveSpaceTabs: true,
        }),
        'light',
    )

    // Mid-gray paper (#A8A8A8, relative luminance < 0.5) with dark ink (#111111) still classifies as 'light'.
    const midGrayLight = deriveThemePalette({
        name: 'Warm Slate Paper',
        background: '#a8a8a8',
        foreground: '#111111',
    })
    assert.equal(
        resolveAuroraColorScheme({
            palette: midGrayLight,
            tabAuroraTokens: null,
            hasActiveSpaceTabs: true,
        }),
        'light',
    )
})
