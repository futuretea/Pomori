import test from 'node:test'
import assert from 'node:assert/strict'
import { createTimer } from '../src/timer.js'
import { bellCalls, flush, minute, setup } from './app-harness.js'

for (const platform of ['ios', 'android']) {
  test(`${platform}: hides always-on-top, exposes keep-awake, omits keyboard shortcut hint, and syncs keepAwake`, async t => {
    const legacy = createTimer()
    legacy.pinned = true
    delete legacy.keepAwake
    const { $, load, bridge, saved } = setup(t, { desktop: true, platform, initial: legacy, locale: 'en' })
    await load()

    assert.equal($('#pinRow').hidden, true)
    assert.equal($('#awakeRow').hidden, false)
    assert.equal($('#volume').hidden, false)
    assert.equal($('#toggle').title, '')
    assert.equal(bridge.window.setAlwaysOnTop.mock.callCount(), 0)

    // Legacy saved state without keepAwake defaults to true and sends keepAwake=true to Bell.Schedule.
    $('#toggle').onclick()
    let scheduled = bellCalls(bridge, 'Bell.Schedule')
    assert.equal(scheduled.length, 1)
    assert.equal(scheduled[0].arguments[8], true)

    // Disabling keep-awake in Settings persists and immediately reschedules with keepAwake=false.
    $('#settings').onclick()
    assert.equal($('#awake').checked, true)
    $('#awake').checked = false
    $('#options').onsubmit({ preventDefault() {} })
    assert.equal(saved().keepAwake, false)
    scheduled = bellCalls(bridge, 'Bell.Schedule')
    assert.equal(scheduled.length, 2)
    assert.equal(scheduled[1].arguments[8], false)
  })
}

test('mobile app settles overdue session once upon returning from background suspend', async t => {
  const { $, load, advance, bridge, saved } = setup(t, { desktop: true, platform: 'ios', locale: 'en' })
  await load()
  const [, power] = bridge.on.mock.calls.find(call => call.arguments[0] === 'sleeping').arguments

  $('#toggle').onclick()
  advance(minute)
  power(true)
  advance(0, 26 * minute)
  power(false)

  assert.equal(document.title, '05:00 · Short Break · Pomori')
  assert.deepEqual(saved().history, { '2026-12-26': { count: 1, minutes: 25 } })
  assert.equal(bellCalls(bridge, 'Bell.Finished').length, 1)
})

test('mobile app counts elapsed background time even if visibilitychange or focus arrives before sleeping bridge events', async t => {
  const { $, load, advance, bridge, saved } = setup(t, { desktop: true, platform: 'android', locale: 'en' })
  await load()
  const [, power] = bridge.on.mock.calls.find(call => call.arguments[0] === 'sleeping').arguments

  $('#toggle').onclick()
  advance(minute)
  // OS suspends WebView before async bridge sleeping(true) runs in JS.
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  advance(0, 26 * minute)

  // Focus and visibilitychange fire on resume before queued sleeping events arrive.
  window.dispatchEvent(new Event('focus'))
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))

  assert.equal(document.title, '05:00 · Short Break · Pomori')
  assert.deepEqual(saved().history, { '2026-12-26': { count: 1, minutes: 25 } })
  assert.equal(bellCalls(bridge, 'Bell.Finished').length, 1)

  // Late arrival of queued sleeping(true)/sleeping(false) must not double-credit or break state.
  power(true)
  power(false)
  assert.deepEqual(saved().history, { '2026-12-26': { count: 1, minutes: 25 } })
  assert.equal(bellCalls(bridge, 'Bell.Finished').length, 1)
})

test('web browser with Screen Wake Lock acquires, retries after hidden rejection, handles external release, and honors setting', async t => {
  const locks = []
  let nextBehavior = null
  const wakeLock = {
    request: t.mock.fn(() => new Promise((resolve, reject) => {
      const sentinel = {
        released: false,
        listeners: [],
        addEventListener: (_, fn) => sentinel.listeners.push(fn),
        release: t.mock.fn(async () => {
          sentinel.released = true
          for (const fn of sentinel.listeners) fn()
        }),
      }
      if (nextBehavior) {
        const handler = nextBehavior
        nextBehavior = null
        handler({ resolve: () => { locks.push(sentinel); resolve(sentinel) }, reject })
      } else {
        locks.push(sentinel)
        resolve(sentinel)
      }
    })),
  }

  const { $, load, saved } = setup(t, { desktop: false, locale: 'en', wakeLock })
  await load()
  assert.equal($('#pinRow').hidden, true)
  assert.equal($('#awakeRow').hidden, false)

  $('#toggle').onclick()
  await flush()
  assert.equal(wakeLock.request.mock.callCount(), 1)
  assert.equal(locks[0].released, false)

  // External release (e.g. OS reclaimed lock) allows next sync/visibility return to re-acquire.
  await locks[0].release()
  document.dispatchEvent(new Event('visibilitychange'))
  await flush()
  assert.equal(wakeLock.request.mock.callCount(), 2)
  assert.equal(locks[1].released, false)

  // Hiding the tab releases the lock; if an in-flight request rejects after returning visible, it retries once.
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(locks[1].released, true)

  let rejectInFlight
  nextBehavior = ({ reject }) => { rejectInFlight = reject }
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  rejectInFlight(new Error('NotAllowedError'))
  await flush()
  assert.equal(wakeLock.request.mock.callCount(), 4)
  assert.equal(locks[2].released, false)

  // Disabling keepAwake in web Settings immediately releases the wake lock.
  $('#settings').onclick()
  $('#awake').checked = false
  $('#options').onsubmit({ preventDefault() {} })
  assert.equal(saved().keepAwake, false)
  assert.equal(locks[2].released, true)
})
