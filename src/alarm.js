function releaseWakeLock(state) {
  state.wanted = false
  state.retryNeeded = false
  if (!state.sentinel) return
  const current = state.sentinel
  state.sentinel = null
  current.release?.().catch(() => {})
}

function attachWakeLock(state, api, lock) {
  state.acquiring = false
  if (!state.wanted || document.hidden) {
    lock?.release?.().catch(() => {})
    return
  }
  if (lock?.released) {
    if (state.retryNeeded) acquireWakeLock(state, api)
    return
  }
  state.sentinel = lock
  lock?.addEventListener?.('release', () => {
    if (state.sentinel === lock) state.sentinel = null
  })
}

function acquireWakeLock(state, api) {
  state.acquiring = true
  state.retryNeeded = false
  api.request('screen').then(
    lock => attachWakeLock(state, api, lock),
    () => {
      state.acquiring = false
      if (state.retryNeeded && state.wanted && !document.hidden) acquireWakeLock(state, api)
    },
  )
}

function createWebWakeLock() {
  const state = { sentinel: null, acquiring: false, wanted: false, retryNeeded: false }

  function sync(active) {
    const api = globalThis.navigator?.wakeLock
    if (typeof api?.request !== 'function') return
    state.wanted = Boolean(active && !document.hidden)
    if (!state.wanted) {
      releaseWakeLock(state)
      return
    }
    if (state.sentinel) return
    if (state.acquiring) {
      state.retryNeeded = true
      return
    }
    acquireWakeLock(state, api)
  }

  return { sync, release: () => releaseWakeLock(state) }
}

export function createAlarm(desktop) {
  const pageId = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  const webWakeLock = desktop ? null : createWebWakeLock()
  let alarmSeq = 0
  let opSeq = 0
  let activeToken = ''
  let lastKey = ''

  function cancel() {
    webWakeLock?.release()
    if (!desktop || !activeToken) return
    activeToken = ''
    lastKey = ''
    desktop.call('Bell.Cancel', pageId, ++opSeq)
      .catch(error => console.error('Cancel reminder failed', error))
  }

  function sync(timer, now) {
    const deadline = timer.session?.deadline
    const keepAwake = timer.keepAwake !== false
    if (!desktop) {
      webWakeLock?.sync(Boolean(deadline && keepAwake))
      return
    }
    if (!deadline) {
      cancel()
      return
    }
    if (!activeToken) activeToken = `${pageId}:${++alarmSeq}`
    const focus = timer.mode === 'focus'
    const key = `${activeToken}:${deadline}:${focus}:${timer.sound}:${keepAwake}`
    if (key === lastKey) return
    lastKey = key
    const delay = Math.max(0, Math.round(deadline - now))
    desktop.call('Bell.Schedule', pageId, ++opSeq, activeToken, delay, Math.round(deadline), focus, timer.sound, keepAwake)
      .catch(error => console.error('Schedule reminder failed', error))
  }

  function claimFinished() {
    webWakeLock?.release()
    const token = activeToken
    activeToken = ''
    lastKey = ''
    return token
  }

  return { sync, cancel, claimFinished }
}
