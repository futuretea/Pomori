import { createTimer } from '../src/timer.js'

export const minute = 60_000
export const start = new Date(2026, 11, 26, 23, 10).getTime()
let loadId = 0

function createClassList(classes) {
  return {
    add: name => classes.add(name),
    remove: name => classes.delete(name),
    toggle(name, force) {
      const on = force === undefined ? !classes.has(name) : Boolean(force)
      if (on) classes.add(name)
      else classes.delete(name)
    },
    contains: name => classes.has(name),
  }
}

function createViewElement($) {
  const classes = new Set()
  const attrs = new Map()
  return {
    children: [],
    dataset: {},
    style: { setProperty() {} },
    classList: createClassList(classes),
    querySelector: $,
    cloneNode: () => createViewElement($),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    getAttribute: name => attrs.get(name) ?? null,
    contains: () => false,
    append(...children) { this.children.push(...children) },
    replaceChildren(...children) { this.children = children },
    showModal() { this.open = true },
    close() { this.open = false },
  }
}

// Only the view surfaces used by the timer, statistics and notices are observed here.
function installView() {
  const nodes = new Map()
  function $(selector) {
    if (selector === 'dialog[open]') return null
    if (!nodes.has(selector)) nodes.set(selector, createViewElement($))
    return nodes.get(selector)
  }
  Object.assign(document, {
    documentElement: { lang: '' },
    body: createViewElement($),
    createElement: () => createViewElement($),
    querySelector: $,
    querySelectorAll: () => [],
  })
  return $
}

// Exercise the application entry point with separate wall and elapsed clocks.
export function setup(t, { desktop = false, platform = 'darwin', initial = createTimer(), locale = 'zh-Hans', storedLocale = '', wakeLock } = {}) {
  let wall = start, elapsed = 0
  const store = new Map([['pomori.v1', JSON.stringify(initial)]])
  if (storedLocale) store.set('pomori.locale', storedLocale)
  class WallDate extends Date {
    constructor(...args) { super(...(args.length ? args : [wall])) }
    static now() { return wall }
  }
  const storage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => { store.set(key, String(value)) },
    removeItem: key => { store.delete(key) },
  }
  const bridge = {
    platform,
    locale,
    on: t.mock.fn(),
    call: t.mock.fn(async () => {}),
    window: { setAlwaysOnTop: t.mock.fn(async () => {}) },
  }
  const nav = { languages: [locale], language: locale }
  if (wakeLock) nav.wakeLock = wakeLock
  const globals = {
    Date: WallDate, localStorage: storage, navigator: nav,
    window: new EventTarget(), document: new EventTarget(),
    matchMedia: () => ({ matches: true, addEventListener() {} }), cancelAnimationFrame() {},
  }
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key])
  }
  if (desktop) window.mygo = bridge
  t.mock.method(performance, 'now', () => elapsed)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const $ = installView()
  return {
    $, storage, store, bridge, nav,
    load: () => import(`../src/app.js?load=${++loadId}`),
    saved: () => JSON.parse(store.get('pomori.v1')),
    advance(ms, adjustment = 0) {
      wall += ms + adjustment
      elapsed += ms
      t.mock.timers.tick(ms)
    },
  }
}

export function bellCalls(bridge, method) {
  return bridge.call.mock.calls.filter(call => call.arguments[0] === method)
}

export function failSave(storage) {
  storage.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError') }
}

export async function flush() {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}
