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

export function createLocaleController({ desktop, onLocaleChange, onError }) {
  let chosen = desktop ? '' : readStoredLocale()
  let loaded = !desktop
  let current = desktop
    ? resolveLocale(desktop.locale || browserLanguages())
    : resolveLocale(chosen || browserLanguages())
  let setSeq = 0
  let selectDirty = false
  let queue = Promise.resolve()

  function update(next) {
    if (!next || next === current) return
    current = next
    onLocaleChange(current)
  }

  function enqueue(task) {
    const run = queue.then(task, task)
    queue = run.catch(() => {})
    return run
  }

  function syncSelect(select) {
    selectDirty = false
    select.value = chosen
    select.onchange = () => { selectDirty = true }
    if (!desktop) return
    const seqAtStart = setSeq
    enqueue(async () => {
      if (seqAtStart !== setSeq) return
      const state = await desktop.call('Locale.Get')
      if (seqAtStart !== setSeq || !state) return
      chosen = normalizeLocale(state.chosen)
      loaded = true
      if (!selectDirty) select.value = chosen
      if (state.locale) update(resolveLocale(state.locale))
    }).catch(error => console.error('Could not read language setting', error))
  }

  function choose(rawChoice) {
    const nextChoice = normalizeLocale(rawChoice)
    const changed = nextChoice !== chosen || (desktop && !loaded && selectDirty)
    selectDirty = false
    if (!changed) return
    const prevChoice = chosen
    const prevLoaded = loaded
    chosen = nextChoice
    const seq = ++setSeq
    if (desktop) {
      enqueue(async () => {
        const state = await desktop.call('Locale.Set', nextChoice)
        if (seq !== setSeq || !state) return
        chosen = normalizeLocale(state.chosen)
        loaded = true
        if (state.locale) update(resolveLocale(state.locale))
      }).catch(error => {
        console.error('Could not set language', error)
        if (seq === setSeq) {
          chosen = prevChoice
          loaded = prevLoaded
        }
        onError('errLocale')
      })
      return
    }
    if (!writeStoredLocale(nextChoice)) {
      chosen = prevChoice
      onError('errLocale')
      return
    }
    update(resolveLocale(nextChoice || browserLanguages()))
  }

  desktop?.on('mygo:locale', payload => {
    if (payload?.locale) update(resolveLocale(payload.locale))
  })
  if (!desktop) {
    window.addEventListener('languagechange', () => {
      if (!chosen) update(resolveLocale(browserLanguages()))
    })
  }

  return {
    get locale() { return current },
    get chosen() { return chosen },
    t: (key, params) => formatMessage(current, key, params),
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

export function applyDocumentLocale({ $, doc, locale, modeButtons, lengthLabels, systemOption, buddyImg }) {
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
  if (toggleBtn) toggleBtn.title = t('toggleShortcut')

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
