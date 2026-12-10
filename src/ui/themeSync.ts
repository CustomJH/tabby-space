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
const FALLBACK_AURORA_1_DARK: RgbColor = { r: 56, g: 189, b: 248 }
const FALLBACK_AURORA_2_DARK: RgbColor = { r: 52, g: 211, b: 153 }
const FALLBACK_AURORA_3_DARK: RgbColor = { r: 129, g: 140, b: 248 }
const FALLBACK_AURORA_1_LIGHT: RgbColor = { r: 2, g: 132, b: 199 }
const FALLBACK_AURORA_2_LIGHT: RgbColor = { r: 5, g: 150, b: 105 }
const FALLBACK_AURORA_3_LIGHT: RgbColor = { r: 79, g: 70, b: 229 }
const FALLBACK_AURORA_WAIT_2_DARK: RgbColor = { r: 251, g: 146, b: 60 }
const FALLBACK_AURORA_WAIT_2_LIGHT: RgbColor = { r: 217, g: 119, b: 6 }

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
    auroraWait2: RgbColor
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
): DerivedPaletteCore {
    const canvasLum = relativeLuminance(canvas)
    const inkLum = relativeLuminance(inkBase)
    const isDark = canvasLum === inkLum ? canvasLum < 0.5 : canvasLum < inkLum
    const { deep, surface, elevated } = deriveSurfaceRamp(canvas, inkBase, isDark)
    const runRaw = accentOverride ?? pickAnsiColor(colors, 4, FALLBACK_RUN)
    const stateRun = ensureContrast(runRaw, surface, 4.5)
    const focusTarget = isDark ? mixRgb(stateRun, WHITE, 0.2) : mixRgb(stateRun, BLACK, 0.12)
    const stateOk = ensureContrast(pickAnsiColor(colors, 2, FALLBACK_OK), surface, 4.5)
    const aurora1Raw = mixRgb(pickAnsiColor(colors, 6, isDark ? FALLBACK_AURORA_1_DARK : FALLBACK_AURORA_1_LIGHT), isDark ? FALLBACK_AURORA_1_DARK : FALLBACK_AURORA_1_LIGHT, 0.45)
    const aurora2Raw = mixRgb(stateOk, isDark ? FALLBACK_AURORA_2_DARK : FALLBACK_AURORA_2_LIGHT, 0.5)
    const aurora3Raw = mixRgb(pickAnsiColor(colors, 5, isDark ? FALLBACK_AURORA_3_DARK : FALLBACK_AURORA_3_LIGHT), isDark ? FALLBACK_AURORA_3_DARK : FALLBACK_AURORA_3_LIGHT, 0.65)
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
        inkSecondary: ensureContrast(mixRgb(inkBase, canvas, 0.28), surface, 4.0),
        inkMuted: ensureContrast(mixRgb(inkBase, canvas, 0.46), canvas, 3.0),
        stateRun,
        focus: ensureContrast(focusTarget, surface, 4.5),
        stateWait: ensureContrast(pickAnsiColor(colors, 3, FALLBACK_WAIT), surface, 4.5),
        stateOk,
        stateErr: ensureContrast(pickAnsiColor(colors, 1, FALLBACK_ERR), surface, 4.5),
        aurora1: ensureContrast(aurora1Raw, termBg, 3.5),
        aurora2: ensureContrast(aurora2Raw, termBg, 3.5),
        aurora3: ensureContrast(aurora3Raw, termBg, 3.2),
        auroraWait2: ensureContrast(isDark ? FALLBACK_AURORA_WAIT_2_DARK : FALLBACK_AURORA_WAIT_2_LIGHT, termBg, 3.5),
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
        '--ts-aurora-wait-1': toHex(stateWait),
        '--ts-aurora-wait-2': toHex(core.auroraWait2),
        '--ts-aurora-veil-scale': isDark ? '1' : '0.68',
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
    const core = derivePaletteCore(
        canvas,
        inkBase,
        schemeBg ?? canvas,
        schemeFg ?? inkBase,
        scheme?.colors,
        parseCssColor(surfaceOverride?.accent),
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
