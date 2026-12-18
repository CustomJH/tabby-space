export const TABBY_SPACE_THEME_STYLE_ID = 'tabby-space-theme-vars'

export interface RgbColor {
    r: number
    g: number
    b: number
}

export interface TabbyColorSchemeLike {
    name?: string
    foreground?: string
    background?: string
    cursor?: string
    selection?: string
    colors?: string[]
}

export interface TabbySurfaceOverride {
    background?: string | null
    foreground?: string | null
    accent?: string | null
}

export interface ResolvedThemePalette {
    schemeName: string
    isDark: boolean
    tokens: Record<string, string>
    preview: {
        canvas: string
        surface: string
        ink: string
        accent: string
    }
}

export interface TabbyThemeSource {
    configStore?: {
        appearance?: {
            colorSchemeMode?: string
            theme?: string
        }
        terminal?: {
            colorScheme?: TabbyColorSchemeLike
            lightColorScheme?: TabbyColorSchemeLike
        }
    } | null
    themes?: {
        findCurrentTheme?: () => { followsColorScheme?: boolean, name?: string } | null
        _getActiveColorScheme?: () => TabbyColorSchemeLike | null
    } | null
    platform?: {
        getTheme?: () => 'light' | 'dark'
    } | null
    prefersLight?: boolean
}

const WHITE: RgbColor = { r: 255, g: 255, b: 255 }
const BLACK: RgbColor = { r: 0, g: 0, b: 0 }
const FALLBACK_RUN: RgbColor = { r: 117, g: 205, b: 242 }
const FALLBACK_WAIT: RgbColor = { r: 244, g: 186, b: 89 }
const FALLBACK_OK: RgbColor = { r: 118, g: 201, b: 161 }
const FALLBACK_ERR: RgbColor = { r: 255, g: 130, b: 123 }
const FALLBACK_AURORA_DARK_HUES = [192, 152, 286, 222] as const
const FALLBACK_AURORA_LIGHT_HUES = [196, 158, 282, 224] as const

export interface HslColor {
    h: number
    s: number
    l: number
}

export interface AuroraTokenSet {
    aurora1: RgbColor
    aurora2: RgbColor
    aurora3: RgbColor
    aurora4: RgbColor
    auroraWait1: RgbColor
    auroraWait2: RgbColor
    veilScale: string
}

function clampByte (value: number): number {
    return Math.max(0, Math.min(255, Math.round(value)))
}

export function parseCssColor (raw: string | null | undefined): RgbColor | null {
    if (typeof raw !== 'string') {
        return null
    }
    const text = raw.trim()
    if (!text) {
        return null
    }
    const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text)
    if (hexMatch) {
        const hex = hexMatch[1]
        if (hex.length === 3) {
            return {
                r: parseInt(hex[0] + hex[0], 16),
                g: parseInt(hex[1] + hex[1], 16),
                b: parseInt(hex[2] + hex[2], 16),
            }
        }
        if (hex.length === 8 && parseInt(hex.slice(6, 8), 16) === 0) {
            return null
        }
        return {
            r: parseInt(hex.slice(0, 2), 16),
            g: parseInt(hex.slice(2, 4), 16),
            b: parseInt(hex.slice(4, 6), 16),
        }
    }
    const rgbMatch = /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/i.exec(text)
    if (!rgbMatch) {
        return null
    }
    if (rgbMatch[4] !== undefined) {
        const alphaRaw = rgbMatch[4]
        const alpha = alphaRaw.endsWith('%') ? parseFloat(alphaRaw) / 100 : parseFloat(alphaRaw)
        if (!Number.isFinite(alpha) || alpha <= 0) {
            return null
        }
    }
    return {
        r: clampByte(parseFloat(rgbMatch[1])),
        g: clampByte(parseFloat(rgbMatch[2])),
        b: clampByte(parseFloat(rgbMatch[3])),
    }
}

export function toHex (rgb: RgbColor): string {
    const r = clampByte(rgb.r).toString(16).padStart(2, '0')
    const g = clampByte(rgb.g).toString(16).padStart(2, '0')
    const b = clampByte(rgb.b).toString(16).padStart(2, '0')
    return `#${r}${g}${b}`
}

export function mixRgb (base: RgbColor, target: RgbColor, weight: number): RgbColor {
    const w = Math.max(0, Math.min(1, weight))
    return {
        r: clampByte(base.r + (target.r - base.r) * w),
        g: clampByte(base.g + (target.g - base.g) * w),
        b: clampByte(base.b + (target.b - base.b) * w),
    }
}

function linearChannel (channel: number): number {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

export function relativeLuminance (rgb: RgbColor): number {
    return (
        0.2126 * linearChannel(rgb.r)
        + 0.7152 * linearChannel(rgb.g)
        + 0.0722 * linearChannel(rgb.b)
    )
}

export function contrastRatio (a: RgbColor, b: RgbColor): number {
    const la = relativeLuminance(a)
    const lb = relativeLuminance(b)
    const hi = Math.max(la, lb)
    const lo = Math.min(la, lb)
    return (hi + 0.05) / (lo + 0.05)
}

function stepToward (fg: RgbColor, target: RgbColor, bg: RgbColor, minRatio: number): RgbColor {
    let lo = 0
    let hi = 1
    let best = target
    for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2
        const candidate = mixRgb(fg, target, mid)
        if (contrastRatio(candidate, bg) >= minRatio) {
            best = candidate
            hi = mid
        } else {
            lo = mid
        }
    }
    return best
}

export function ensureContrast (fg: RgbColor, bg: RgbColor, minRatio: number): RgbColor {
    if (contrastRatio(fg, bg) >= minRatio) {
        return fg
    }
    const bgLum = relativeLuminance(bg)
    const preferred = bgLum < 0.5 ? WHITE : BLACK
    const alternate = bgLum < 0.5 ? BLACK : WHITE
    const primary = stepToward(fg, preferred, bg, minRatio)
    if (contrastRatio(primary, bg) >= minRatio) {
        return primary
    }
    const secondary = stepToward(fg, alternate, bg, minRatio)
    return contrastRatio(primary, bg) >= contrastRatio(secondary, bg) ? primary : secondary
}

export function pickContrastCheckColor (swatchCss: string): string {
    const parsed = parseCssColor(swatchCss)
    if (!parsed) {
        return '#0B1014'
    }
    return relativeLuminance(parsed) > 0.34 ? '#0B1014' : '#F8FAFC'
}

function pickAnsiColor (colors: string[] | undefined, index: number, fallback: RgbColor): RgbColor {
    const parsed = Array.isArray(colors) ? parseCssColor(colors[index]) : null
    return parsed ?? fallback
}

export function rgbToHsl (rgb: RgbColor): HslColor {
    const r = rgb.r / 255
    const g = rgb.g / 255
    const b = rgb.b / 255
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const l = (max + min) / 2
    const d = max - min
    if (d === 0) {
        return { h: 0, s: 0, l }
    }
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    let h = 0
    if (max === r) {
        h = ((g - b) / d + (g < b ? 6 : 0)) * 60
    } else if (max === g) {
        h = ((b - r) / d + 2) * 60
    } else {
        h = ((r - g) / d + 4) * 60
    }
    return { h, s, l }
}

export function hslToRgb (hsl: HslColor): RgbColor {
    const h = ((hsl.h % 360) + 360) % 360
    const s = Math.max(0, Math.min(1, hsl.s))
    const l = Math.max(0, Math.min(1, hsl.l))
    const c = (1 - Math.abs(2 * l - 1)) * s
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
    const m = l - c / 2
    let r1 = 0
    let g1 = 0
    let b1 = 0
    if (h < 60) { r1 = c; g1 = x } else if (h < 120) { r1 = x; g1 = c } else if (h < 180) { g1 = c; b1 = x } else if (h < 240) { g1 = x; b1 = c } else if (h < 300) { r1 = x; b1 = c } else { r1 = c; b1 = x }
    return {
        r: clampByte((r1 + m) * 255),
        g: clampByte((g1 + m) * 255),
        b: clampByte((b1 + m) * 255),
    }
}

function pickVividAnsiCandidate (
    colors: string[] | undefined,
    normalIdx: number,
    brightIdx: number,
): RgbColor | null {
    if (!Array.isArray(colors)) {
        return null
    }
    const normal = parseCssColor(colors[normalIdx])
    const bright = parseCssColor(colors[brightIdx])
    if (normal && bright) {
        return rgbToHsl(bright).s > rgbToHsl(normal).s + 0.05 ? bright : mixRgb(normal, bright, 0.45)
    }
    return normal ?? bright
}

function hueDistance (a: number, b: number): number {
    const diff = Math.abs((((a - b) % 360) + 360) % 360)
    return diff > 180 ? 360 - diff : diff
}

function tuneAuroraHsl (hue: number, rawSat: number, rawLight: number, termBg: RgbColor, isDark: boolean): RgbColor {
    const bgLum = relativeLuminance(termBg)
    const sat = isDark
        ? Math.max(0.78, Math.min(0.98, rawSat * 1.18 + 0.12))
        : Math.max(0.76, Math.min(0.95, rawSat * 1.16 + 0.12))
    const minLight = isDark ? Math.min(0.60, 0.52 + bgLum * 0.35) : 0.36
    const maxLight = isDark ? 0.66 : 0.48
    const light = Math.max(minLight, Math.min(maxLight, rawLight))
    return hslToRgb({ h: hue, s: sat, l: light })
}

export function deriveAuroraStopSet (
    termBg: RgbColor,
    isDark: boolean,
    colors: string[] | undefined,
    seedAccent: RgbColor | null,
): AuroraTokenSet {
    const fallbackHues = isDark ? FALLBACK_AURORA_DARK_HUES : FALLBACK_AURORA_LIGHT_HUES
    const seedHsl = seedAccent ? rgbToHsl(seedAccent) : null
    const hasChromaticSeed = Boolean(seedHsl && seedHsl.s >= 0.16)
    const candidates = [
        pickVividAnsiCandidate(colors, 6, 14) ?? (hasChromaticSeed ? seedAccent : null),
        pickVividAnsiCandidate(colors, 2, 10),
        pickVividAnsiCandidate(colors, 5, 13),
        pickVividAnsiCandidate(colors, 4, 12),
    ]
    const seedOffsets = [0, -44, 56, 104]
    const chosenHues: number[] = []
    const stops = candidates.map((cand, idx) => {
        const hsl = cand ? rgbToHsl(cand) : null
        let hue = (hsl && hsl.s >= 0.12)
            ? hsl.h
            : hasChromaticSeed
                ? (seedHsl!.h + seedOffsets[idx] + 360) % 360
                : fallbackHues[idx]
        for (let step = 0; step < 12 && chosenHues.some(prev => hueDistance(prev, hue) < 16); step++) {
            hue = (hue + 32) % 360
        }
        chosenHues.push(hue)
        return tuneAuroraHsl(hue, hsl && hsl.s >= 0.12 ? hsl.s : 0.78, hsl ? hsl.l : (isDark ? 0.64 : 0.43), termBg, isDark)
    })

    const waitYellow = pickVividAnsiCandidate(colors, 3, 11) ?? FALLBACK_WAIT
    const waitRed = pickVividAnsiCandidate(colors, 1, 9) ?? FALLBACK_ERR
    const yHsl = rgbToHsl(waitYellow)
    const wait2Mix = rgbToHsl(mixRgb(waitYellow, waitRed, 0.46))
    return {
        aurora1: stops[0],
        aurora2: stops[1],
        aurora3: stops[2],
        aurora4: stops[3],
        auroraWait1: tuneAuroraHsl(yHsl.s >= 0.14 ? yHsl.h : 38, Math.max(0.76, yHsl.s), isDark ? 0.65 : 0.44, termBg, isDark),
        auroraWait2: tuneAuroraHsl(wait2Mix.s >= 0.14 ? wait2Mix.h : 22, Math.max(0.78, wait2Mix.s), isDark ? 0.62 : 0.43, termBg, isDark),
        veilScale: isDark ? '1' : '0.88',
    }
}

function deriveSurfaceRamp (canvas: RgbColor, inkBase: RgbColor, isDark: boolean): {
    deep: RgbColor
    surface: RgbColor
    elevated: RgbColor
} {
    const lum = relativeLuminance(canvas)
    if (isDark) {
        return {
            deep: lum < 0.008 ? canvas : mixRgb(canvas, BLACK, 0.28),
            surface: mixRgb(canvas, inkBase, 0.06),
            elevated: mixRgb(canvas, inkBase, 0.12),
        }
    }
    const brightCanvas = lum > 0.88
    return {
        deep: mixRgb(canvas, inkBase, 0.055),
        surface: brightCanvas ? mixRgb(canvas, inkBase, 0.04) : mixRgb(canvas, WHITE, 0.38),
        elevated: brightCanvas ? mixRgb(canvas, inkBase, 0.09) : mixRgb(canvas, inkBase, 0.065),
    }
}

interface DerivedPaletteCore {
    isDark: boolean
    canvas: RgbColor
    deep: RgbColor
    surface: RgbColor
    elevated: RgbColor
    rule: RgbColor
    ruleSubtle: RgbColor
    inputBorder: RgbColor
    inkPrimary: RgbColor
    inkSecondary: RgbColor
    inkMuted: RgbColor
    stateRun: RgbColor
    focus: RgbColor
    stateWait: RgbColor
    stateOk: RgbColor
    stateErr: RgbColor
    aurora1: RgbColor
    aurora2: RgbColor
    aurora3: RgbColor
    aurora4: RgbColor
    auroraWait1: RgbColor
    auroraWait2: RgbColor
    auroraVeilScale: string
    termBg: RgbColor
    termFgSafe: RgbColor
}

function derivePaletteCore (
    canvas: RgbColor,
    inkBase: RgbColor,
    termBg: RgbColor,
    termFg: RgbColor,
    colors: string[] | undefined,
    accentOverride: RgbColor | null,
    auroraSeedOverride: RgbColor | null,
): DerivedPaletteCore {
    const canvasLum = relativeLuminance(canvas)
    const inkLum = relativeLuminance(inkBase)
    const isDark = canvasLum === inkLum ? canvasLum < 0.5 : canvasLum < inkLum
    const { deep, surface, elevated } = deriveSurfaceRamp(canvas, inkBase, isDark)
    const runRaw = accentOverride ?? pickAnsiColor(colors, 4, FALLBACK_RUN)
    const stateRun = ensureContrast(runRaw, surface, 5.4)
    const focusTarget = isDark ? mixRgb(stateRun, WHITE, 0.2) : mixRgb(stateRun, BLACK, 0.12)
    const stateOk = ensureContrast(pickAnsiColor(colors, 2, FALLBACK_OK), surface, 4.5)
    const termBgLum = relativeLuminance(termBg)
    const termFgLum = relativeLuminance(termFg)
    const termIsDark = termBgLum === termFgLum ? termBgLum < 0.5 : termBgLum < termFgLum
    const aurora = deriveAuroraStopSet(termBg, termIsDark, colors, accentOverride ?? auroraSeedOverride)
    return {
        isDark,
        canvas,
        deep,
        surface,
        elevated,
        rule: mixRgb(canvas, inkBase, isDark ? 0.22 : 0.23),
        ruleSubtle: mixRgb(canvas, inkBase, isDark ? 0.11 : 0.12),
        inputBorder: mixRgb(canvas, inkBase, isDark ? 0.42 : 0.44),
        inkPrimary: ensureContrast(inkBase, surface, 5.5),
        inkSecondary: ensureContrast(mixRgb(inkBase, canvas, 0.28), surface, 5.1),
        inkMuted: ensureContrast(mixRgb(inkBase, canvas, 0.46), canvas, 3.0),
        stateRun,
        focus: ensureContrast(focusTarget, surface, 4.5),
        stateWait: ensureContrast(pickAnsiColor(colors, 3, FALLBACK_WAIT), surface, 4.5),
        stateOk,
        stateErr: ensureContrast(pickAnsiColor(colors, 1, FALLBACK_ERR), surface, 4.5),
        aurora1: aurora.aurora1,
        aurora2: aurora.aurora2,
        aurora3: aurora.aurora3,
        aurora4: aurora.aurora4,
        auroraWait1: aurora.auroraWait1,
        auroraWait2: aurora.auroraWait2,
        auroraVeilScale: aurora.veilScale,
        termBg,
        termFgSafe: ensureContrast(termFg, termBg, 4.5),
    }
}

function buildPaletteTokens (core: DerivedPaletteCore): Record<string, string> {
    const { isDark, surface, stateRun, stateWait, stateErr, inkPrimary } = core
    const btnPrimaryBg = mixRgb(surface, stateRun, isDark ? 0.18 : 0.13)
    return {
        '--ts-color-scheme': isDark ? 'dark' : 'light',
        '--ts-bg-deep': toHex(core.deep),
        '--ts-bg-canvas': toHex(core.canvas),
        '--ts-bg-surface': toHex(surface),
        '--ts-bg-elevated': toHex(core.elevated),
        '--ts-rule': toHex(core.rule),
        '--ts-rule-subtle': toHex(core.ruleSubtle),
        '--ts-input-border': toHex(core.inputBorder),
        '--ts-focus': toHex(core.focus),
        '--ts-ink-primary': toHex(inkPrimary),
        '--ts-ink-secondary': toHex(core.inkSecondary),
        '--ts-ink-muted': toHex(core.inkMuted),
        '--ts-state-run': toHex(stateRun),
        '--ts-busy-blue': isDark ? '#38BDF8' : toHex(ensureContrast({ r: 37, g: 99, b: 235 }, core.canvas, 3.8)),
        '--ts-state-wait': toHex(stateWait),
        '--ts-state-ok': toHex(core.stateOk),
        '--ts-state-err': toHex(stateErr),
        '--ts-btn-primary-bg': toHex(btnPrimaryBg),
        '--ts-btn-primary-hover': toHex(mixRgb(surface, stateRun, isDark ? 0.28 : 0.21)),
        '--ts-btn-primary-ink': toHex(ensureContrast(inkPrimary, btnPrimaryBg, 4.8)),
        '--ts-btn-warn-bg': toHex(mixRgb(surface, stateWait, isDark ? 0.18 : 0.14)),
        '--ts-btn-warn-hover': toHex(mixRgb(surface, stateWait, isDark ? 0.28 : 0.22)),
        '--ts-btn-danger-bg': toHex(mixRgb(surface, stateErr, isDark ? 0.18 : 0.12)),
        '--ts-btn-danger-hover': toHex(mixRgb(surface, stateErr, isDark ? 0.28 : 0.2)),
        '--ts-delegated-bg': toHex(mixRgb(surface, stateWait, isDark ? 0.12 : 0.11)),
        '--ts-trigger-hover-bg': isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.07)',
        '--ts-backdrop': isDark ? 'rgba(7, 11, 14, 0.72)' : 'rgba(15, 23, 32, 0.42)',
        '--ts-aurora-1': toHex(core.aurora1),
        '--ts-aurora-2': toHex(core.aurora2),
        '--ts-aurora-3': toHex(core.aurora3),
        '--ts-aurora-4': toHex(core.aurora4),
        '--ts-aurora-wait-1': toHex(core.auroraWait1),
        '--ts-aurora-wait-2': toHex(core.auroraWait2),
        '--ts-aurora-veil-scale': core.auroraVeilScale,
        '--ts-term-bg': toHex(core.termBg),
        '--ts-term-fg': toHex(core.termFgSafe),
    }
}

export function deriveThemePalette (
    scheme: TabbyColorSchemeLike | null | undefined,
    surfaceOverride?: TabbySurfaceOverride | null,
): ResolvedThemePalette | null {
    const schemeBg = parseCssColor(scheme?.background)
    const schemeFg = parseCssColor(scheme?.foreground)
    const canvas = parseCssColor(surfaceOverride?.background) ?? schemeBg
    const inkBase = parseCssColor(surfaceOverride?.foreground) ?? schemeFg
    if (!canvas || !inkBase) {
        return null
    }
    const auroraSeed = parseCssColor(scheme?.cursor) ?? parseCssColor(scheme?.colors?.[4])
    const core = derivePaletteCore(
        canvas,
        inkBase,
        schemeBg ?? canvas,
        schemeFg ?? inkBase,
        scheme?.colors,
        parseCssColor(surfaceOverride?.accent),
        auroraSeed,
    )
    const tokens = buildPaletteTokens(core)
    return {
        schemeName: scheme?.name?.trim() || 'Tabby',
        isDark: core.isDark,
        tokens,
        preview: {
            canvas: tokens['--ts-bg-canvas'],
            surface: tokens['--ts-bg-surface'],
            ink: tokens['--ts-ink-primary'],
            accent: tokens['--ts-state-run'],
        },
    }
}

export function deriveAuroraTokensForScheme (
    scheme: TabbyColorSchemeLike | null | undefined,
): Record<string, string> | null {
    const termBg = parseCssColor(scheme?.background)
    if (!termBg) {
        return null
    }
    const termFg = parseCssColor(scheme?.foreground)
    const termBgLum = relativeLuminance(termBg)
    const termFgLum = termFg ? relativeLuminance(termFg) : null
    const isDark = termFgLum !== null
        ? (termBgLum === termFgLum ? termBgLum < 0.5 : termBgLum < termFgLum)
        : termBgLum < 0.5
    const seed = parseCssColor(scheme?.cursor) ?? parseCssColor(scheme?.colors?.[4])
    const aurora = deriveAuroraStopSet(termBg, isDark, scheme?.colors, seed)
    return {
        '--ts-aurora-1': toHex(aurora.aurora1),
        '--ts-aurora-2': toHex(aurora.aurora2),
        '--ts-aurora-3': toHex(aurora.aurora3),
        '--ts-aurora-4': toHex(aurora.aurora4),
        '--ts-aurora-wait-1': toHex(aurora.auroraWait1),
        '--ts-aurora-wait-2': toHex(aurora.auroraWait2),
        '--ts-aurora-veil-scale': aurora.veilScale,
    }
}

export function buildThemeOverrideCss (palette: ResolvedThemePalette | null): string {
    if (!palette) {
        return ''
    }
    const lines = Object.entries(palette.tokens).map(([key, value]) => `  ${key}: ${value};`)
    return `:root {\n${lines.join('\n')}\n}\n`
}

export function resolveActiveTabbyScheme (source: TabbyThemeSource): TabbyColorSchemeLike | null {
    try {
        const direct = source.themes?._getActiveColorScheme?.()
        if (direct && (direct.background || direct.foreground)) {
            return direct
        }
    } catch {
        // Fall back to reading config store directly.
    }

    const store = source.configStore
    const modeRaw = store?.appearance?.colorSchemeMode ?? 'dark'
    let mode: 'light' | 'dark' = modeRaw === 'light' ? 'light' : 'dark'
    if (modeRaw === 'auto') {
        const platformTheme = source.platform?.getTheme?.()
        if (platformTheme === 'light' || platformTheme === 'dark') {
            mode = platformTheme
        } else if (source.prefersLight) {
            mode = 'light'
        }
    }

    const primary = mode === 'light'
        ? store?.terminal?.lightColorScheme
        : store?.terminal?.colorScheme
    if (primary && (primary.background || primary.foreground)) {
        return primary
    }
    const fallback = store?.terminal?.colorScheme ?? store?.terminal?.lightColorScheme ?? null
    return fallback && (fallback.background || fallback.foreground) ? fallback : null
}

export function readDomSurfaceOverride (themes?: TabbyThemeSource['themes']): TabbySurfaceOverride | null {
    if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') {
        return null
    }
    const currentTheme = themes?.findCurrentTheme?.()
    if (!currentTheme || currentTheme.followsColorScheme !== false) {
        return null
    }
    const rootStyle = getComputedStyle(document.documentElement)
    const bodyStyle = document.body ? getComputedStyle(document.body) : null
    const background = rootStyle.getPropertyValue('--theme-bg').trim()
        || rootStyle.getPropertyValue('--bs-body-bg').trim()
        || bodyStyle?.backgroundColor
        || null
    const foreground = rootStyle.getPropertyValue('--theme-fg').trim()
        || rootStyle.getPropertyValue('--bs-body-color').trim()
        || bodyStyle?.color
        || null
    const accent = rootStyle.getPropertyValue('--theme-primary').trim()
        || rootStyle.getPropertyValue('--bs-primary').trim()
        || null
    if (!background && !foreground) {
        return null
    }
    return { background, foreground, accent }
}
