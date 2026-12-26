import test from 'node:test'
import assert from 'node:assert/strict'

let loadId = 0

function setupScene(t, { decode } = {}) {
  const nodes = new Map()
  const classes = new Set()
  const images = []
  let rafId = 0
  const rafQueue = new Map()

  function element() {
    return {
      children: [],
      style: {
        setProperty() { throw new Error('unexpected CSS variable write') },
      },
      classList: {
        add(name) { classes.add(name) },
        remove(name) { classes.delete(name) },
        toggle(name, force) {
          const on = force === undefined ? !classes.has(name) : Boolean(force)
          if (on) classes.add(name)
          else classes.delete(name)
        },
        contains(name) { return classes.has(name) },
      },
      querySelector: $,
      append(...children) { this.children.push(...children) },
      replaceChildren(...children) { this.children = children },
      animate() { return { cancel() {} } },
    }
  }
  function $(selector) {
    if (!nodes.has(selector)) nodes.set(selector, element())
    return nodes.get(selector)
  }

  const body = element()
  const drift = $('.drift')
  const open0 = { src: '/art/open.webp' }
  const closed0 = { src: '/art/closed.webp' }
  drift.children = [open0, closed0]

  const doc = new EventTarget()
  Object.assign(doc, {
    body,
    hidden: false,
    createElement: element,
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
    $, body, doc, images, classes, rafQueue,
    load: () => import(`../src/scene.js?load=${++loadId}`),
    flushFrame() {
      const entries = [...rafQueue.entries()]
      rafQueue.clear()
      for (const [, cb] of entries) cb()
    },
  }
}

async function flushMicrotasks() {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

test('scene defers turn-frame decoding until pointer movement and updates transforms directly', async t => {
  const { $, doc, images, classes, load, flushFrame } = setupScene(t)
  const { setMotion } = await load()
  setMotion(false)
  assert.equal(images.length, 0)

  // Touch input should not trigger desktop turn-frame decoding.
  const touch = new Event('pointermove')
  touch.pointerType = 'touch'
  touch.clientX = 700
  touch.clientY = 200
  window.dispatchEvent(touch)
  assert.equal(images.length, 0)

  // Mouse pointer movement triggers lazy decode and updates element transforms without body CSS vars.
  const mouse = new Event('pointermove')
  mouse.pointerType = 'mouse'
  mouse.clientX = 760
  mouse.clientY = 200
  window.dispatchEvent(mouse)
  await flushMicrotasks()
  assert.equal(images.length, 12)

  flushFrame()
  assert.match($('.clouds').style.transform, /^translate3d\(/)
  assert.match($('.trinkets').style.transform, /^translate3d\(/)
  assert.match($('#buddy').style.transform, /^rotateY\(/)

  // Blurring resets pose without pausing background CSS animations or releasing frames.
  window.dispatchEvent(new Event('blur'))
  assert.equal(classes.has('paused'), false)
  assert.equal($('.clouds').style.transform, '')
  assert.ok(images.every(img => img.src !== ''))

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

  // Returning without moving the pointer stays unpaused and keeps offscreen frames unloaded.
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(classes.has('paused'), false)
  assert.equal(images.length, 12)

  // Moving the mouse again re-decodes on demand; setMotion(true) releases frames while visible.
  window.dispatchEvent(mouse)
  await flushMicrotasks()
  assert.equal(images.length, 24)
  setMotion(true)
  assert.equal(classes.has('still'), true)
  assert.ok(images.every(img => img.src === ''))
})

test('scene releases in-flight decodes when hidden mid-batch', async t => {
  const resolvers = []
  const { doc, images, load } = setupScene(t, {
    decode: () => new Promise(resolve => resolvers.push(resolve)),
  })
  const { setMotion } = await load()
  setMotion(false)

  const mouse = new Event('pointermove')
  mouse.pointerType = 'mouse'
  mouse.clientX = 760
  mouse.clientY = 200
  window.dispatchEvent(mouse)
  assert.equal(images.length, 4)

  // Hide while batch 1 is still decoding, then resolve those promises.
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  while (resolvers.length) resolvers.shift()()
  await flushMicrotasks()
  assert.ok(images.every(img => img.src === ''))
  assert.equal(images.length, 4)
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
  assert.equal(images.length, 12)
  assert.equal(warn.mock.callCount(), 6)

  window.dispatchEvent(mouse)
  await flushMicrotasks()
  assert.equal(images.length, 12)
})
