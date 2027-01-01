export const modeKeys = ['focus', 'short', 'long']

export function dayKey(date) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

export function lastWeek(now = new Date()) {
  return Array.from({ length: 7 }, (_, i) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + i))
}

export function createTimer() {
  return {
    minutes: { focus: 25, short: 5, long: 15 },
    sound: true, still: false, pinned: false, keepAwake: true,
    history: {}, completed: 0, mode: 'focus', session: null,
  }
}

// While awake, wall-clock edits must not count as time spent focusing.
// Sleep can stop the monotonic clock, but it cannot move wall time backwards.
export function sessionClock(timer, save) {
  let offset
  return function readClock(wall, monotonic, mayHaveSlept = false) {
    const next = wall - monotonic
    if (offset === undefined || !timer.session?.deadline || (mayHaveSlept && next > offset)) {
      offset = next
    } else if (Math.abs(next - offset) >= 1000) {
      timer.session.deadline += Math.round(next - offset)
      offset = next
      save(wall)
    }
    return wall
  }
}

export function remaining(timer, now) {
  const session = timer.session
  if (!session) return timer.minutes[timer.mode] * 60000
  if (session.deadline === null) return session.left
  return Math.max(0, session.deadline - now)
}

export function toggleTimer(timer, now) {
  const left = remaining(timer, now)
  if (timer.session?.deadline) {
    timer.session = { minutes: timer.session.minutes, left, deadline: null }
    return
  }
  timer.session = {
    minutes: timer.session?.minutes ?? timer.minutes[timer.mode],
    deadline: now + left,
  }
}

export function selectMode(timer, mode) {
  if (mode === 'focus' && timer.completed === 4) timer.completed = 0
  timer.session = null
  timer.mode = mode
}

export function skipTarget(mode) {
  return mode === 'focus' ? 'short' : 'focus'
}

export function skip(timer) {
  selectMode(timer, skipTarget(timer.mode))
}

// Account at the deadline, not the time a sleeping machine wakes up.
export function finishDue(timer, now) {
  const end = timer.session?.deadline
  if (!end || now < end) return null
  const finished = timer.mode
  if (finished === 'focus') {
    const key = dayKey(new Date(end))
    const total = timer.history[key] ??= { count: 0, minutes: 0 }
    total.count++
    total.minutes += timer.session.minutes
    timer.completed++
    selectMode(timer, timer.completed === 4 ? 'long' : 'short')
  } else {
    selectMode(timer, 'focus')
  }
  return finished
}
