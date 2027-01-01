import test from 'node:test'
import assert from 'node:assert/strict'
import { createTimer, dayKey, finishDue, lastWeek, remaining, selectMode, sessionClock, skip, skipTarget, toggleTimer } from '../src/timer.js'

const minute = 60_000
const start = new Date(2026, 11, 26, 9).getTime()

test('pause, reopen and resume preserve partial seconds and the initial session length', () => {
  let timer = createTimer()
  toggleTimer(timer, start)
  toggleTimer(timer, start + 1310)
  timer.minutes.focus = 10
  timer = JSON.parse(JSON.stringify(timer))
  const resume = start + 40 * minute
  assert.equal(remaining(timer, resume), 25 * minute - 1310)
  assert.equal(finishDue(timer, resume), null)
  toggleTimer(timer, resume)
  const end = resume + 25 * minute - 1310
  assert.equal(finishDue(timer, end - 1), null)
  assert.equal(remaining(timer, end - 1), 1)
  assert.equal(finishDue(timer, end), 'focus')
  assert.equal(timer.history[dayKey(new Date(start))].minutes, 25)
  skip(timer)
  assert.equal(remaining(timer, end), 10 * minute)
})

test('each fourth completed focus earns a long break; no stage starts by itself', () => {
  const timer = createTimer()
  let now = start
  for (let i = 1; i <= 5; i++) {
    assert.equal(timer.mode, 'focus')
    toggleTimer(timer, now)
    now += 25 * minute
    assert.equal(finishDue(timer, now), 'focus')
    assert.equal(timer.session, null)
    assert.equal(timer.mode, i === 4 ? 'long' : 'short')
    assert.equal(remaining(timer, now), (i === 4 ? 15 : 5) * minute)
    toggleTimer(timer, now)
    now += remaining(timer, now)
    assert.equal(finishDue(timer, now), i === 4 ? 'long' : 'short')
    assert.equal(timer.session, null)
  }
  assert.equal(timer.completed, 1)
  assert.deepEqual(timer.history[dayKey(new Date(start))], { count: 5, minutes: 125 })
})

test('entering a new group clears the previous four even if the first focus is skipped', () => {
  const timer = createTimer()
  timer.completed = 3
  toggleTimer(timer, start)
  finishDue(timer, start + 25 * minute)
  assert.equal(timer.completed, 4)
  assert.equal(timer.mode, 'long')
  skip(timer)
  skip(timer)
  assert.equal(timer.mode, 'short')
  assert.equal(timer.completed, 0)
})

test('wall-clock jumps in either direction preserve elapsed time, sleep counts normally', () => {
  const timer = createTimer()
  let saved
  const clock = sessionClock(timer, () => { saved = structuredClone(timer) })
  toggleTimer(timer, clock(start, 0))
  const ahead = clock(start + 31 * minute, minute)
  assert.equal(finishDue(timer, ahead), null)
  assert.equal(remaining(saved, ahead), 24 * minute)
  const behind = clock(start - 8 * minute, 2 * minute)
  assert.equal(remaining(timer, behind), 23 * minute)
  const wake = clock(behind + 15 * minute, 2 * minute, true)
  assert.equal(remaining(timer, wake), 8 * minute)
  assert.equal(finishDue(timer, clock(wake + 8 * minute, 10 * minute)), 'focus')
})

test('reset, skip, and switching modes do not credit incomplete work', () => {
  assert.equal(skipTarget('focus'), 'short')
  assert.equal(skipTarget('short'), 'focus')
  assert.equal(skipTarget('long'), 'focus')
  const timer = createTimer()
  toggleTimer(timer, start)
  selectMode(timer, timer.mode)
  assert.equal(remaining(timer, start + 10 * minute), 25 * minute)
  toggleTimer(timer, start + 10 * minute)
  skip(timer)
  assert.equal(timer.mode, 'short')
  assert.equal(finishDue(timer, start + 60 * minute), null)
  selectMode(timer, 'long')
  assert.equal(remaining(timer, start), 15 * minute)
  assert.deepEqual(timer.history, {})
  assert.equal(timer.completed, 0)
})

test('a date rollback across midnight does not erase completed work', () => {
  const timer = createTimer()
  const midnight = new Date(2026, 11, 26).getTime()
  timer.minutes.focus = 1
  const clock = sessionClock(timer, () => {})
  toggleTimer(timer, clock(midnight, 0))
  finishDue(timer, clock(midnight + minute, minute))
  toggleTimer(timer, clock(midnight + minute, minute))
  const previousDay = clock(midnight - 54 * minute, 6 * minute)
  assert.equal(finishDue(timer, previousDay), 'short')
  assert.deepEqual(timer.history[dayKey(new Date(midnight))], { count: 1, minutes: 1 })
})

test('a delayed wake after midnight credits the deadline date exactly once', () => {
  const timer = createTimer()
  const before = new Date(2026, 11, 31, 23, 30)
  const wake = new Date(2027, 0, 1, 8)
  toggleTimer(timer, before.getTime())
  const restored = JSON.parse(JSON.stringify(timer))
  assert.equal(remaining(restored, wake.getTime()), 0)
  assert.equal(finishDue(restored, wake.getTime()), 'focus')
  assert.equal(finishDue(restored, wake.getTime() + 1000), null)
  assert.deepEqual(restored.history, { [dayKey(before)]: { count: 1, minutes: 25 } })
  assert.equal(restored.mode, 'short')
  assert.equal(remaining(restored, wake.getTime()), 5 * minute)
  assert.equal(dayKey(lastWeek(wake)[0]), dayKey(new Date(2026, 11, 26)))
})
