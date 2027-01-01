import { createTimer, dayKey, finishDue, lastWeek, modeKeys, remaining, selectMode, sessionClock, skip, skipTarget, toggleTimer } from './timer.js'
import { createAlarm } from './alarm.js'
import { applyDocumentLocale, createLocaleController, modeLabel, supportedLocales, toggleLabelKey, weekdayLabel } from './i18n.js'
import { greet, setMotion } from './scene.js'

const $ = selector => document.querySelector(selector)
const body = document.body
const settings = $('#preferences')
const confirm = $('#confirm')
const history = $('#history')
const noticeEl = $('#notice')
const clockEl = $('#clock')
const clockMin = $('#clock span:first-child')
const clockSec = $('#clock span:last-child')
const marksEl = $('#marks')
const roundEl = $('#round')
const toggleBtn = $('#toggle')
const toggleUse = $('#toggle use')
const toggleLabel = $('#toggle span')
const volumeBtn = $('#volume')
const volumeUse = $('#volume use')
const todayBtn = $('#today')
const todayMinutes = $('#today b')
const statsMinutes = $('#minutes')
const statsCount = $('#count')
const weekEl = $('#week')
const promptEl = $('#prompt')
const acceptEl = $('#accept')
const settingsNote = $('#settings-note')
const languageSelect = $('#language')
const stillInput = $('#still')
const pinInput = $('#pin')
const awakeInput = $('#awake')
const lengthsEl = $('#lengths')
const buddyImg = $('#buddy-img')
const modeButtons = [...document.querySelectorAll('nav button')]
const storageKey = 'pomori.v1'
const desktop = window.mygo
const mobile = desktop?.platform === 'ios' || desktop?.platform === 'android'
const canPin = Boolean(desktop && !mobile)
const canKeepAwake = Boolean(mobile || (!desktop && globalThis.navigator?.wakeLock))
const alarm = createAlarm(desktop)
let noticeTimeout, tickTimeout, midnightTimeout
let noticeKey = '', saveWarningKey = ''
let activeConfirm = null
let lastMM = '', lastSS = '', lastTitle = '', lastCycleKey = ''
let lastTodayMin, lastWeekKey = ''
const markNodes = Array.from({ length: 4 }, () => $('.brand svg').cloneNode(true))
marksEl.replaceChildren(...markNodes)

const systemOption = document.createElement('option')
systemOption.value = ''
languageSelect.replaceChildren(systemOption, ...supportedLocales.map(({ code, label }) => {
  const option = document.createElement('option')
  option.value = code
  option.textContent = label
  return option
}))

const lengthLabels = new Map()
for (const name of modeKeys) {
  const label = document.createElement('label')
  const title = document.createElement('span')
  const input = document.createElement('input')
  Object.assign(input, { type: 'number', name, min: 1, max: 90, required: true, inputMode: 'numeric' })
  label.append(title, input)
  lengthsEl.append(label)
  lengthLabels.set(name, title)
}

const i18n = createLocaleController({
  desktop,
  onLocaleChange() {
    lastMM = lastSS = lastTitle = lastCycleKey = lastWeekKey = ''
    lastTodayMin = undefined
    applyStaticLocale()
    if (settings.open) updateSettingsNote()
    if (confirm.open) renderConfirm()
    if ((noticeKey || saveWarningKey) && noticeEl.classList.contains('visible')) renderNotice()
    render()
  },
  onError: key => notify(key),
})
const t = (key, params) => i18n.t(key, params)

function renderNotice() {
  const message = noticeKey ? t(noticeKey) : ''
  const warning = saveWarningKey ? t(saveWarningKey) : ''
  noticeEl.textContent = [message, warning].filter(Boolean).join('\n')
  if (!noticeEl.textContent) noticeEl.classList.remove('visible')
}

function notify(key = '') {
  noticeKey = key
  const host = $('dialog[open]') ?? body
  if (noticeEl.parentNode !== host) host.append(noticeEl)
  renderNotice()
  if (!noticeEl.textContent) return
  noticeEl.classList.add('visible')
  clearTimeout(noticeTimeout)
  noticeTimeout = setTimeout(() => {
    noticeKey = ''
    noticeEl.classList.remove('visible')
  }, 3200)
}

function clearSaveWarning() {
  if (!saveWarningKey) return
  saveWarningKey = ''
  renderNotice()
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey))
    if (saved) {
      if (saved.mode === 'focus') saved.completed %= 4
      if (saved.keepAwake === undefined) saved.keepAwake = true
      return saved
    }
    return createTimer()
  } catch (error) {
    console.error('Cannot read local timer', error)
    notify('errReadStorage')
    return createTimer()
  }
}

const timer = restore()
let savedHistory = JSON.stringify(timer.history)
const clock = sessionClock(timer, wall => {
  persist()
  refreshDay()
  alarm.sync(timer, wall)
})
let asleep = false
let wasHidden = Boolean(document.hidden)

function nowMs() {
  const mayHaveSlept = asleep || ((mobile || !desktop) && (document.hidden || wasHidden))
  return clock(Date.now(), performance.now(), mayHaveSlept)
}

function persist(wasIdle = !timer.session) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey))
    if (saved && JSON.stringify(saved.history) !== savedHistory) {
      // Totals cannot tell us whether two pages credited the same focus.
      // Only an idle page without local credits can adopt a new baseline.
      if (!wasIdle || JSON.stringify(timer.history) !== savedHistory) {
        saveWarningKey = 'warnStaleSave'
        notify()
        return
      }
      timer.history = saved.history
      timer.completed = timer.mode === 'focus' ? saved.completed % 4 : saved.completed
      savedHistory = JSON.stringify(timer.history)
    }
    localStorage.setItem(storageKey, JSON.stringify(timer))
    savedHistory = JSON.stringify(timer.history)
    clearSaveWarning()
  } catch (error) {
    console.error('Cannot save timer', error)
    saveWarningKey = 'warnSaveFailed'
    notify()
  }
}

function ring(mode, restored, token) {
  const focus = mode === 'focus'
  notify(focus ? 'toastFocusDone' : 'toastBreakDone')
  if (restored) return
  greet()
  if (desktop) {
    desktop.call('Bell.Finished', token, focus, timer.sound).catch(error => {
      console.error('Desktop notification failed', error)
      notify('errNotify')
    })
  }
}

function renderTime(now) {
  const ms = remaining(timer, now)
  const seconds = Math.ceil(ms / 1000)
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
  const ss = String(seconds % 60).padStart(2, '0')
  if (mm !== lastMM || ss !== lastSS) {
    if (mm !== lastMM) {
      clockMin.textContent = mm
      lastMM = mm
    }
    if (ss !== lastSS) {
      clockSec.textContent = ss
      lastSS = ss
    }
    clockEl.setAttribute('aria-label', t('clockAria', { minutes: Number(mm), seconds: Number(ss) }))
  }
  const title = t('windowTitle', { time: `${mm}:${ss}`, mode: modeLabel(i18n.locale, timer.mode) })
  if (title !== lastTitle) {
    document.title = title
    lastTitle = title
  }
  clearTimeout(tickTimeout)
  if (timer.session?.deadline) tickTimeout = setTimeout(tick, Math.min(1000, (ms % 1000 || 1000) + 5))
}

function renderCycle() {
  const focus = timer.mode === 'focus'
  const completed = timer.completed
  const key = `${i18n.locale}:${focus}:${completed}`
  if (key === lastCycleKey) return
  lastCycleKey = key
  const current = Math.max(1, completed + Number(focus))
  for (let i = 0; i < 4; i++) {
    const step = i + 1
    markNodes[i].setAttribute('class', step <= completed ? 'done' : step === current && focus ? 'current' : 'empty')
  }
  roundEl.textContent = focus ? t('roundCurrent', { current }) : t('roundDone', { completed })
}

function render(now = nowMs()) {
  const { mode, session, sound } = timer
  const running = Boolean(session?.deadline)
  body.dataset.mode = mode
  body.classList.toggle('running', running)
  body.classList.toggle('eyes-shut', running || mode !== 'focus')
  for (const button of modeButtons) button.setAttribute('aria-pressed', button.dataset.kind === mode)
  toggleUse.setAttribute('href', running ? '#pause' : '#play')
  toggleLabel.textContent = t(toggleLabelKey(mode, session))
  volumeBtn.setAttribute('aria-pressed', String(sound))
  volumeBtn.title = t(sound ? 'muteSound' : 'unmuteSound')
  volumeUse.setAttribute('href', sound ? '#sound' : '#mute')
  renderCycle()
  refreshDay()
  renderTime(now)
  alarm.sync(timer, now)
}

function settle(now, restored = false) {
  const finished = finishDue(timer, now)
  if (!finished) return false
  const finishedToken = alarm.claimFinished()
  if (confirm.open) {
    activeConfirm = null
    confirm.close('cancel')
  }
  persist(false)
  render(now)
  ring(finished, restored, finishedToken)
  return true
}

function tick() {
  const now = nowMs()
  if (!settle(now)) renderTime(now)
}

function change(action) {
  const now = nowMs()
  if (settle(now)) return
  const wasIdle = !timer.session
  action(now)
  persist(wasIdle)
  render(now)
  return true
}

function renderConfirm() {
  if (!activeConfirm) return
  const { titleKey, mode, actionKey } = activeConfirm
  promptEl.textContent = t(titleKey, mode ? { mode: modeLabel(i18n.locale, mode) } : undefined)
  acceptEl.textContent = t(actionKey)
}

function discard(spec, action) {
  if (!timer.session) return change(action)
  if (settle(nowMs())) return
  const { mode, session } = timer
  activeConfirm = spec
  renderConfirm()
  confirm.returnValue = 'cancel'
  confirm.onclose = () => {
    activeConfirm = null
    if (confirm.returnValue === 'ok' && timer.mode === mode && timer.session === session) change(action)
  }
  confirm.showModal()
}

function startPause() {
  change(now => toggleTimer(timer, now))
}

toggleBtn.onclick = startPause
$('#resetTimer').onclick = () => discard({ titleKey: 'confirmResetTitle', actionKey: 'confirmResetAction' }, () => {
  selectMode(timer, timer.mode)
  greet()
})
$('#skip').onclick = () => discard({
  titleKey: 'confirmSkipTitle',
  mode: skipTarget(timer.mode),
  actionKey: 'confirmSkipAction',
}, () => skip(timer))
for (const button of modeButtons) {
  const mode = button.dataset.kind
  button.onclick = () => {
    if (timer.mode !== mode) {
      discard({ titleKey: 'confirmSwitchTitle', mode, actionKey: 'confirmSwitchAction' }, () => selectMode(timer, mode))
    }
  }
}
volumeBtn.onclick = () => {
  if (change(() => { timer.sound = !timer.sound })) {
    notify(timer.sound ? 'toastSoundOn' : 'toastSoundOff')
  }
}
// Tab users keep native Space activation. A mouse click shouldn't steal the shortcut.
let tabbing = false
window.addEventListener('pointerdown', () => { tabbing = false })
window.addEventListener('keydown', event => {
  if (event.key === 'Tab') tabbing = true
  if (event.code !== 'Space' || event.altKey || event.metaKey || event.ctrlKey || $('dialog[open]')) return
  if (tabbing && event.target.matches('button') && event.target !== toggleBtn) return
  event.preventDefault()
  if (!event.repeat) startPause()
})

function renderStats() {
  const now = new Date()
  const todayKey = dayKey(now)
  const today = timer.history[todayKey]
  const todayMin = today?.minutes ?? 0
  if (todayMin !== lastTodayMin) {
    todayMinutes.textContent = todayMin
    lastTodayMin = todayMin
  }
  if (!history.open) return
  const days = lastWeek(now)
  const totals = days.map(date => timer.history[dayKey(date)]?.minutes ?? 0)
  const todayCount = today?.count ?? 0
  const weekKey = `${i18n.locale}:${todayKey}:${todayCount}:${totals.join(',')}`
  if (weekKey === lastWeekKey) return
  lastWeekKey = weekKey
  statsMinutes.textContent = todayMin
  statsCount.textContent = todayCount
  const max = Math.max(1, ...totals)
  weekEl.replaceChildren(...days.map((date, i) => {
    const column = document.createElement('div')
    const bar = document.createElement('i')
    const label = document.createElement('span')
    bar.style.height = `${totals[i] * 96 / max + 4}px`
    label.textContent = i === 6 ? t('todayShort') : weekdayLabel(i18n.locale, date.getDay())
    column.append(totals[i], bar, label)
    return column
  }))
}

function refreshDay() {
  renderStats()
  const midnight = new Date()
  midnight.setHours(24, 0, 0, 0)
  clearTimeout(midnightTimeout)
  // Clock edits don't reschedule timeouts, and a paused timer has no ticks.
  const untilMidnight = midnight.getTime() - Date.now() + 50
  midnightTimeout = setTimeout(refreshDay, Math.min(60_000, untilMidnight))
}

todayBtn.onclick = $('#stats').onclick = () => {
  history.showModal()
  refreshDay()
}

for (const dialog of [history, settings]) {
  dialog.onclose = () => {
    if (dialog.contains(noticeEl)) body.append(noticeEl)
  }
  dialog.querySelector('.close').onclick = () => dialog.close()
  dialog.onclick = event => {
    if (event.target !== dialog) return
    const box = dialog.getBoundingClientRect()
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close()
  }
}

function updateSettingsNote() {
  settingsNote.textContent = t(timer.session ? 'settingsNoteActive' : 'settingsNoteIdle')
}

function applyStaticLocale() {
  applyDocumentLocale({ $, doc: document, locale: i18n.locale, modeButtons, lengthLabels, systemOption, buddyImg, mobile })
}

function pinWindow(pinned) {
  desktop.window.setAlwaysOnTop(pinned).catch(error => {
    console.error('Could not set window level', error)
    timer.pinned = !pinned
    persist()
    notify('errPin')
  })
}

volumeBtn.hidden = !desktop
$('#pinRow').hidden = !canPin
$('#awakeRow').hidden = !canKeepAwake
$('#settings').onclick = () => {
  for (const input of document.querySelectorAll('#lengths input')) input.value = timer.minutes[input.name]
  stillInput.checked = timer.still
  pinInput.checked = timer.pinned
  awakeInput.checked = timer.keepAwake !== false
  updateSettingsNote()
  settings.showModal()
  i18n.syncSelect(languageSelect)
}
$('#options').onsubmit = event => {
  event.preventDefault()
  const now = nowMs()
  settle(now)
  for (const input of document.querySelectorAll('#lengths input')) timer.minutes[input.name] = input.valueAsNumber
  timer.still = stillInput.checked
  if (canKeepAwake) timer.keepAwake = awakeInput.checked
  if (canPin && timer.pinned !== pinInput.checked) {
    timer.pinned = pinInput.checked
    pinWindow(timer.pinned)
  }
  setMotion(timer.still)
  settings.close()
  persist()
  i18n.choose(languageSelect.value)
  render(now)
}

function showPendingWarning() {
  if (saveWarningKey) notify()
}

// A covered desktop window can lose focus without becoming hidden.
window.addEventListener('focus', () => {
  showPendingWarning()
  refreshDay()
  if (timer.session?.deadline) tick()
})
window.addEventListener('pagehide', alarm.cancel)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    wasHidden = true
    if (!desktop) alarm.cancel()
    return
  }
  // Browsers have no native wake event, and mobile WebViews can resume before
  // async bridge power events arrive while performance.now() paused in background.
  if (mobile || !desktop) clock(Date.now(), performance.now(), true)
  wasHidden = false
  showPendingWarning()
  refreshDay()
  tick()
  alarm.sync(timer, nowMs())
})
desktop?.on('sleeping', sleeping => {
  asleep = sleeping
  clock(Date.now(), performance.now(), true)
  if (!sleeping) {
    wasHidden = false
    refreshDay()
    tick()
  }
})
applyStaticLocale()
setMotion(timer.still)
if (canPin && timer.pinned) pinWindow(true)
const initialNow = nowMs()
if (!settle(initialNow, true)) render(initialNow)
