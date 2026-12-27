import test from 'node:test'
import assert from 'node:assert/strict'
import { createTimer } from '../src/timer.js'
import { failSave, flush, minute, setup } from './app-harness.js'

test('desktop locale initializes from bridge and reacts to mygo:locale events live', async t => {
  const initial = createTimer()
  initial.history['2026-12-26'] = { minutes: 25, count: 1 }
  const { $, load, bridge } = setup(t, { desktop: true, initial, locale: 'en' })
  await load()

  assert.equal(document.documentElement.lang, 'en')
  assert.equal(document.title, '25:00 · Focus · Pomori')
  assert.equal($('#toggle span').textContent, 'Start Focus')
  assert.equal($('#round').textContent, 'Round 1 / 4')
  assert.equal($('#today-before').textContent, 'Today · ')
  assert.equal($('#today-after').textContent, ' min')

  $('#stats').onclick()
  assert.equal($('#week').children.at(-1).children[2].textContent, 'Today')
  assert.equal($('#week').children[0].children[2].textContent, 'Sun')

  // Open a confirmation dialog while running, then switch locale via mygo:locale.
  $('#toggle').onclick()
  $('#resetTimer').onclick()
  assert.equal($('#prompt').textContent, 'Reset the timer?')

  const [, onLocale] = bridge.on.mock.calls.find(call => call.arguments[0] === 'mygo:locale').arguments
  onLocale({ locale: 'ja', dir: 'ltr' })

  assert.equal(document.documentElement.lang, 'ja')
  assert.equal(document.title, '25:00 · 集中 · Pomori')
  assert.equal($('#toggle span').textContent, '集中を一時停止')
  assert.equal($('#round').textContent, '1 / 4 ラウンド')
  assert.equal($('#prompt').textContent, 'タイマーをリセットしますか？')
  assert.equal($('#accept').textContent, 'リセット')
  assert.equal($('#buddy').getAttribute('aria-label'), 'トマトちゃんにあいさつする')
  assert.equal($('#buddy-img').getAttribute('alt'), 'ヘッドホンをつけて雲の上に座る小さなトマト')
  assert.equal($('#week').children.at(-1).children[2].textContent, '今日')
  assert.equal($('#week').children[0].children[2].textContent, '日')
})

test('desktop serializes overlapping Locale.Set and Locale.Get and handles failed Locale.Get', async t => {
  const { $, load, bridge } = setup(t, { desktop: true, locale: 'en' })
  let backendChosen = 'en'
  const callOrder = []
  let releaseSet
  bridge.call.mock.mockImplementation((method, arg) => {
    callOrder.push(`${method}:${arg ?? ''}`)
    if (method === 'Locale.Set') {
      return new Promise(resolve => {
        releaseSet = () => {
          backendChosen = arg
          resolve({ chosen: backendChosen, locale: backendChosen || 'en' })
        }
      })
    }
    if (method === 'Locale.Get') {
      return Promise.resolve({ chosen: backendChosen, locale: backendChosen || 'en' })
    }
    return Promise.resolve()
  })
  await load()

  // Trigger Locale.Set('ja'), then immediately reopen Settings before Locale.Set resolves.
  $('#settings').onclick()
  await flush()
  $('#language').value = 'ja'
  $('#options').onsubmit({ preventDefault() {} })
  $('#settings').onclick()
  await flush()

  // Locale.Get must wait behind the in-flight Locale.Set rather than racing ahead.
  assert.deepEqual(callOrder, ['Locale.Get:', 'Locale.Set:ja'])
  releaseSet()
  await flush()

  assert.deepEqual(callOrder, ['Locale.Get:', 'Locale.Set:ja', 'Locale.Get:'])
  assert.equal(document.documentElement.lang, 'ja')
  assert.equal($('#language').value, 'ja')
})

test('desktop allows resetting to system after a failed Locale.Get', async t => {
  const { $, load, bridge } = setup(t, { desktop: true, locale: 'ja' })
  const errors = t.mock.method(console, 'error', () => {})
  bridge.call.mock.mockImplementation(async (method, arg) => {
    if (method === 'Locale.Get') throw new Error('read failed')
    if (method === 'Locale.Set') return { chosen: arg, locale: 'en' }
  })
  await load()

  $('#settings').onclick()
  await flush()
  assert.equal(errors.mock.callCount(), 1)

  // User explicitly chooses System ("") even though initial Locale.Get failed.
  $('#language').value = ''
  $('#language').onchange()
  $('#options').onsubmit({ preventDefault() {} })
  await flush()

  const sets = bridge.call.mock.calls.filter(c => c.arguments[0] === 'Locale.Set')
  assert.equal(sets.length, 1)
  assert.deepEqual(sets[0].arguments, ['Locale.Set', ''])
  assert.equal(document.documentElement.lang, 'en')
})

test('live locale switch re-localizes visible toast, save warning, and open settings note', async t => {
  const { $, load, storage, bridge, advance } = setup(t, { desktop: true, locale: 'en' })
  t.mock.method(console, 'error', () => {})
  await load()

  $('#toggle').onclick()
  failSave(storage)
  advance(25 * minute)
  assert.match($('#notice').textContent, /Focus complete/)
  assert.match($('#notice').textContent, /Could not save locally/)

  $('#settings').onclick()
  const [, onLocale] = bridge.on.mock.calls.find(call => call.arguments[0] === 'mygo:locale').arguments
  onLocale({ locale: 'zh-Hans', dir: 'ltr' })

  assert.match($('#notice').textContent, /专注完成/)
  assert.match($('#notice').textContent, /本地保存失败/)
  assert.doesNotMatch($('#notice').textContent, /Focus complete|Could not save/)
  assert.equal($('#settings-note').textContent, '时长可设为 1 到 90 分钟。')
})

test('web locale save failure reverts choice and shows localized error without losing timer warning', async t => {
  const { $, load, storage } = setup(t, { desktop: false, locale: 'en' })
  const errors = t.mock.method(console, 'error', () => {})
  await load()

  $('#settings').onclick()
  $('#language').value = 'ja'
  failSave(storage)
  $('#options').onsubmit({ preventDefault() {} })

  assert.ok(errors.mock.callCount() >= 1)
  assert.equal(document.documentElement.lang, 'en')
  assert.match($('#notice').textContent, /Could not change language/)
  assert.match($('#notice').textContent, /Could not save locally/)

  $('#settings').onclick()
  assert.equal($('#language').value, '')
})

test('desktop settings lazily sync Locale.Get, save Locale.Set, and recover on failure', async t => {
  const { $, load, bridge } = setup(t, { desktop: true, locale: 'en' })
  let backendChosen = 'en'
  let rejectNextSet = false
  bridge.call.mock.mockImplementation(async (method, arg) => {
    if (method === 'Locale.Get') return { chosen: backendChosen, locale: backendChosen || 'en' }
    if (method === 'Locale.Set') {
      if (rejectNextSet) throw new Error('locale failed')
      backendChosen = arg
      return { chosen: backendChosen, locale: backendChosen || 'en' }
    }
  })
  const errors = t.mock.method(console, 'error', () => {})
  await load()
  assert.equal(bridge.call.mock.callCount(), 0)

  $('#settings').onclick()
  await flush()
  assert.equal($('#language').value, 'en')

  $('#language').value = 'zh-Hant'
  $('#options').onsubmit({ preventDefault() {} })
  await flush()
  assert.equal(document.documentElement.lang, 'zh-Hant')
  assert.equal(document.title, '25:00 · 專注 · Pomori')
  assert.equal(backendChosen, 'zh-Hant')

  // A failing Locale.Set restores the prior choice and surfaces a localized toast.
  rejectNextSet = true
  $('#settings').onclick()
  await flush()
  assert.equal($('#language').value, 'zh-Hant')
  $('#language').value = 'ja'
  $('#options').onsubmit({ preventDefault() {} })
  await flush()
  assert.equal(errors.mock.callCount(), 1)
  assert.match($('#notice').textContent, /未能變更語言設定/)
  assert.equal(document.documentElement.lang, 'zh-Hant')

  // Reopening settings reflects the restored prior choice.
  $('#settings').onclick()
  assert.equal($('#language').value, 'zh-Hant')
})

test('web locale persists override in localStorage and follows languagechange when set to system', async t => {
  const { $, load, store, nav } = setup(t, { desktop: false, locale: 'en-US', storedLocale: 'zh-Hant' })
  await load()
  assert.equal(document.documentElement.lang, 'zh-Hant')
  assert.equal(document.title, '25:00 · 專注 · Pomori')

  // Switch back to System -> clears override and resolves to navigator.languages (en-US -> en).
  $('#settings').onclick()
  assert.equal($('#language').value, 'zh-Hant')
  $('#language').value = ''
  $('#options').onsubmit({ preventDefault() {} })
  assert.equal(store.has('pomori.locale'), false)
  assert.equal(document.documentElement.lang, 'en')
  assert.equal(document.title, '25:00 · Focus · Pomori')

  // Browser languagechange updates live while following system.
  nav.languages = ['ja-JP']
  nav.language = 'ja-JP'
  window.dispatchEvent(new Event('languagechange'))
  assert.equal(document.documentElement.lang, 'ja')
  assert.equal(document.title, '25:00 · 集中 · Pomori')

  // Choosing a manual override persists it and ignores subsequent languagechange events.
  $('#settings').onclick()
  $('#language').value = 'zh-Hans'
  $('#options').onsubmit({ preventDefault() {} })
  assert.equal(store.get('pomori.locale'), 'zh-Hans')
  assert.equal(document.documentElement.lang, 'zh-Hans')
  nav.languages = ['en-US']
  window.dispatchEvent(new Event('languagechange'))
  assert.equal(document.documentElement.lang, 'zh-Hans')
})
