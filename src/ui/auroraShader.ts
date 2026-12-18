import {
    AuroraAnimationGateState,
    AuroraColorScheme,
    AuroraVisualMode,
    buildMeshDriftUniforms,
    computeAuroraBufferSize,
    MAX_AURORA_BUFFER_DIMENSION,
    MESH_DRIFT_FRAGMENT_SHADER,
    MESH_DRIFT_VERTEX_SHADER,
    shouldAnimateAurora,
} from './auroraShaderRecipe'

export * from './auroraShaderRecipe'

export interface AuroraSyncState {
    active: boolean
    mode: AuroraVisualMode
    scheme: AuroraColorScheme
}

export interface AuroraControllerEnv {
    getDpr?: () => number
    isDocumentHidden?: () => boolean
    isReducedMotion?: () => boolean
    hasNoAnimationsClass?: () => boolean
    requestFrame?: (cb: (nowMs: number) => void) => number
    cancelFrame?: (id: number) => void
    onVisibilityChange?: (cb: () => void) => () => void
    onReducedMotionChange?: (cb: () => void) => () => void
    onBodyClassChange?: (cb: () => void) => () => void
    observeResize?: (el: HTMLElement, cb: () => void) => () => void
    onSupportChange?: (supported: boolean) => void
}

const INITIAL_PHASE_SECONDS = 3.6
const MAX_FRAME_DELTA_SECONDS = 0.1

function resolveModePace (mode: AuroraVisualMode): number {
    if (mode === 'busy') {
        return 1.0
    }
    if (mode === 'delegated') {
        return 0.68
    }
    return 0.52
}

interface GlProgramBundle {
    program: WebGLProgram
    vertexShader: WebGLShader
    fragmentShader: WebGLShader
    positionBuffer: WebGLBuffer
    positionAttrib: number
    uniforms: {
        colors: WebGLUniformLocation | null
        scene: WebGLUniformLocation | null
        shape: WebGLUniformLocation | null
        surface: WebGLUniformLocation | null
        finish: WebGLUniformLocation | null
        transform: WebGLUniformLocation | null
        space: WebGLUniformLocation | null
        cursor: WebGLUniformLocation | null
        rim: WebGLUniformLocation | null
    }
}

export class AuroraWebglController {
    private gl: WebGLRenderingContext | null = null
    private bundle: GlProgramBundle | null = null
    private maxBufferDim = MAX_AURORA_BUFFER_DIMENSION
    private state: AuroraSyncState = { active: false, mode: 'standby', scheme: 'dark' }
    private rafId: number | null = null
    private lastFrameMs: number | null = null
    private elapsedSeconds = INITIAL_PHASE_SECONDS
    private contextLost = false
    private contentSkipped = false
    private hasRenderedOnce = false
    private disposed = false
    private readonly cleanups: Array<() => void> = []

    private readonly getDpr: () => number
    private readonly isDocumentHidden: () => boolean
    private readonly isReducedMotion: () => boolean
    private readonly hasNoAnimationsClass: () => boolean
    private readonly requestFrame: (cb: (nowMs: number) => void) => number
    private readonly cancelFrame: (id: number) => void
    private readonly onSupportChange?: (supported: boolean) => void

    constructor (
        private readonly canvas: HTMLCanvasElement,
        env: AuroraControllerEnv = {},
    ) {
        this.onSupportChange = env.onSupportChange
        this.getDpr = env.getDpr ?? (() => (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1))
        this.isDocumentHidden = env.isDocumentHidden ?? (() => (typeof document !== 'undefined' ? Boolean(document.hidden) : false))
        this.isReducedMotion = env.isReducedMotion ?? (() => (
            typeof window !== 'undefined' && typeof window.matchMedia === 'function'
                ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
                : false
        ))
        this.hasNoAnimationsClass = env.hasNoAnimationsClass ?? (() => (
            typeof document !== 'undefined' && Boolean(document.body?.classList.contains('no-animations'))
        ))
        this.requestFrame = env.requestFrame ?? (cb => requestAnimationFrame(cb))
        this.cancelFrame = env.cancelFrame ?? (id => cancelAnimationFrame(id))

        this.initGlContext()
        if (this.gl) {
            this.bindEnvironmentListeners(env)
        }
    }

    isSupported (): boolean {
        return this.gl !== null && this.bundle !== null && !this.contextLost
    }

    sync (next: AuroraSyncState): void {
        if (this.disposed) {
            return
        }
        const changedVisual = this.state.mode !== next.mode || this.state.scheme !== next.scheme
        const becameActive = !this.state.active && next.active
        const wasAnimating = this.rafId !== null
        this.state = { ...next }
        this.reconcileLoop(becameActive || changedVisual || wasAnimating || !this.hasRenderedOnce)
    }

    dispose (): void {
        if (this.disposed) {
            return
        }
        this.disposed = true
        this.stopLoop()
        for (const fn of this.cleanups.splice(0, this.cleanups.length)) {
            try {
                fn()
            } catch {
                // Ignore listener cleanup errors during teardown.
            }
        }
        this.destroyGlResources()
        this.gl = null
    }

    private initGlContext (): void {
        const attrs: WebGLContextAttributes = {
            alpha: true,
            antialias: false,
            depth: false,
            stencil: false,
            premultipliedAlpha: true,
            preserveDrawingBuffer: false,
        }
        let ctx: WebGLRenderingContext | null = null
        try {
            ctx = (this.canvas.getContext('webgl', attrs)
                ?? this.canvas.getContext('experimental-webgl', attrs)) as WebGLRenderingContext | null
        } catch {
            ctx = null
        }
        if (!ctx) {
            return
        }
        this.gl = ctx
        this.maxBufferDim = this.queryMaxBufferDimension(ctx)
        this.bundle = this.compileBundle(ctx)
        if (!this.bundle) {
            this.gl = null
        }
    }

    private queryMaxBufferDimension (gl: WebGLRenderingContext): number {
        let cap = MAX_AURORA_BUFFER_DIMENSION
        try {
            if (typeof gl.getParameter === 'function') {
                const maxRb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)
                if (typeof maxRb === 'number' && maxRb >= 256) {
                    cap = Math.min(cap, maxRb)
                }
                const maxVp = gl.getParameter(gl.MAX_VIEWPORT_DIMS)
                if (maxVp && typeof maxVp[0] === 'number' && typeof maxVp[1] === 'number') {
                    cap = Math.min(cap, maxVp[0], maxVp[1])
                }
            }
            if (typeof gl.getShaderPrecisionFormat === 'function') {
                const highFmt = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)
                if (highFmt && highFmt.precision === 0) {
                    cap = Math.min(cap, 1024)
                }
            }
        } catch {
            // Keep default MAX_AURORA_BUFFER_DIMENSION when mock or restricted contexts omit getParameter.
        }
        return cap
    }

    private compileBundle (gl: WebGLRenderingContext): GlProgramBundle | null {
        const vertexShader = this.compileShader(gl, gl.VERTEX_SHADER, MESH_DRIFT_VERTEX_SHADER)
        if (!vertexShader) {
            return null
        }
        const fragmentShader = this.compileShader(gl, gl.FRAGMENT_SHADER, MESH_DRIFT_FRAGMENT_SHADER)
        if (!fragmentShader) {
            gl.deleteShader(vertexShader)
            return null
        }
        const program = gl.createProgram()
        if (!program) {
            gl.deleteShader(vertexShader)
            gl.deleteShader(fragmentShader)
            return null
        }
        gl.attachShader(program, vertexShader)
        gl.attachShader(program, fragmentShader)
        gl.linkProgram(program)
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            gl.deleteProgram(program)
            gl.deleteShader(vertexShader)
            gl.deleteShader(fragmentShader)
            return null
        }
        const positionBuffer = gl.createBuffer()
        if (!positionBuffer) {
            gl.deleteProgram(program)
            gl.deleteShader(vertexShader)
            gl.deleteShader(fragmentShader)
            return null
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer)
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)

        return {
            program,
            vertexShader,
            fragmentShader,
            positionBuffer,
            positionAttrib: gl.getAttribLocation(program, 'a_position'),
            uniforms: {
                colors: gl.getUniformLocation(program, 'u_colors'),
                scene: gl.getUniformLocation(program, 'u_scene'),
                shape: gl.getUniformLocation(program, 'u_shape'),
                surface: gl.getUniformLocation(program, 'u_surface'),
                finish: gl.getUniformLocation(program, 'u_finish'),
                transform: gl.getUniformLocation(program, 'u_transform'),
                space: gl.getUniformLocation(program, 'u_space'),
                cursor: gl.getUniformLocation(program, 'u_cursor'),
                rim: gl.getUniformLocation(program, 'u_rim'),
            },
        }
    }

    private compileShader (gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
        const shader = gl.createShader(type)
        if (!shader) {
            return null
        }
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            gl.deleteShader(shader)
            return null
        }
        return shader
    }

    private destroyGlResources (): void {
        const gl = this.gl
        const bundle = this.bundle
        this.bundle = null
        if (!gl || !bundle) {
            return
        }
        try {
            if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
                return
            }
            gl.deleteBuffer(bundle.positionBuffer)
            gl.deleteProgram(bundle.program)
            gl.deleteShader(bundle.vertexShader)
            gl.deleteShader(bundle.fragmentShader)
        } catch {
            // Context may already be torn down by the host window.
        }
    }

    private bindEnvironmentListeners (env: AuroraControllerEnv): void {
        const handleGateChange = (): void => this.reconcileLoop(true)

        if (env.onVisibilityChange) {
            this.cleanups.push(env.onVisibilityChange(handleGateChange))
        } else if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', handleGateChange)
            this.cleanups.push(() => document.removeEventListener('visibilitychange', handleGateChange))
        }

        if (env.onReducedMotionChange) {
            this.cleanups.push(env.onReducedMotionChange(handleGateChange))
        } else if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            const mql = window.matchMedia('(prefers-reduced-motion: reduce)')
            mql.addEventListener('change', handleGateChange)
            this.cleanups.push(() => mql.removeEventListener('change', handleGateChange))
        }

        if (env.onBodyClassChange) {
            this.cleanups.push(env.onBodyClassChange(handleGateChange))
        } else if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.body) {
            const observer = new MutationObserver(handleGateChange)
            observer.observe(document.body, { attributes: true, attributeFilter: ['class'] })
            this.cleanups.push(() => observer.disconnect())
        }

        if (env.observeResize) {
            this.cleanups.push(env.observeResize(this.canvas, () => this.handleResize()))
        } else if (typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(() => this.handleResize())
            ro.observe(this.canvas)
            this.cleanups.push(() => ro.disconnect())
        }

        if (typeof this.canvas.addEventListener === 'function') {
            const onLost = (ev: Event): void => {
                ev.preventDefault()
                this.contextLost = true
                this.bundle = null
                this.stopLoop()
                this.onSupportChange?.(false)
            }
            const onRestored = (): void => {
                if (this.disposed || !this.gl) {
                    return
                }
                this.contextLost = false
                this.bundle = this.compileBundle(this.gl)
                this.onSupportChange?.(this.isSupported())
                this.reconcileLoop(true)
            }
            const onContentVis = (ev: Event): void => {
                const skipped = Boolean((ev as Event & { skipped?: boolean }).skipped)
                if (this.contentSkipped !== skipped) {
                    this.contentSkipped = skipped
                    this.reconcileLoop(!skipped)
                }
            }
            this.canvas.addEventListener('webglcontextlost', onLost)
            this.canvas.addEventListener('webglcontextrestored', onRestored)
            this.canvas.addEventListener('contentvisibilityautostatechange', onContentVis)
            this.cleanups.push(() => {
                this.canvas.removeEventListener('webglcontextlost', onLost)
                this.canvas.removeEventListener('webglcontextrestored', onRestored)
                this.canvas.removeEventListener('contentvisibilityautostatechange', onContentVis)
            })
        }
    }

    private handleResize (): void {
        if (this.disposed || !this.state.active || this.contextLost || this.contentSkipped || this.isDocumentHidden()) {
            return
        }
        if (this.rafId !== null) {
            this.renderFrame(this.elapsedSeconds)
        }
        this.reconcileLoop(true)
    }

    private currentGate (): AuroraAnimationGateState {
        const css = this.readCssDimensions()
        return {
            active: this.state.active && this.canvas.isConnected !== false,
            hasSize: css.width > 0 && css.height > 0,
            documentHidden: this.isDocumentHidden(),
            reducedMotion: this.isReducedMotion(),
            noAnimationsClass: this.hasNoAnimationsClass(),
            contentSkipped: this.contentSkipped,
            contextLost: this.contextLost,
        }
    }

    private reconcileLoop (drawStaticWhenPaused: boolean): void {
        if (this.disposed || !this.gl || !this.bundle) {
            this.stopLoop()
            return
        }
        const gate = this.currentGate()
        if (shouldAnimateAurora(gate)) {
            if (this.rafId === null) {
                this.lastFrameMs = null
                this.rafId = this.requestFrame(this.tick)
            }
            return
        }
        this.stopLoop()
        if (drawStaticWhenPaused && gate.active && gate.hasSize !== false && !gate.documentHidden && !gate.contentSkipped && !gate.contextLost) {
            this.renderFrame(this.elapsedSeconds)
        }
    }

    private stopLoop (): void {
        if (this.rafId !== null) {
            this.cancelFrame(this.rafId)
            this.rafId = null
        }
        this.lastFrameMs = null
    }

    private readonly tick = (nowMs: number): void => {
        this.rafId = null
        if (this.disposed || !shouldAnimateAurora(this.currentGate())) {
            this.lastFrameMs = null
            return
        }
        if (this.lastFrameMs !== null) {
            const rawDeltaSec = (nowMs - this.lastFrameMs) / 1000
            const clampedDelta = Math.min(Math.max(rawDeltaSec, 0), MAX_FRAME_DELTA_SECONDS)
            this.elapsedSeconds += clampedDelta * resolveModePace(this.state.mode)
        }
        this.lastFrameMs = nowMs
        this.renderFrame(this.elapsedSeconds)
        this.rafId = this.requestFrame(this.tick)
    }

    private readCssDimensions (): { width: number, height: number } {
        const cw = this.canvas.clientWidth
        const ch = this.canvas.clientHeight
        if (typeof cw === 'number' && typeof ch === 'number' && cw > 0 && ch > 0) {
            return { width: cw, height: ch }
        }
        if (typeof this.canvas.getBoundingClientRect === 'function') {
            const rect = this.canvas.getBoundingClientRect()
            return { width: rect.width, height: rect.height }
        }
        return { width: 0, height: 0 }
    }

    private renderFrame (seconds: number): void {
        const gl = this.gl
        const bundle = this.bundle
        if (!gl || !bundle || this.contextLost) {
            return
        }
        const css = this.readCssDimensions()
        const target = computeAuroraBufferSize(css.width, css.height, this.getDpr(), this.maxBufferDim)
        if (target.width <= 0 || target.height <= 0) {
            return
        }
        if (this.canvas.width !== target.width || this.canvas.height !== target.height) {
            this.canvas.width = target.width
            this.canvas.height = target.height
        }
        gl.viewport(0, 0, target.width, target.height)
        gl.useProgram(bundle.program)
        gl.bindBuffer(gl.ARRAY_BUFFER, bundle.positionBuffer)
        if (bundle.positionAttrib >= 0) {
            gl.enableVertexAttribArray(bundle.positionAttrib)
            gl.vertexAttribPointer(bundle.positionAttrib, 2, gl.FLOAT, false, 0, 0)
        }

        const pack = buildMeshDriftUniforms({
            width: target.width,
            height: target.height,
            dpr: target.dpr,
            elapsedSeconds: seconds,
            mode: this.state.mode,
            scheme: this.state.scheme,
        })
        const u = bundle.uniforms
        if (u.colors !== null) gl.uniform3fv(u.colors, pack.colors)
        if (u.scene !== null) gl.uniform4f(u.scene, pack.scene[0], pack.scene[1], pack.scene[2], pack.scene[3])
        if (u.shape !== null) gl.uniform4f(u.shape, pack.shape[0], pack.shape[1], pack.shape[2], pack.shape[3])
        if (u.surface !== null) gl.uniform4f(u.surface, pack.surface[0], pack.surface[1], pack.surface[2], pack.surface[3])
        if (u.finish !== null) gl.uniform4f(u.finish, pack.finish[0], pack.finish[1], pack.finish[2], pack.finish[3])
        if (u.transform !== null) gl.uniform4f(u.transform, pack.transform[0], pack.transform[1], pack.transform[2], pack.transform[3])
        if (u.space !== null) gl.uniform4f(u.space, pack.space[0], pack.space[1], pack.space[2], pack.space[3])
        if (u.cursor !== null) gl.uniform4f(u.cursor, pack.cursor[0], pack.cursor[1], pack.cursor[2], pack.cursor[3])
        if (u.rim !== null) gl.uniform4f(u.rim, pack.rim[0], pack.rim[1], pack.rim[2], pack.rim[3])

        gl.drawArrays(gl.TRIANGLES, 0, 3)
        this.hasRenderedOnce = true
    }
}
