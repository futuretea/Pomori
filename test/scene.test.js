import test from 'node:test'
import assert from 'node:assert/strict'

let loadId = 0

function setupScene(t, { decode } = {}) {
  const nodes = new Map()
  const bodyClasses = new Set()
  const images = []
  let rafId = 0
  let now = 1000
  const rafQueue = new Map()

  function element(initialClasses = []) {
    const ownClasses = new Set(initialClasses)
    const el = {
      children: [],
      parent: null,
      set className(value) {
        ownClasses.clear()
        for (const name of String(value).split(/\s+/).filter(Boolean)) ownClasses.add(name)
      },
      get className() { return [...ownClasses].join(' ') },
      style: {
        setProperty() { throw new Error('unexpected CSS variable write') },
      },
      classList: {
        add(name) { ownClasses.add(name) },
        remove(name) { ownClasses.delete(name) },
        toggle(name, force) {
          const on = force === undefined ? !ownClasses.has(name) : Boolean(force)
          if (on) ownClasses.add(name)
          else ownClasses.delete(name)
        },
        contains(name) { return ownClasses.has(name) },
      },
      querySelector: $,
      append(...children) {
        for (const child of children) {
          if (child && typeof child === 'object') child.parent = el
          el.children.push(child)
        }
      },
      prepend(...children) {
        for (const child of children) {
          if (child && typeof child === 'object') child.parent = el
        }
        el.children.unshift(...children)
      },
      replaceChildren(...children) {
        for (const child of children) {
          if (child && typeof child === 'object') child.parent = el
        }
        el.children = children
      },
      remove() {
        if (!el.parent) return
        const idx = el.parent.children.indexOf(el)
        if (idx >= 0) el.parent.children.splice(idx, 1)
        el.parent = null
      },
      animate() { return { cancel() {} } },
    }
    return el
  }
  function $(selector) {
    if (!nodes.has(selector)) nodes.set(selector, element())
    return nodes.get(selector)
  }

  const body = element()
  body.classList = {
    add(name) { bodyClasses.add(name) },
    remove(name) { bodyClasses.delete(name) },
    toggle(name, force) {
      const on = force === undefined ? !bodyClasses.has(name) : Boolean(force)
      if (on) bodyClasses.add(name)
      else bodyClasses.delete(name)
    },
    contains(name) { return bodyClasses.has(name) },
  }

  const drift = $('.drift')
  const basePose = element(['pose', 'active'])
  const open0 = { src: '/art/open.webp' }
  const closed0 = { src: '/art/closed.webp' }
  basePose.append(open0, closed0)
  drift.append(basePose)

  const doc = new EventTarget()
  Object.assign(doc, {
    body,
    hidden: false,
    createElement: () => element(),
    querySelector: $,
  })

  class FakeImage {
    constructor() {
      this.src = ''
      images.push(this)
    }
    decode() { return decode ? decode(this) : Promise.resolve() }
  }

  const globals = {
    window: new EventTarget(),
    document: doc,
    innerWidth: 800,
    innerHeight: 800,
    Image: FakeImage,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame(cb) {
      const id = ++rafId
      rafQueue.set(id, cb)
      return id
    },
    cancelAnimationFrame(id) { rafQueue.delete(id) },
  }
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key])
  }
  t.mock.timers.enable({ apis: ['setTimeout'] })

  return {
    $, body, doc, drift, images, classes: bodyClasses, rafQueue,
    load: () => import(`../src/scene.js?load=${++loadId}`),
    flushFrame(stepMs = 16.67) {
      now += stepMs
      const entries = [...rafQueue.entries()]
      rafQueue.clear()
      for (const [, cb] of entries) cb(now)
    },
    tickTimers(ms) { t.mock.timers.tick(ms) },
  }
}

async function flushMicrotasks() {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

test('scene defers turn-frame decoding, mounts persistent pose layers, and avoids DOM churn on angle swaps', async t => {
  const { $, doc, drift, images, classes, load, flushFrame, tickTimers } = setupScene(t)
  const { setMotion } = await load()
  setMotion(false)
  assert.equal(images.length, 0)
  assert.equal(drift.children.length, 1)

  // Touch input should not trigger desktop turn-frame decoding.
  const touch = new Event('pointermove')
  touch.pointerType = 'touch'
  touch.clientX = 700
  touch.clientY = 200
  window.dispatchEvent(touch)
  assert.equal(images.length, 0)

  // Mouse pointer movement decodes visible face in phase 1, opposite face in phase 2,
  // and keeps all 7 pose layers mounted inside .drift.
  const mouse = new Event('pointermove')
  mouse.pointerType = 'mouse'
  mouse.clientX = 760
  mouse.clientY = 200
  window.dispatchEvent(mouse)
  await flushMicrotasks()
  assert.equal(images.length, 12)
  assert.equal(drift.children.length, 7)

  // Angle transitions toggle active classes without calling replaceChildren.
  let replacements = 0
  const origReplace = drift.replaceChildren.bind(drift)
  drift.replaceChildren = (...args) => { replacements++; return origReplace(...args) }

  for (let i = 0; i < 10; i++) flushFrame()
  assert.equal(replacements, 0)
  assert.match($('.clouds').style.transform, /^translate3d\(/)
  assert.match($('.trinkets').style.transform, /^translate3d\(/)
  assert.match($('#buddy').style.transform, /^translate3d\(.*rotateY\(/)

  // After crossfade cleanup, only the active pose stays visible.
  tickTimers(100)
  const activeCount = drift.children.filter(el => el.classList.contains('active')).length
  assert.equal(activeCount, 1)

  // Blurring resets pose without pausing background CSS animations or releasing frames.
  window.dispatchEvent(new Event('blur'))
  assert.equal(classes.has('paused'), false)
  assert.equal($('.clouds').style.transform, '')
  assert.ok(images.every(img => img.src !== ''))
  assert.equal(drift.children.length, 7)

  // Pointer leave settles back to origin and clears inline transforms.
  window.dispatchEvent(mouse)
  flushFrame()
  doc.dispatchEvent(new Event('pointerleave'))
  for (let i = 0; i < 60; i++) flushFrame()
  assert.equal($('.clouds').style.transform, '')
  assert.equal($('.trinkets').style.transform, '')
  assert.equal($('#buddy').style.transform, '')

  // Hiding the document pauses background motion and releases offscreen turn frames.
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(classes.has('paused'), true)
  assert.ok(images.every(img => img.src === ''))
  assert.equal(drift.children.length, 1)

  // Returning without moving the pointer stays unpaused and keeps offscreen frames unloaded.
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(classes.has('paused'), false)
  assert.equal(images.length, 12)

  // Moving the mouse again re-decodes on demand; setMotion(true) releases frames while visible.
  window.dispatchEvent(mouse)
  await flushMicrotasks()
  assert.equal(images.length, 24)
  assert.equal(drift.children.length, 7)
  setMotion(true)
  assert.equal(classes.has('still'), true)
  assert.ok(images.every(img => img.src === ''))
  assert.equal(drift.children.length, 1)
})

test('scene releases in-flight decodes when hidden mid-phase', async t => {
  const resolvers = []
  const { doc, drift, images, load } = setupScene(t, {
    decode: () => new Promise(resolve => resolvers.push(resolve)),
  })
  const { setMotion } = await load()
  setMotion(false)

  const mouse = new Event('pointermove')
  mouse.pointerType = 'mouse'
  mouse.clientX = 760
  mouse.clientY = 200
  window.dispatchEvent(mouse)
  assert.equal(images.length, 6)

  // Hide while phase 1 is still decoding, then resolve those promises.
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  while (resolvers.length) resolvers.shift()()
  await flushMicrotasks()
  assert.ok(images.every(img => img.src === ''))
  assert.equal(images.length, 6)
  assert.equal(drift.children.length, 1)
})

test('scene backs off when all turn-frame decodes fail', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const { images, load } = setupScene(t, { decode: () => Promise.reject(new Error('offline')) })
  const { setMotion } = await load()
  setMotion(false)

  const mouse = new Event('pointermove')
  mouse.pointerType = 'mouse'
  mouse.clientX = 760
  mouse.clientY = 200
  window.dispatchEvent(mouse)
  await flushMicrotasks()
  assert.equal(images.length, 6)
  assert.equal(warn.mock.callCount(), 6)

  window.dispatchEvent(mouse)
  await flushMicrotasks()
  assert.equal(images.length, 6)
})
