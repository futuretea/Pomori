import test from 'node:test'
import assert from 'node:assert/strict'
import { createTimer } from '../src/timer.js'

const minute = 60_000
const start = new Date(2026, 11, 26, 23, 10).getTime()
let loadId = 0

// Exercise the application entry point with separate wall and elapsed clocks.
function setup(t, { desktop = false, initial = createTimer(), locale = 'zh-Hans', storedLocale = '' } = {}) {
  let wall = start, elapsed = 0
  const store = new Map([['pomori.v1', JSON.stringify(initial)]])
  if (storedLocale) store.set('pomori.locale', storedLocale)
  class WallDate extends Date {
    constructor(...args) { super(...(args.length ? args : [wall])) }
    static now() { return wall }
  }
  const storage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => { store.set(key, String(value)) },
    removeItem: key => { store.delete(key) },
  }
  const bridge = {
    locale,
    on: t.mock.fn(),
    call: t.mock.fn(async () => {}),
    window: { setAlwaysOnTop: t.mock.fn(async () => {}) },
  }
  const nav = { languages: [locale], language: locale }
  const globals = { Date: WallDate, localStorage: storage, navigator: nav, window: new EventTarget(), document: new EventTarget(),
    matchMedia: () => ({ matches: true, addEventListener() {} }), cancelAnimationFrame() {} }
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key])
  }
  if (desktop) window.mygo = bridge
  t.mock.method(performance, 'now', () => elapsed)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const $ = installView()
  return {
    $, storage, store, bridge, nav,
    load: () => import(`../src/app.js?load=${++loadId}`),
    saved: () => JSON.parse(store.get('pomori.v1')),
    advance(ms, adjustment = 0) {
      wall += ms + adjustment
      elapsed += ms
      t.mock.timers.tick(ms)
    },
  }
}

// Only the view surfaces used by the timer, statistics and notices are observed here.
function installView() {
  const nodes = new Map()
  function element() {
    const classes = new Set()
    const attrs = new Map()
    return {
      children: [], dataset: {}, style: { setProperty() {} },
      classList: {
        add: name => classes.add(name),
        remove: name => classes.delete(name),
        toggle: (name, force) => {
          if (force === undefined) classes.has(name) ? classes.delete(name) : classes.add(name)
          else force ? classes.add(name) : classes.delete(name)
        },
        contains: name => classes.has(name),
      },
      querySelector: $, cloneNode: element,
      setAttribute: (name, value) => attrs.set(name, String(value)),
      getAttribute: name => attrs.get(name) ?? null,
      contains: () => false,
      append(...children) { this.children.push(...children) },
      replaceChildren(...children) { this.children = children },
      showModal() { this.open = true },
      close() { this.open = false },
    }
  }
  function $(selector) {
    if (selector === 'dialog[open]') return null
    if (!nodes.has(selector)) nodes.set(selector, element())
    return nodes.get(selector)
  }
  Object.assign(document, {
    documentElement: { lang: '' },
    body: element(),
    createElement: element,
    querySelector: $,
    querySelectorAll: () => [],
  })
  return $
}

for (const desktop of [false, true]) {
  test(`${desktop ? 'desktop' : 'web'}: clock edits move the calendar, not the countdown`, async t => {
    const initial = createTimer()
    initial.history['2026-12-26'] = { minutes: 25, count: 1 }
    const { $, load, advance, saved } = setup(t, { desktop, initial })
    await load()
    $('#toggle').onclick()
    $('#stats').onclick()
    assert.equal($('#minutes').textContent, 25)
    advance(minute, 60 * minute)
    assert.equal(document.title, '24:00 · 专注 · Pomori')
    assert.equal($('#today b').textContent, 0)
    assert.equal($('#minutes').textContent, 0)
    assert.deepEqual($('#week').children.map(day => day.children[0]), [0, 0, 0, 0, 0, 25, 0])
    advance(minute, -60 * minute)
    assert.equal(document.title, '23:00 · 专注 · Pomori')
    assert.equal($('#today b').textContent, 25)
    assert.equal($('#count').textContent, 1)
    assert.deepEqual(saved().history, initial.history)
    assert.equal(saved().session.deadline, start + 25 * minute)
  })
}

test('returning to a hidden web timer counts time even if the elapsed clock stopped', async t => {
  const { $, load, advance, saved } = setup(t)
  await load()
  $('#toggle').onclick()
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  advance(0, 26 * minute)
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(document.title, '05:00 · 短休息 · Pomori')
  assert.deepEqual(saved().history, { '2026-12-26': { count: 1, minutes: 25 } })
})

function bellCalls(bridge, method) {
  return bridge.call.mock.calls.filter(call => call.arguments[0] === method)
}

test('desktop wake counts sleep and delivers one reminder at the original deadline', async t => {
  const { $, load, advance, bridge, saved } = setup(t, { desktop: true })
  await load()
  const [, power] = bridge.on.mock.calls.find(call => call.arguments[0] === 'sleeping').arguments
  $('#toggle').onclick()
  advance(minute)
  power(true)
  advance(0, 23 * minute)
  power(false)
  assert.equal(document.title, '01:00 · 专注 · Pomori')
  advance(minute)
  assert.equal(document.title, '05:00 · 短休息 · Pomori')
  const finished = bellCalls(bridge, 'Bell.Finished')
  assert.equal(finished.length, 1)
  const scheduled = bellCalls(bridge, 'Bell.Schedule')
  assert.equal(scheduled.length, 1)
  assert.deepEqual(finished[0].arguments, ['Bell.Finished', scheduled[0].arguments[3], true, true])
  assert.deepEqual(saved().history, { '2026-12-26': { count: 1, minutes: 25 } })
})

test('after correcting the clock, paused statistics change at the new midnight', async t => {
  const initial = createTimer()
  initial.history['2026-12-26'] = { minutes: 25, count: 1 }
  const { $, load, advance } = setup(t, { desktop: true, initial })
  await load()
  $('#toggle').onclick()
  advance(minute, 48 * minute)
  $('#toggle').onclick()
  $('#stats').onclick()
  assert.equal($('#minutes').textContent, 25)
  advance(minute + 100)
  assert.equal($('#minutes').textContent, 0)
  assert.equal($('#today b').textContent, 0)
})

for (const tickWhileHidden of [false, true]) {
  test(`a hidden web timer corrects a rollback (background tick: ${tickWhileHidden})`, async t => {
    const { $, load, advance, saved } = setup(t)
    await load()
    $('#toggle').onclick()
    document.hidden = true
    document.dispatchEvent(new Event('visibilitychange'))
    // A throttled page may receive its first time sample only on return.
    if (tickWhileHidden) advance(minute, -60 * minute)
    else advance(0, -60 * minute)
    document.hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    if (!tickWhileHidden) advance(minute)
    assert.equal(document.title, '24:00 · 专注 · Pomori')
    assert.equal(saved().session.deadline, start - 35 * minute)
    $('#toggle').onclick()
    await load()
    assert.equal(saved().session.left, 24 * minute)
    assert.equal(document.title, '24:00 · 专注 · Pomori')
  })
}

for (const paused of [false, true]) {
  test(`visible statistics follow clock edits without a countdown (paused: ${paused})`, async t => {
    const initial = createTimer()
    initial.history['2026-12-26'] = { minutes: 25, count: 1 }
    const { $, load, advance, saved } = setup(t, { desktop: true, initial })
    await load()
    if (paused) {
      $('#toggle').onclick()
      advance(minute)
      $('#toggle').onclick()
    }
    $('#stats').onclick()
    const snapshot = saved()
    advance(minute, 60 * minute)
    assert.equal($('#today b').textContent, 0)
    assert.equal($('#minutes').textContent, 0)
    assert.equal($('#count').textContent, 0)
    assert.deepEqual($('#week').children.map(day => day.children[0]), [0, 0, 0, 0, 0, 25, 0])
    advance(minute, -60 * minute)
    assert.equal($('#today b').textContent, 25)
    assert.equal($('#count').textContent, 1)
    assert.equal($('#week').children.at(-1).children[0], 25)
    assert.deepEqual(saved(), snapshot)
    assert.equal(document.title, paused ? '24:00 · 专注 · Pomori' : '25:00 · 专注 · Pomori')
  })
}

for (const mode of ['short', 'focus']) {
  test(`${mode} completion on a temporary date preserves the week after rollback and reload`, async t => {
    const initial = createTimer()
    initial.mode = mode
    initial.history['2026-12-20'] = { minutes: 25, count: 1 }
    const { $, load, advance, saved } = setup(t, { initial })
    await load()
    $('#toggle').onclick()
    advance((mode === 'short' ? 5 : 25) * minute, 60 * minute)
    assert.equal(saved().session, null)
    const expected = { ...initial.history }
    if (mode === 'focus') expected['2026-12-27'] = { minutes: 25, count: 1 }
    assert.deepEqual(saved().history, expected)
    advance(minute, -60 * minute)
    await load()
    $('#stats').onclick()
    assert.deepEqual($('#week').children.map(day => day.children[0]), [25, 0, 0, 0, 0, 0, 0])
    assert.deepEqual(saved().history, expected)
  })
}

test('starting from a stale page preserves newer totals and adds the next focus once', async t => {
  const initial = createTimer()
  initial.history['2026-12-26'] = { count: 1, minutes: 10 }
  const { $, load, storage, saved, advance } = setup(t, { initial })
  await load()
  const history = {
    '2026-12-25': { count: 2, minutes: 50 },
    '2026-12-26': { count: 2, minutes: 35 },
  }
  storage.setItem('pomori.v1', JSON.stringify({ ...initial, history }))
  $('#toggle').onclick()
  assert.deepEqual(saved().history, history)
  assert.equal($('#today b').textContent, 35)
  advance(25 * minute)
  await load()
  assert.deepEqual(saved().history, { ...history, '2026-12-26': { count: 3, minutes: 60 } })
  assert.equal($('#today b').textContent, 60)
})

test('an idle page starts the next group after another page completes four focuses', async t => {
  const { $, load, storage, saved, advance } = setup(t)
  await load()
  const other = createTimer()
  other.mode = 'long'
  other.completed = 4
  other.history['2026-12-26'] = { count: 4, minutes: 100 }
  storage.setItem('pomori.v1', JSON.stringify(other))
  $('#toggle').onclick()
  assert.equal($('#round').textContent, '第 1 / 4 轮')
  advance(25 * minute)
  assert.equal(saved().completed, 1)
  assert.deepEqual(saved().history['2026-12-26'], { count: 5, minutes: 125 })
})

test('an unsaved branch cannot replace a longer focus saved by another page', async t => {
  const initial = createTimer()
  initial.minutes.focus = 1
  const { $, load, storage, advance, saved } = setup(t, { initial })
  t.mock.method(console, 'error', () => {})
  await load()
  const write = storage.setItem
  failSave(storage)
  $('#toggle').onclick()
  advance(minute)
  $('#skip').onclick()
  $('#toggle').onclick()
  advance(minute)
  assert.equal($('#today b').textContent, 2)
  storage.setItem = write
  const other = createTimer()
  other.history['2026-12-26'] = { count: 1, minutes: 25 }
  storage.setItem('pomori.v1', JSON.stringify(other))
  $('#toggle').onclick()
  assert.deepEqual(saved(), other)
  assert.match($('#notice').textContent, /未保存/)
  assert.match($('#notice').textContent, /刷新/)
  await load()
  assert.equal($('#today b').textContent, 25)
})

test('pausing a stale focus leaves the other page’s completed session intact', async t => {
  const { $, load, storage, advance, saved } = setup(t)
  await load()
  $('#toggle').onclick()
  advance(minute)
  const other = createTimer()
  other.mode = 'short'
  other.completed = 1
  other.history['2026-12-26'] = { count: 1, minutes: 25 }
  storage.setItem('pomori.v1', JSON.stringify(other))

  $('#toggle').onclick()
  assert.equal($('#toggle span').textContent, '继续专注')
  assert.deepEqual(saved(), other)
  assert.match($('#notice').textContent, /本页未保存/)
  assert.match($('#notice').textContent, /刷新将放弃本页进度/)
  await load()
  assert.equal(document.title, '05:00 · 短休息 · Pomori')
  assert.equal($('#today b').textContent, 25)
  assert.deepEqual(saved(), other)
})

test('a delayed clock correction never credits an already settled focus twice', async t => {
  const { $, load, storage, advance, saved } = setup(t)
  await load()
  $('#toggle').onclick()
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  const other = createTimer()
  other.completed = 1
  other.mode = 'short'
  other.history['2026-12-26'] = { count: 1, minutes: 25 }
  storage.setItem('pomori.v1', JSON.stringify(other))
  // The other page already settled after a one-minute rollback. Resume this
  // page with the same wall and elapsed readings but no intermediate tick.
  t.mock.timers.reset()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  advance(25 * minute, -minute)
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(saved(), other)
  assert.match($('#notice').textContent, /刷新/)
  await load()
  assert.equal($('#today b').textContent, 25)
  assert.equal(document.title, '05:00 · 短休息 · Pomori')
})

test('a background write failure is visible on return, but not after a successful save', async t => {
  const { $, load, storage, saved, advance, bridge } = setup(t, { desktop: true })
  t.mock.method(console, 'error', () => {})
  await load()
  const notice = $('#notice')
  const classes = new Set()
  notice.classList = { add: name => classes.add(name), remove: name => classes.delete(name) }
  $('#toggle').onclick()
  const write = storage.setItem
  failSave(storage)
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  advance(25 * minute)
  advance(5000)
  storage.setItem = write
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  assert.ok(classes.has('visible'))
  assert.match(notice.textContent, /保存失败/)
  assert.deepEqual(saved().history, {})
  // A covered desktop window may stay visible throughout a focus change.
  window.dispatchEvent(new Event('blur'))
  advance(5000)
  window.dispatchEvent(new Event('focus'))
  assert.ok(classes.has('visible'))
  assert.match(notice.textContent, /保存失败/)
  assert.deepEqual(saved().history, {})
  $('#toggle').onclick()
  assert.deepEqual(saved().history, { '2026-12-26': { count: 1, minutes: 25 } })
  assert.equal(notice.textContent, '')
  advance(5000)
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('focus'))
  assert.equal(classes.has('visible'), false)
  assert.equal(bellCalls(bridge, 'Bell.Finished').length, 1)
})

function failSave(storage) {
  storage.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError') }
}

test('a failed completion write stays visible alongside the reminder', async t => {
  const { $, load, advance, storage, bridge } = setup(t, { desktop: true })
  const errors = t.mock.method(console, 'error', () => {})
  await load()
  $('#toggle').onclick()
  const write = storage.setItem
  failSave(storage)
  advance(25 * minute)
  assert.equal(errors.mock.calls[0].arguments[1].name, 'QuotaExceededError')
  assert.match($('#notice').textContent, /保存失败/)
  assert.match($('#notice').textContent, /专注完成/)
  assert.equal($('#today b').textContent, 25)
  const scheduled = bellCalls(bridge, 'Bell.Schedule')
  assert.deepEqual(bellCalls(bridge, 'Bell.Finished')[0].arguments, ['Bell.Finished', scheduled[0].arguments[3], true, true])
  storage.setItem = write
  $('#toggle').onclick()
  assert.match($('#notice').textContent, /专注完成/)
  assert.doesNotMatch($('#notice').textContent, /保存失败/)
})

test('a successful save clears the warning from an earlier failed write', async t => {
  const { $, load, storage, saved } = setup(t, { desktop: true })
  t.mock.method(console, 'error', () => {})
  await load()
  const write = storage.setItem
  failSave(storage)
  $('#toggle').onclick()
  assert.match($('#notice').textContent, /保存失败/)
  storage.setItem = write
  $('#volume').onclick()
  assert.equal(saved().sound, false)
  assert.match($('#notice').textContent, /提示音已关闭/)
  assert.doesNotMatch($('#notice').textContent, /保存失败/)
})

test('notification denial does not undo completion or replay on restart', async t => {
  const { $, load, advance, saved, bridge } = setup(t, { desktop: true })
  const denied = new Error('Notification denied')
  bridge.call.mock.mockImplementation(async method => {
    if (method === 'Bell.Finished') throw denied
  })
  const errors = t.mock.method(console, 'error', () => {})
  await load()
  $('#toggle').onclick()
  advance(25 * minute)
  await Promise.resolve()
  assert.equal(errors.mock.calls[0].arguments[1], denied)
  assert.match($('#notice').textContent, /通知权限/)
  assert.deepEqual(saved().history, { '2026-12-26': { count: 1, minutes: 25 } })
  await load()
  assert.equal(document.title, '05:00 · 短休息 · Pomori')
  assert.equal($('#today b').textContent, 25)
  assert.equal(bellCalls(bridge, 'Bell.Finished').length, 1)
})

test('reopening an overdue focus credits its deadline day without a native reminder', async t => {
  const initial = createTimer()
  initial.session = { minutes: 25, deadline: new Date(2026, 11, 26, 0, 5).getTime() }
  const { load, saved, bridge } = setup(t, { desktop: true, initial })
  await load()
  await load()
  assert.deepEqual(saved().history, { '2026-12-26': { count: 1, minutes: 25 } })
  assert.equal(saved().session, null)
  assert.equal(bridge.call.mock.callCount(), 0)
})

for (const writable of [true, false]) {
  test(`a rejected pin restores the setting without changing progress (writable: ${writable})`, async t => {
    const initial = createTimer()
    initial.pinned = true
    initial.session = { minutes: 25, left: 123456, deadline: null }
    const { $, load, storage, saved, bridge } = setup(t, { desktop: true, initial })
    if (!writable) failSave(storage)
    const denied = new Error('Cannot pin')
    const errors = t.mock.method(console, 'error', () => {})
    bridge.window.setAlwaysOnTop.mock.mockImplementation(async () => { throw denied })
    await load()
    assert.equal(errors.mock.calls[0].arguments[1], denied)
    assert.match($('#notice').textContent, /置顶/)
    if (!writable) assert.match($('#notice').textContent, /保存失败/)
    assert.equal(saved().pinned, !writable)
    assert.deepEqual(saved().session, initial.session)
    assert.equal(document.title, '02:04 · 专注 · Pomori')
  })
}

test('desktop alarm syncs schedule, updates, cancels, and settles on focus', async t => {
  const { $, load, advance, bridge } = setup(t, { desktop: true })
  await load()
  assert.equal(bridge.call.mock.callCount(), 0)

  $('#toggle').onclick()
  let scheduled = bellCalls(bridge, 'Bell.Schedule')
  assert.equal(scheduled.length, 1)
  const [, pageId, seq1, token1, delay1, deadline1, focus1, sound1] = scheduled[0].arguments
  assert.equal(seq1, 1)
  assert.equal(delay1, 25 * minute)
  assert.equal(deadline1, start + 25 * minute)
  assert.equal(focus1, true)
  assert.equal(sound1, true)

  // Toggling sound while running updates the existing alarm token with a higher opSeq.
  $('#volume').onclick()
  scheduled = bellCalls(bridge, 'Bell.Schedule')
  assert.equal(scheduled.length, 2)
  assert.deepEqual(scheduled[1].arguments, ['Bell.Schedule', pageId, 2, token1, 25 * minute, start + 25 * minute, true, false])

  // Clock edits keep the same alarm token and shift its deadline.
  advance(minute, 10 * minute)
  scheduled = bellCalls(bridge, 'Bell.Schedule')
  assert.equal(scheduled.length, 3)
  assert.deepEqual(scheduled[2].arguments, ['Bell.Schedule', pageId, 3, token1, 24 * minute, start + 35 * minute, true, false])

  // Pausing cancels the native fallback alarm with the next monotonic opSeq.
  $('#toggle').onclick()
  const cancels = bellCalls(bridge, 'Bell.Cancel')
  assert.equal(cancels.length, 1)
  assert.deepEqual(cancels[0].arguments, ['Bell.Cancel', pageId, 4])

  // Resuming allocates a new alarm token; focusing after a throttled deadline settles immediately.
  $('#toggle').onclick()
  scheduled = bellCalls(bridge, 'Bell.Schedule')
  assert.equal(scheduled.length, 4)
  const token2 = scheduled[3].arguments[3]
  assert.notEqual(token2, token1)
  assert.equal(scheduled[3].arguments[2], 5)
  t.mock.timers.reset()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  advance(24 * minute)
  window.dispatchEvent(new Event('focus'))
  const finished = bellCalls(bridge, 'Bell.Finished')
  assert.equal(finished.length, 1)
  assert.deepEqual(finished[0].arguments, ['Bell.Finished', token2, true, false])
})

test('idle refresh skips rebuilding unchanged statistics DOM', async t => {
  const initial = createTimer()
  initial.history['2026-12-26'] = { minutes: 25, count: 1 }
  const { $, load, advance } = setup(t, { desktop: true, initial })
  await load()
  let weekRebuilds = 0
  const week = $('#week')
  const replaceChildren = week.replaceChildren.bind(week)
  week.replaceChildren = (...children) => {
    weekRebuilds++
    return replaceChildren(...children)
  }

  $('#stats').onclick()
  assert.equal(weekRebuilds, 1)
  advance(minute)
  assert.equal(weekRebuilds, 1)
  advance(minute, 60 * minute)
  assert.equal(weekRebuilds, 2)
})

test('pagehide cancels an active desktop alarm and focus refreshes stale statistics', async t => {
  const initial = createTimer()
  initial.history['2026-12-26'] = { minutes: 25, count: 1 }
  const { $, load, advance, bridge } = setup(t, { desktop: true, initial })
  await load()

  // Advance across midnight without ticking timers, then focus the covered window.
  t.mock.timers.reset()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  advance(0, 60 * minute)
  assert.equal($('#today b').textContent, 25)
  window.dispatchEvent(new Event('focus'))
  assert.equal($('#today b').textContent, 0)

  $('#toggle').onclick()
  const scheduled = bellCalls(bridge, 'Bell.Schedule')
  assert.equal(scheduled.length, 1)
  window.dispatchEvent(new Event('pagehide'))
  const cancels = bellCalls(bridge, 'Bell.Cancel')
  assert.equal(cancels.length, 1)
  assert.deepEqual(cancels[0].arguments, ['Bell.Cancel', scheduled[0].arguments[1], 2])
})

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

async function flush() {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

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
