import test from 'node:test'
import assert from 'node:assert/strict'
import en from '../locales/en.json' with { type: 'json' }
import zhHans from '../locales/zh-Hans.json' with { type: 'json' }
import zhHant from '../locales/zh-Hant.json' with { type: 'json' }
import ja from '../locales/ja.json' with { type: 'json' }
import {
  formatMessage, modeLabel, normalizeLocale, resolveLocale, splitMessage, supportedLocales, toggleLabelKey, weekdayLabel,
} from '../src/i18n.js'

test('normalizeLocale and resolveLocale map BCP 47 and POSIX tags to supported locales', () => {
  assert.equal(normalizeLocale('en'), 'en')
  assert.equal(normalizeLocale('en-US'), 'en')
  assert.equal(normalizeLocale('en_GB'), 'en')
  assert.equal(normalizeLocale('zh'), 'zh-Hans')
  assert.equal(normalizeLocale('zh-CN'), 'zh-Hans')
  assert.equal(normalizeLocale('zh-SG'), 'zh-Hans')
  assert.equal(normalizeLocale('zh-Hans-CN'), 'zh-Hans')
  assert.equal(normalizeLocale('zh-Hans-HK'), 'zh-Hans')
  assert.equal(normalizeLocale('zh-Hans-TW'), 'zh-Hans')
  assert.equal(normalizeLocale('zh-TW'), 'zh-Hant')
  assert.equal(normalizeLocale('zh_HK'), 'zh-Hant')
  assert.equal(normalizeLocale('zh-MO'), 'zh-Hant')
  assert.equal(normalizeLocale('zh-Hant-TW'), 'zh-Hant')
  assert.equal(normalizeLocale('ja-JP'), 'ja')
  assert.equal(normalizeLocale('fr-FR'), '')
  assert.equal(normalizeLocale(''), '')

  assert.equal(resolveLocale(['fr-FR', 'ja-JP', 'en-US']), 'ja')
  assert.equal(resolveLocale(['de-DE', 'es-ES']), 'en')
  assert.equal(resolveLocale('zh-HK'), 'zh-Hant')
})

test('all locale catalogs share identical keys, non-empty strings, and matching placeholders', () => {
  const catalogs = { en, 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja }
  const sourceKeys = Object.keys(en).filter(k => !k.startsWith('@')).sort()
  const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()

  for (const { code } of supportedLocales) {
    const cat = catalogs[code]
    assert.equal(cat['@@locale'], code)
    const keys = Object.keys(cat).filter(k => !k.startsWith('@')).sort()
    assert.deepEqual(keys, sourceKeys, `${code} keys mismatch`)
    for (const key of sourceKeys) {
      assert.equal(typeof cat[key], 'string', `${code}.${key} should be string`)
      assert.ok(cat[key].length > 0, `${code}.${key} should not be empty`)
      assert.deepEqual(placeholders(cat[key]), placeholders(en[key]), `${code}.${key} placeholders mismatch`)
    }
  }
})

test('formatting helpers interpolate, split around number slots, and localize modes and weekdays', () => {
  assert.equal(formatMessage('en', 'clockAria', { minutes: 25, seconds: 0 }), '25 min 0 sec')
  assert.equal(formatMessage('ja', 'roundCurrent', { current: 2 }), '2 / 4 ラウンド')
  assert.deepEqual(splitMessage('en', 'todayFocus', 'minutes'), ['Today · ', ' min'])
  assert.deepEqual(splitMessage('zh-Hans', 'todayFocus', 'minutes'), ['今日专注 ', ' 分钟'])
  assert.deepEqual(splitMessage('en', 'summaryCount', 'count'), ['', ''])
  assert.deepEqual(splitMessage('zh-Hant', 'summaryCount', 'count'), ['', ' 個'])
  assert.equal(modeLabel('zh-Hant', 'long'), '長休息')
  assert.equal(weekdayLabel('ja', 0), '日')
  assert.equal(weekdayLabel('en', 1), 'Mon')
  assert.equal(toggleLabelKey('focus', null), 'startFocus')
  assert.equal(toggleLabelKey('focus', { deadline: 1 }), 'pauseFocus')
  assert.equal(toggleLabelKey('focus', { deadline: null }), 'resumeFocus')
  assert.equal(toggleLabelKey('short', null), 'startBreak')
  assert.equal(toggleLabelKey('long', { deadline: 1 }), 'pauseBreak')
  assert.equal(toggleLabelKey('short', { deadline: null }), 'resumeBreak')
})
