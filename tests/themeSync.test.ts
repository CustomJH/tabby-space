import assert from 'node:assert/strict'
import test from 'node:test'
import {
    buildThemeOverrideCss,
    contrastRatio,
    deriveThemePalette,
    parseCssColor,
    pickContrastCheckColor,
    resolveActiveTabbyScheme,
    TabbyColorSchemeLike,
} from '../src/ui/themeSync'
import { TABBY_SPACE_CSS } from '../src/ui/styles'

const TABBY_DEFAULT_DARK: TabbyColorSchemeLike = {
    name: 'Tabby Default',
    foreground: '#cacaca',
    background: '#171717',
    colors: [
        '#000000', '#ff615a', '#b1e969', '#ebd99c',
        '#5da9f6', '#e86aff', '#82fff7', '#dedacf',
    ],
}

const TABBY_DEFAULT_LIGHT: TabbyColorSchemeLike = {
    name: 'Tabby Default Light',
    foreground: '#4d4d4c',
    background: '#ffffff',
    colors: [
        '#000000', '#c82829', '#718c00', '#eab700',
        '#4271ae', '#8959a8', '#3e999f', '#ffffff',
    ],
}

const SOLARIZED_LIGHT: TabbyColorSchemeLike = {
    name: 'Solarized Light',
    foreground: '#657b83',
    background: '#fdf6e3',
    colors: [
        '#073642', '#dc322f', '#859900', '#b58900',
        '#268bd2', '#d33682', '#2aa198', '#eee8d5',
    ],
}

const DRACULA: TabbyColorSchemeLike = {
    name: 'Dracula',
    foreground: '#f8f8f2',
    background: '#282a36',
    colors: [
        '#21222c', '#ff5555', '#50fa7b', '#f1fa8c',
        '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2',
    ],
}

function mustParse (css: string) {
    const parsed = parseCssColor(css)
    assert.ok(parsed, `expected valid color: ${css}`)
    return parsed
}

test('parseCssColor parses hex and rgb formats and rejects transparent or invalid values', () => {
    assert.deepEqual(parseCssColor('#0f8'), { r: 0, g: 255, b: 136 })
    assert.deepEqual(parseCssColor('#171717'), { r: 23, g: 23, b: 23 })
    assert.deepEqual(parseCssColor('#282a36ff'), { r: 40, g: 42, b: 54 })
    assert.deepEqual(parseCssColor('rgb(12, 34, 56)'), { r: 12, g: 34, b: 56 })
    assert.deepEqual(parseCssColor('rgba(12, 34, 56, 0.8)'), { r: 12, g: 34, b: 56 })
    assert.equal(parseCssColor('#00000000'), null)
    assert.equal(parseCssColor('rgba(0, 0, 0, 0)'), null)
    assert.equal(parseCssColor('not-a-color'), null)
    assert.equal(parseCssColor(undefined), null)
})

test('deriveThemePalette produces distinct surfaces and readable contrast for dark schemes', () => {
    for (const scheme of [TABBY_DEFAULT_DARK, DRACULA, { name: 'Pure Black', background: '#000000', foreground: '#eeeeee' }]) {
        const palette = deriveThemePalette(scheme)
        assert.ok(palette, `palette missing for ${scheme.name}`)
        assert.equal(palette.isDark, true)
        assert.equal(palette.tokens['--ts-color-scheme'], 'dark')
        assert.equal(palette.tokens['--ts-bg-canvas'], scheme.background)
        assert.equal(palette.tokens['--ts-term-bg'], scheme.background)
        assert.notEqual(palette.tokens['--ts-bg-surface'], palette.tokens['--ts-bg-canvas'])
        assert.notEqual(palette.tokens['--ts-bg-elevated'], palette.tokens['--ts-bg-surface'])

        const surface = mustParse(palette.tokens['--ts-bg-surface'])
        assert.ok(contrastRatio(mustParse(palette.tokens['--ts-ink-primary']), surface) >= 5.5)
        assert.ok(contrastRatio(mustParse(palette.tokens['--ts-ink-secondary']), surface) >= 4.0)
        assert.ok(contrastRatio(mustParse(palette.tokens['--ts-state-run']), surface) >= 4.5)
        assert.ok(contrastRatio(mustParse(palette.tokens['--ts-state-wait']), surface) >= 4.5)
        assert.ok(contrastRatio(mustParse(palette.tokens['--ts-state-ok']), surface) >= 4.5)
        assert.ok(contrastRatio(mustParse(palette.tokens['--ts-state-err']), surface) >= 4.5)
        assert.ok(parseCssColor(palette.tokens['--ts-aurora-1']))
        assert.ok(parseCssColor(palette.tokens['--ts-aurora-2']))
        assert.ok(parseCssColor(palette.tokens['--ts-aurora-3']))
        assert.equal(palette.tokens['--ts-aurora-veil-scale'], '1')
    }
})

test('deriveThemePalette adapts light color schemes with guaranteed contrast on yellow and muted inks', () => {
    for (const scheme of [TABBY_DEFAULT_LIGHT, SOLARIZED_LIGHT]) {
        const palette = deriveThemePalette(scheme)
        assert.ok(palette, `palette missing for ${scheme.name}`)
        assert.equal(palette.isDark, false)
        assert.equal(palette.tokens['--ts-color-scheme'], 'light')
        assert.equal(palette.tokens['--ts-bg-canvas'], scheme.background)
        assert.notEqual(palette.tokens['--ts-bg-surface'], palette.tokens['--ts-bg-canvas'])

        const surface = mustParse(palette.tokens['--ts-bg-surface'])
        assert.ok(contrastRatio(mustParse(palette.tokens['--ts-ink-primary']), surface) >= 5.5)
        assert.ok(contrastRatio(mustParse(palette.tokens['--ts-state-wait']), surface) >= 4.5)
        assert.ok(contrastRatio(mustParse(palette.tokens['--ts-state-run']), surface) >= 4.5)
        assert.ok(contrastRatio(mustParse(palette.tokens['--ts-state-err']), surface) >= 4.5)
        assert.ok(parseCssColor(palette.tokens['--ts-aurora-1']))
        assert.ok(parseCssColor(palette.tokens['--ts-aurora-2']))
        assert.ok(parseCssColor(palette.tokens['--ts-aurora-3']))
        assert.equal(palette.tokens['--ts-aurora-veil-scale'], '0.68')
    }

    const override = deriveThemePalette(DRACULA, {
        background: '#f5f5f5',
        foreground: '#222222',
        accent: '#0066cc',
    })
    assert.ok(override)
    assert.equal(override.isDark, false)
    assert.equal(override.tokens['--ts-bg-canvas'], '#f5f5f5')
    assert.equal(override.tokens['--ts-term-bg'], '#282a36')
    assert.ok(contrastRatio(mustParse(override.tokens['--ts-state-run']), mustParse(override.tokens['--ts-bg-surface'])) >= 4.5)
})

test('TABBY_SPACE_CSS keeps aurora frame centered under reduced motion, honors body.no-animations, and uses accessible rail contrast', () => {
    assert.match(TABBY_SPACE_CSS, /\.ts-aurora-frame::before\s*\{[^}]*transform:\s*translate3d\(-50%,\s*-50%,\s*0\);/)
    assert.match(TABBY_SPACE_CSS, /\.ts-space-btn\.is-agent-busy\s*\{[^}]*color:\s*var\(--ts-state-run\);/)
    assert.match(TABBY_SPACE_CSS, /body\.no-animations\s+\.ts-agent-aurora\s+\*/)
    assert.match(TABBY_SPACE_CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/)
})

test('resolveActiveTabbyScheme follows colorSchemeMode, platform theme, and ThemesService', () => {
    const store = {
        appearance: { colorSchemeMode: 'light' },
        terminal: { colorScheme: TABBY_DEFAULT_DARK, lightColorScheme: TABBY_DEFAULT_LIGHT },
    }
    assert.equal(resolveActiveTabbyScheme({ configStore: store })?.name, 'Tabby Default Light')

    const autoStore = {
        appearance: { colorSchemeMode: 'auto' },
        terminal: { colorScheme: TABBY_DEFAULT_DARK, lightColorScheme: SOLARIZED_LIGHT },
    }
    assert.equal(
        resolveActiveTabbyScheme({ configStore: autoStore, platform: { getTheme: () => 'light' } })?.name,
        'Solarized Light',
    )
    assert.equal(
        resolveActiveTabbyScheme({ configStore: autoStore, platform: { getTheme: () => 'dark' } })?.name,
        'Tabby Default',
    )
    assert.equal(
        resolveActiveTabbyScheme({
            configStore: autoStore,
            themes: { _getActiveColorScheme: () => DRACULA },
        })?.name,
        'Dracula',
    )

    assert.equal(deriveThemePalette(null), null)
    assert.equal(buildThemeOverrideCss(null), '')
    const css = buildThemeOverrideCss(deriveThemePalette(DRACULA))
    assert.match(css, /:root \{[\s\S]*--ts-bg-canvas: #282a36;/)
    assert.equal(pickContrastCheckColor('#fbbf24'), '#0B1014')
    assert.equal(pickContrastCheckColor('#1e293b'), '#F8FAFC')
})
