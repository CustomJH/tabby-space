import { EN_MESSAGES, MessageCatalog, MessageKey } from './en'
import { KO_MESSAGES } from './ko'

export type { MessageCatalog, MessageKey }
export { EN_MESSAGES, KO_MESSAGES }

export type LanguageSetting = 'auto' | 'en' | 'ko'
export type ResolvedLanguage = 'en' | 'ko'

export interface CustomLocaleParseResult {
    entries: Record<string, string>
    count: number
    error: string | null
}

export type TranslateFn = (key: MessageKey, vars?: Record<string, string | number>) => string

const CATALOGS: Record<ResolvedLanguage, MessageCatalog> = {
    en: EN_MESSAGES,
    ko: KO_MESSAGES,
}

export function resolveLanguage (
    setting: LanguageSetting | string | undefined,
    tabbyLocale?: string | null,
    browserLang?: string | null,
): ResolvedLanguage {
    if (setting === 'ko') {
        return 'ko'
    }
    if (setting === 'en') {
        return 'en'
    }
    const candidate = (tabbyLocale || browserLang || '').trim().toLowerCase()
    return candidate.startsWith('ko') ? 'ko' : 'en'
}

export function parseCustomLocalePatch (rawJson: string | null | undefined): CustomLocaleParseResult {
    const trimmed = typeof rawJson === 'string' ? rawJson.trim() : ''
    if (!trimmed) {
        return { entries: {}, count: 0, error: null }
    }

    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed)
    } catch (err) {
        return {
            entries: {},
            count: 0,
            error: `Invalid JSON: ${(err as Error).message}`,
        }
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
            entries: {},
            count: 0,
            error: 'Language patch must be a JSON object mapping keys to strings.',
        }
    }

    const entries: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (key.startsWith('$') || key.startsWith('_')) {
            continue
        }
        if (typeof value !== 'string') {
            return {
                entries: {},
                count: 0,
                error: `Value for '${key}' must be a string.`,
            }
        }
        entries[key] = value
    }

    return {
        entries,
        count: Object.keys(entries).length,
        error: null,
    }
}

export function formatMessage (
    template: string,
    vars?: Record<string, string | number>,
): string {
    if (!vars) {
        return template
    }
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
        if (Object.prototype.hasOwnProperty.call(vars, key)) {
            return String(vars[key])
        }
        return match
    })
}

export function createTranslator (
    lang: ResolvedLanguage,
    customPatch?: Record<string, string>,
): TranslateFn {
    const base = CATALOGS[lang] ?? EN_MESSAGES
    return (key: MessageKey, vars?: Record<string, string | number>): string => {
        const override = customPatch && Object.prototype.hasOwnProperty.call(customPatch, key)
            ? customPatch[key]
            : undefined
        const template = override ?? base[key] ?? EN_MESSAGES[key]
        return formatMessage(template, vars)
    }
}

export function exportLocaleTemplate (lang: ResolvedLanguage): string {
    const base = CATALOGS[lang] ?? EN_MESSAGES
    return JSON.stringify(base, null, 2)
}
