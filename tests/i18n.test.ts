import assert from 'node:assert/strict'
import test from 'node:test'
import {
    createTranslator,
    EN_MESSAGES,
    exportLocaleTemplate,
    KO_MESSAGES,
    parseCustomLocalePatch,
    resolveLanguage,
} from '../src/i18n'

test('EN_MESSAGES and KO_MESSAGES share identical keys with non-empty values', () => {
    const enKeys = Object.keys(EN_MESSAGES).sort()
    const koKeys = Object.keys(KO_MESSAGES).sort()
    assert.deepEqual(koKeys, enKeys)
    for (const key of enKeys as Array<keyof typeof EN_MESSAGES>) {
        assert.ok(EN_MESSAGES[key].trim().length > 0, `empty en value for ${key}`)
        assert.ok(KO_MESSAGES[key].trim().length > 0, `empty ko value for ${key}`)
    }
})

test('resolveLanguage follows Tabby locale in auto mode and honors explicit selection', () => {
    assert.equal(resolveLanguage('auto', 'ko-KR', 'en-US'), 'ko')
    assert.equal(resolveLanguage('auto', 'ko', 'en-US'), 'ko')
    assert.equal(resolveLanguage('auto', 'en-US', 'ko-KR'), 'en')
    assert.equal(resolveLanguage('auto', 'ja-JP', 'en-US'), 'en')
    assert.equal(resolveLanguage('auto', null, 'ko-KR'), 'ko')
    assert.equal(resolveLanguage('auto', null, 'en-GB'), 'en')
    assert.equal(resolveLanguage('en', 'ko-KR', 'ko-KR'), 'en')
    assert.equal(resolveLanguage('ko', 'en-US', 'en-US'), 'ko')
})

test('parseCustomLocalePatch validates JSON and createTranslator applies custom overrides', () => {
    const empty = parseCustomLocalePatch('   ')
    assert.equal(empty.error, null)
    assert.equal(empty.count, 0)

    const valid = parseCustomLocalePatch(JSON.stringify({
        _comment: 'Japanese test patch',
        'home.defaultTerminal': 'デフォルト端末',
        'home.spacesCount': '{count} スペース',
    }))
    assert.equal(valid.error, null)
    assert.equal(valid.count, 2)

    const t = createTranslator('en', valid.entries)
    assert.equal(t('home.defaultTerminal'), 'デフォルト端末')
    assert.equal(t('home.spacesCount', { count: 4 }), '4 スペース')
    assert.equal(t('common.save'), 'Save')

    assert.ok(parseCustomLocalePatch('["not-object"]').error)
    assert.ok(parseCustomLocalePatch('{"home.defaultTerminal": 123}').error)
    assert.ok(parseCustomLocalePatch('{broken').error)

    const roundTrip = parseCustomLocalePatch(exportLocaleTemplate('ko'))
    assert.equal(roundTrip.error, null)
    assert.equal(roundTrip.count, Object.keys(KO_MESSAGES).length)
})

test('MCP conflict messages describe co-installed Tabby MCP entries as another MCP plugin/entry rather than an old version', () => {
    const conflictKeys = [
        'settings.clientCleanConflictBtn',
        'settings.clientLegacyConflict',
        'settings.clientConflictCleanedNotice',
        'settings.legacyPluginConflictWarn',
    ] as const

    for (const key of conflictKeys) {
        assert.doesNotMatch(KO_MESSAGES[key], /구버전/, `${key} in KO_MESSAGES must not label another plugin as 구버전`)
        assert.doesNotMatch(EN_MESSAGES[key], /\blegacy\b/i, `${key} in EN_MESSAGES must not label another plugin as legacy`)
    }
    assert.match(KO_MESSAGES['settings.legacyPluginConflictWarn'], /다른 Tabby MCP 플러그인/)
    assert.match(KO_MESSAGES['settings.clientLegacyConflict'], /다른 Tabby MCP 항목/)
    assert.match(EN_MESSAGES['settings.legacyPluginConflictWarn'], /Another Tabby MCP plugin/)
    assert.match(EN_MESSAGES['settings.clientLegacyConflict'], /Another Tabby MCP entry/)
})
