import en from '../locales/en.json' with { type: 'json' }
import zhHans from '../locales/zh-Hans.json' with { type: 'json' }
import zhHant from '../locales/zh-Hant.json' with { type: 'json' }
import ja from '../locales/ja.json' with { type: 'json' }
import ko from '../locales/ko.json' with { type: 'json' }
import fr from '../locales/fr.json' with { type: 'json' }
import de from '../locales/de.json' with { type: 'json' }

export const defaultLocale = 'en'
export const localeStorageKey = 'pomori.locale'
export const supportedLocales = [
  { code: 'en', label: 'English' },
  { code: 'zh-Hans', label: '简体中文' },
  { code: 'zh-Hant', label: '繁體中文' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
]

const catalogs = { en, 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, fr, de }
const directLocales = new Set(['en', 'ja', 'ko', 'fr', 'de'])
const modeMessageKeys = { focus: 'modeFocus', short: 'modeShort', long: 'modeLong' }
const traditionalRegions = new Set(['tw', 'hk', 'mo'])

export function normalizeLocale(tag) {
  if (typeof tag !== 'string') return ''
  const parts = tag.trim().toLowerCase().replaceAll('_', '-').split('-').filter(Boolean)
  if (!parts.length) return ''
  const [lang, ...rest] = parts
  if (directLocales.has(lang)) return lang
  if (lang === 'zh') {
    if (rest.includes('hans')) return 'zh-Hans'
    if (rest.includes('hant') || rest.some(part => traditionalRegions.has(part))) return 'zh-Hant'
    return 'zh-Hans'
  }
  return ''
}

export function resolveLocale(preferred) {
  const list = Array.isArray(preferred) ? preferred : [preferred]
  for (const tag of list) {
    const matched = normalizeLocale(tag)
    if (matched) return matched
  }
  return defaultLocale
}

export function formatMessage(locale, key, params) {
  const table = catalogs[locale] ?? catalogs[defaultLocale]
  const template = table[key] ?? catalogs[defaultLocale][key] ?? key
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
}

export function splitMessage(locale, key, placeholder) {
  const template = formatMessage(locale, key)
  const token = `{${placeholder}}`
  const index = template.indexOf(token)
  if (index === -1) return [template, '']
  return [template.slice(0, index), template.slice(index + token.length)]
}

export function modeLabel(locale, mode) {
  return formatMessage(locale, modeMessageKeys[mode] ?? 'modeFocus')
}

export function weekdayLabel(locale, dayIndex) {
  return formatMessage(locale, `weekday${dayIndex}`)
}

export function toggleLabelKey(mode, session) {
  const isFocus = mode === 'focus'
  if (session?.deadline) return isFocus ? 'pauseFocus' : 'pauseBreak'
  if (session) return isFocus ? 'resumeFocus' : 'resumeBreak'
  return isFocus ? 'startFocus' : 'startBreak'
}

export function browserLanguages() {
  const nav = globalThis.navigator
  if (!nav) return []
  if (Array.isArray(nav.languages) && nav.languages.length) return nav.languages
  return nav.language ? [nav.language] : []
}

export function readStoredLocale(storage = globalThis.localStorage) {
  try {
    return normalizeLocale(storage?.getItem(localeStorageKey))
  } catch {
    return ''
  }
}

export function writeStoredLocale(choice, storage = globalThis.localStorage) {
  try {
    if (choice) storage?.setItem(localeStorageKey, choice)
    else if (typeof storage?.removeItem === 'function') storage.removeItem(localeStorageKey)
    else storage?.setItem(localeStorageKey, '')
    return true
  } catch (error) {
    console.error('Cannot save language preference', error)
    return false
  }
}

function createSerialQueue() {
  let queue = Promise.resolve()
  return task => {
    const run = queue.then(task, task)
    queue = run.catch(() => {})
    return run
  }
}

function resolveInitialLocale(desktop, chosen) {
  if (desktop) return resolveLocale(desktop.locale || browserLanguages())
  return resolveLocale(chosen || browserLanguages())
}

function syncDesktopSelect(ctx, select) {
  const seqAtStart = ctx.setSeq
  ctx.enqueue(async () => {
    if (seqAtStart !== ctx.setSeq) return
    const state = await ctx.desktop.call('Locale.Get')
    if (seqAtStart !== ctx.setSeq || !state) return
    ctx.chosen = normalizeLocale(state.chosen)
    ctx.loaded = true
    if (!ctx.selectDirty) select.value = ctx.chosen
    if (state.locale) ctx.update(resolveLocale(state.locale))
  }).catch(error => console.error('Could not read language setting', error))
}

function applyDesktopChoice(ctx, nextChoice, prevChoice, prevLoaded, seq) {
  ctx.enqueue(async () => {
    const state = await ctx.desktop.call('Locale.Set', nextChoice)
    if (seq !== ctx.setSeq || !state) return
    ctx.chosen = normalizeLocale(state.chosen)
    ctx.loaded = true
    if (state.locale) ctx.update(resolveLocale(state.locale))
  }).catch(error => {
    console.error('Could not set language', error)
    if (seq === ctx.setSeq) {
      ctx.chosen = prevChoice
      ctx.loaded = prevLoaded
    }
    ctx.onError('errLocale')
  })
}

function applyWebChoice(ctx, nextChoice, prevChoice) {
  if (!writeStoredLocale(nextChoice)) {
    ctx.chosen = prevChoice
    ctx.onError('errLocale')
    return
  }
  ctx.update(resolveLocale(nextChoice || browserLanguages()))
}

export function createLocaleController({ desktop, onLocaleChange, onError }) {
  const initialChosen = desktop ? '' : readStoredLocale()
  const ctx = {
    desktop,
    onError,
    chosen: initialChosen,
    loaded: !desktop,
    current: resolveInitialLocale(desktop, initialChosen),
    setSeq: 0,
    selectDirty: false,
    enqueue: createSerialQueue(),
    update(next) {
      if (!next || next === ctx.current) return
      ctx.current = next
      onLocaleChange(ctx.current)
    },
  }

  function syncSelect(select) {
    ctx.selectDirty = false
    select.value = ctx.chosen
    select.onchange = () => { ctx.selectDirty = true }
    if (desktop) syncDesktopSelect(ctx, select)
  }

  function choose(rawChoice) {
    const nextChoice = normalizeLocale(rawChoice)
    const changed = nextChoice !== ctx.chosen || (desktop && !ctx.loaded && ctx.selectDirty)
    ctx.selectDirty = false
    if (!changed) return
    const prevChoice = ctx.chosen
    const prevLoaded = ctx.loaded
    ctx.chosen = nextChoice
    const seq = ++ctx.setSeq
    if (desktop) applyDesktopChoice(ctx, nextChoice, prevChoice, prevLoaded, seq)
    else applyWebChoice(ctx, nextChoice, prevChoice)
  }

  desktop?.on('mygo:locale', payload => {
    if (payload?.locale) ctx.update(resolveLocale(payload.locale))
  })
  if (!desktop) {
    window.addEventListener('languagechange', () => {
      if (!ctx.chosen) ctx.update(resolveLocale(browserLanguages()))
    })
  }

  return {
    get locale() { return ctx.current },
    get chosen() { return ctx.chosen },
    t: (key, params) => formatMessage(ctx.current, key, params),
    syncSelect,
    choose,
  }
}

function setText(el, text) {
  if (el) el.textContent = text
}

function setAttr(el, name, value) {
  if (el) el.setAttribute(name, value)
}

function setTitleAndAria(el, text) {
  if (!el) return
  el.title = text
  el.setAttribute('aria-label', text)
}

export function applyDocumentLocale({ $, doc, locale, modeButtons, lengthLabels, systemOption, buddyImg, mobile = false }) {
  const t = (key, params) => formatMessage(locale, key, params)
  if (doc?.documentElement) doc.documentElement.lang = locale

  setAttr($('#volume'), 'aria-label', t('soundLabel'))
  setTitleAndAria($('#stats'), t('statsTitle'))
  setTitleAndAria($('#settings'), t('settingsTitle'))
  setAttr($('nav'), 'aria-label', t('modesLabel'))
  for (const button of modeButtons) {
    setText(button.querySelector('span'), modeLabel(locale, button.dataset.kind))
  }
  setAttr($('#buddy'), 'aria-label', t('buddyLabel'))
  setAttr(buddyImg ?? $('#buddy-img'), 'alt', t('buddyAlt'))
  setTitleAndAria($('#resetTimer'), t('resetLabel'))
  setTitleAndAria($('#skip'), t('skipLabel'))
  const toggleBtn = $('#toggle')
  if (toggleBtn) toggleBtn.title = mobile ? '' : t('toggleShortcut')

  const todayBtn = $('#today')
  if (todayBtn) todayBtn.title = t('viewStats')
  const [todayBefore, todayAfter] = splitMessage(locale, 'todayFocus', 'minutes')
  setText($('#today-before'), todayBefore)
  setText($('#today-after'), todayAfter)

  setText($('#settings-title'), t('settingsTitle'))
  setAttr($('#preferences .close'), 'aria-label', t('closeSettings'))
  setText($('#durations-legend'), t('durationsLegend'))
  for (const [mode, label] of lengthLabels) setText(label, modeLabel(locale, mode))
  setText($('#language-label'), t('languageLabel'))
  setText(systemOption, t('languageSystem'))
  setText($('#pin-label'), t('pinWindow'))
  setText($('#awake-label'), t('keepAwake'))
  setText($('#still-label'), t('reduceMotion'))
  setText($('#save-settings'), t('saveSettings'))

  setText($('#stats-title'), t('statsTitle'))
  setAttr($('#history .close'), 'aria-label', t('closeStats'))
  setText($('#today-label'), t('todayLabel'))
  const [minBefore, minAfter] = splitMessage(locale, 'summaryMinutes', 'minutes')
  setText($('#minutes-before'), minBefore)
  setText($('#minutes-after'), minAfter)
  setText($('#completed-label'), t('completedLabel'))
  const [countBefore, countAfter] = splitMessage(locale, 'summaryCount', 'count')
  setText($('#count-before'), countBefore)
  setText($('#count-after'), countAfter)
  setText($('#week-title'), t('last7Days'))
  setText($('#stats-caption'), t('statsCaption'))

  setText($('#confirm-body'), t('confirmBody'))
  setText($('#cancel-confirm'), t('cancel'))
}
