import test from 'node:test'
import assert from 'node:assert/strict'
import { createTimer } from '../src/timer.js'
import { bellCalls, minute, setup, start } from './app-harness.js'

test('desktop tray syncs running, clock shifts, pause, idle completion, and pagehide clear', async t => {
  const { $, load, advance, bridge } = setup(t, { desktop: true, platform: 'darwin', locale: 'en' })
  await load()

  // Idle startup emits no tray IPC.
  assert.equal(bellCalls(bridge, 'Tray.Sync').length, 0)

  // Start Focus -> running sync with deadline.
  $('#toggle').onclick()
  let syncs = bellCalls(bridge, 'Tray.Sync')
  assert.equal(syncs.length, 1)
  const [, pageId, seq1, state1, mode1, left1, deadline1] = syncs[0].arguments
  assert.equal(seq1, 1)
  assert.equal(state1, 'running')
  assert.equal(mode1, 'focus')
  assert.equal(left1, 0)
  assert.equal(deadline1, start + 25 * minute)

  // Toggling sound does not emit redundant tray IPC.
  $('#volume').onclick()
  assert.equal(bellCalls(bridge, 'Tray.Sync').length, 1)

  // Wall-clock edit shifts deadline and re-syncs tray.
  advance(minute, 10 * minute)
  syncs = bellCalls(bridge, 'Tray.Sync')
  assert.equal(syncs.length, 2)
  assert.deepEqual(syncs[1].arguments, ['Tray.Sync', pageId, 2, 'running', 'focus', 0, start + 35 * minute])

  // Pause -> paused sync with exact remaining milliseconds.
  $('#toggle').onclick()
  syncs = bellCalls(bridge, 'Tray.Sync')
  assert.equal(syncs.length, 3)
  assert.deepEqual(syncs[2].arguments, ['Tray.Sync', pageId, 3, 'paused', 'focus', 24 * minute, 0])

  // Resume and finish -> Tray.Clear (ctx-free) clears menu bar countdown safely even across reload.
  $('#toggle').onclick()
  advance(24 * minute)
  syncs = bellCalls(bridge, 'Tray.Sync')
  assert.equal(syncs.length, 4)
  let clears = bellCalls(bridge, 'Tray.Clear')
  assert.equal(clears.length, 1)
  assert.deepEqual(clears[0].arguments, ['Tray.Clear', pageId, 5])

  // Pagehide while idle emits no extra Tray.Clear; pagehide while paused emits Tray.Clear.
  window.dispatchEvent(new Event('pagehide'))
  assert.equal(bellCalls(bridge, 'Tray.Clear').length, 1)

  $('#toggle').onclick()
  $('#toggle').onclick()
  window.dispatchEvent(new Event('pagehide'))
  clears = bellCalls(bridge, 'Tray.Clear')
  assert.equal(clears.length, 2)
  assert.deepEqual(clears[1].arguments, ['Tray.Clear', pageId, 8])
})

test('desktop restores paused timer into tray immediately on startup', async t => {
  const initial = createTimer()
  initial.mode = 'short'
  initial.session = { minutes: 5, left: 185_000, deadline: null }
  const { load, bridge } = setup(t, { desktop: true, platform: 'windows', initial, locale: 'en' })
  await load()

  const syncs = bellCalls(bridge, 'Tray.Sync')
  assert.equal(syncs.length, 1)
  assert.equal(syncs[0].arguments[2], 1)
  assert.equal(syncs[0].arguments[3], 'paused')
  assert.equal(syncs[0].arguments[4], 'short')
  assert.equal(syncs[0].arguments[5], 185_000)
  assert.equal(syncs[0].arguments[6], 0)
})

for (const platform of ['ios', 'android']) {
  test(`${platform}: mobile never invokes desktop Tray IPC`, async t => {
    const { $, load, bridge } = setup(t, { desktop: true, platform, locale: 'en' })
    await load()
    $('#toggle').onclick()
    $('#toggle').onclick()
    window.dispatchEvent(new Event('pagehide'))
    assert.equal(bellCalls(bridge, 'Tray.Sync').length, 0)
    assert.equal(bellCalls(bridge, 'Tray.Clear').length, 0)
  })
}
