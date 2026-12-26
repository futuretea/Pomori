export function createAlarm(desktop) {
  const pageId = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  let alarmSeq = 0
  let opSeq = 0
  let activeToken = ''
  let lastKey = ''

  function cancel() {
    if (!desktop || !activeToken) return
    activeToken = ''
    lastKey = ''
    desktop.call('Bell.Cancel', pageId, ++opSeq)
      .catch(error => console.error('Cancel reminder failed', error))
  }

  function sync(timer, now) {
    if (!desktop) return
    const deadline = timer.session?.deadline
    if (!deadline) {
      cancel()
      return
    }
    if (!activeToken) activeToken = `${pageId}:${++alarmSeq}`
    const focus = timer.mode === 'focus'
    const key = `${activeToken}:${deadline}:${focus}:${timer.sound}`
    if (key === lastKey) return
    lastKey = key
    const delay = Math.max(0, Math.round(deadline - now))
    desktop.call('Bell.Schedule', pageId, ++opSeq, activeToken, delay, Math.round(deadline), focus, timer.sound)
      .catch(error => console.error('Schedule reminder failed', error))
  }

  function claimFinished() {
    const token = activeToken
    activeToken = ''
    lastKey = ''
    return token
  }

  return { sync, cancel, claimFinished }
}
