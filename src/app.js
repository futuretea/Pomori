import { createTimer, dayKey, finishDue, lastWeek, modes, remaining, selectMode, sessionClock, skip, toggleTimer } from './timer.js'
import { greet, setMotion } from './scene.js'

const $ = selector => document.querySelector(selector)
const body = document.body
const settings = $('#preferences')
const confirm = $('#confirm')
const history = $('#history')
const modeButtons = [...document.querySelectorAll('nav button')]
const storageKey = 'pomori.v1'
const desktop = window.mygo
let noticeTimeout, tickTimeout, midnightTimeout
let saveWarning = ''

function notify(message = '') {
  const host = $('dialog[open]') ?? body
  host.append($('#notice'))
  $('#notice').textContent = [message, saveWarning].filter(Boolean).join('\n')
  $('#notice').classList.add('visible')
  clearTimeout(noticeTimeout)
  noticeTimeout = setTimeout(() => $('#notice').classList.remove('visible'), 3200)
}

function clearSaveWarning() {
  if (!saveWarning) return
  const notice = $('#notice')
  notice.textContent = notice.textContent.replace(saveWarning, '').trimEnd()
  if (!notice.textContent) notice.classList.remove('visible')
  saveWarning = ''
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey))
    if (saved?.mode === 'focus') saved.completed %= 4
    return saved ?? createTimer()
  } catch (error) {
    console.error('Cannot read local timer', error)
    notify('无法读取本地记录，已使用默认设置')
    return createTimer()
  }
}
const timer = restore()
let savedHistory = JSON.stringify(timer.history)
const clock = sessionClock(timer, () => {
  persist()
  refreshDay()
})
let asleep = false

function nowMs() {
  return clock(Date.now(), performance.now(), desktop ? asleep : document.hidden)
}

function persist(wasIdle = !timer.session) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey))
    if (saved && JSON.stringify(saved.history) !== savedHistory) {
      // Totals cannot tell us whether two pages credited the same focus.
      // Only an idle page without local credits can adopt a new baseline.
      if (!wasIdle || JSON.stringify(timer.history) !== savedHistory) {
        saveWarning = '统计已更新，本页未保存。\n刷新将放弃本页进度。'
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
    saveWarning = '本地保存失败，退出后进度可能丢失'
    notify()
  }
}

function ring(mode, restored) {
  const focus = mode === 'focus'
  notify(focus ? '专注完成，休息一下吧' : '休息结束，准备好再开始吧')
  if (restored) return
  greet()
  if (desktop) {
    desktop.call('Bell.Finished', focus, timer.sound).catch(error => {
      console.error('Desktop notification failed', error)
      notify('无法显示通知，请检查系统通知权限')
    })
  }
}

function renderTime(now) {
  const ms = remaining(timer, now)
  const seconds = Math.ceil(ms / 1000)
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
  const ss = String(seconds % 60).padStart(2, '0')
  $('#clock span:first-child').textContent = mm
  $('#clock span:last-child').textContent = ss
  $('#clock').setAttribute('aria-label', `${Number(mm)} 分 ${Number(ss)} 秒`)
  document.title = `${mm}:${ss} · ${modes[timer.mode]} · Pomori`
  clearTimeout(tickTimeout)
  if (timer.session?.deadline) tickTimeout = setTimeout(tick, Math.min(1000, (ms % 1000 || 1000) + 5))
}

function renderCycle() {
  const focus = timer.mode === 'focus'
  const completed = timer.completed
  const current = Math.max(1, completed + Number(focus))
  const marks = $('#marks')
  marks.replaceChildren()
  for (let i = 1; i <= 4; i++) {
    const fruit = $('.brand svg').cloneNode(true)
    fruit.setAttribute('class', i <= completed ? 'done' : i === current && focus ? 'current' : 'empty')
    marks.append(fruit)
  }
  $('#round').textContent = focus ? `第 ${current} / 4 轮` : `已完成 ${completed} / 4`
}

function render() {
  const { mode, session, sound } = timer
  const running = Boolean(session?.deadline)
  body.dataset.mode = mode
  body.classList.toggle('running', running)
  body.classList.toggle('eyes-shut', running || mode !== 'focus')
  for (const button of modeButtons) button.setAttribute('aria-pressed', button.dataset.kind === mode)
  $('#toggle use').setAttribute('href', running ? '#pause' : '#play')
  const action = running ? '暂停' : session ? '继续' : '开始'
  $('#toggle span').textContent = action + (mode === 'focus' ? '专注' : '休息')
  $('#volume').setAttribute('aria-pressed', String(sound))
  $('#volume').title = sound ? '关闭到点提示音' : '开启到点提示音'
  $('#volume use').setAttribute('href', sound ? '#sound' : '#mute')
  renderCycle()
  refreshDay()
  renderTime(nowMs())
}

function settle(now, restored = false) {
  const finished = finishDue(timer, now)
  if (!finished) return false
  if (confirm.open) confirm.close('cancel')
  persist(false)
  render()
  ring(finished, restored)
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
  render()
  return true
}

function discard(label, action) {
  if (!timer.session) return change(action)
  if (settle(nowMs())) return
  $('#prompt').textContent = `确定${label}吗？`
  $('#accept').textContent = label
  confirm.returnValue = 'cancel'
  confirm.onclose = () => {
    if (confirm.returnValue === 'ok') change(action)
  }
  confirm.showModal()
}

function startPause() {
  change(now => toggleTimer(timer, now))
}

$('#toggle').onclick = startPause
$('#resetTimer').onclick = () => discard('重置计时', () => {
  selectMode(timer, timer.mode)
  greet()
})
$('#skip').onclick = () => discard('跳过本段', () => skip(timer))
for (const button of modeButtons) {
  const mode = button.dataset.kind
  button.onclick = () => {
    if (timer.mode !== mode) discard(`切换到${modes[mode]}`, () => selectMode(timer, mode))
  }
}
$('#volume').onclick = () => {
  if (change(() => { timer.sound = !timer.sound })) {
    notify(timer.sound ? '到点提示音已开启' : '到点提示音已关闭')
  }
}
// Tab users keep native Space activation. A mouse click shouldn't steal the shortcut.
let tabbing = false
window.addEventListener('pointerdown', () => { tabbing = false })
window.addEventListener('keydown', event => {
  if (event.key === 'Tab') tabbing = true
  if (event.code !== 'Space' || event.altKey || event.metaKey || event.ctrlKey || $('dialog[open]')) return
  if (tabbing && event.target.matches('button') && event.target !== $('#toggle')) return
  event.preventDefault()
  if (!event.repeat) startPause()
})

function renderStats() {
  const now = new Date()
  const today = timer.history[dayKey(now)]
  $('#today b').textContent = today?.minutes ?? 0
  if (!history.open) return
  $('#minutes').textContent = today?.minutes ?? 0
  $('#count').textContent = today?.count ?? 0
  const days = lastWeek(now)
  const totals = days.map(date => timer.history[dayKey(date)]?.minutes ?? 0)
  const max = Math.max(1, ...totals)
  $('#week').replaceChildren(...days.map((date, i) => {
    const column = document.createElement('div')
    const bar = document.createElement('i')
    const label = document.createElement('span')
    bar.style.height = `${totals[i] * 96 / max + 4}px`
    label.textContent = i === 6 ? '今天' : `周${'日一二三四五六'[date.getDay()]}`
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

$('#today').onclick = $('#stats').onclick = () => {
  history.showModal()
  refreshDay()
}

for (const dialog of [history, settings]) {
  dialog.onclose = () => {
    if (dialog.contains($('#notice'))) body.append($('#notice'))
  }
  dialog.querySelector('.close').onclick = () => dialog.close()
  dialog.onclick = event => {
    if (event.target !== dialog) return
    const box = dialog.getBoundingClientRect()
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close()
  }
}

for (const [name, title] of Object.entries(modes)) {
  const label = document.createElement('label')
  const input = document.createElement('input')
  Object.assign(input, { type: 'number', name, min: 1, max: 90, required: true, inputMode: 'numeric' })
  label.append(title, input)
  $('#lengths').append(label)
}

function pinWindow(pinned) {
  desktop.window.setAlwaysOnTop(pinned).catch(error => {
    console.error('Could not set window level', error)
    timer.pinned = !pinned
    persist()
    notify('未能更改窗口置顶状态')
  })
}

$('#volume').hidden = $('#pinRow').hidden = !desktop
$('#settings').onclick = () => {
  for (const input of document.querySelectorAll('#lengths input')) input.value = timer.minutes[input.name]
  $('#still').checked = timer.still
  $('#pin').checked = timer.pinned
  $('#settings-note').textContent = timer.session ? '时长可设为 1 到 90 分钟，本段计时不变。' : '时长可设为 1 到 90 分钟。'
  settings.showModal()
}
$('#options').onsubmit = event => {
  event.preventDefault()
  settle(nowMs())
  for (const input of document.querySelectorAll('#lengths input')) timer.minutes[input.name] = input.valueAsNumber
  timer.still = $('#still').checked
  if (desktop && timer.pinned !== $('#pin').checked) {
    timer.pinned = $('#pin').checked
    pinWindow(timer.pinned)
  }
  setMotion(timer.still)
  settings.close()
  persist()
  render()
}

function showPendingWarning() {
  if (saveWarning) notify()
}

// A covered desktop window can lose focus without becoming hidden.
window.addEventListener('focus', showPendingWarning)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    // Browsers have no native wake event and performance.now() can pause in sleep.
    if (!desktop) clock(Date.now(), performance.now(), true)
    showPendingWarning()
    refreshDay()
    tick()
  }
})
desktop?.on('sleeping', sleeping => {
  asleep = sleeping
  clock(Date.now(), performance.now(), true)
  if (!sleeping) {
    refreshDay()
    tick()
  }
})
setMotion(timer.still)
if (desktop && timer.pinned) pinWindow(true)
if (!settle(nowMs(), true)) render()
