const body = document.body
const buddy = document.querySelector('#buddy')
const drift = buddy.querySelector('.drift')
const clouds = document.querySelector('.clouds')
const trinkets = document.querySelector('.trinkets')
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
const sky = document.querySelector('.sky')

// Positions follow the open spaces between the clouds, not a random star field.
const glints = [
  [9, 14, 12], [27, 24, 19], [19, 41, 10], [33, 50, 14], [8, 57, 19],
  [84, 28, 18], [69, 46, 11], [78, 53, 20], [94, 19, 10], [90, 62, 12],
  [5, 38, 6], [22, 19, 4], [24, 49, 6], [13, 65, 5], [71, 23, 5],
  [82, 43, 5], [92, 50, 7], [65, 10, 4], [16, 12, 4], [32, 33, 5],
]
sky.append(...glints.map(([gx, gy, size]) => {
  const sparkle = document.createElement('i')
  sparkle.className = size > 8 ? 'spark' : 'bead'
  sparkle.style.cssText = `left:${gx}%;top:${gy}%;width:${size}px;height:${size}px`
  return sparkle
}))

const turnAngles = [-1, 1, -2, 2, -3, 3]
const switchThreshold = 0.62
const fadeCleanupMs = 70

function initBasePose() {
  const existing = drift.children[0]
  if (existing?.classList?.contains('pose')) return existing
  const pose = document.createElement('span')
  pose.className = 'pose active'
  pose.append(...drift.children)
  drift.replaceChildren(pose)
  return pose
}

// Keep decoded angle poses mounted while active so angle changes only toggle GPU opacity,
// avoiding DOM churn and texture re-uploads; release extra layers while hidden or still.
const basePose = initBasePose()
basePose.style.zIndex = '1'
const poses = new Map([[0, { el: basePose, imgs: [...basePose.children] }]])
let x = 0, y = 0, targetX = 0, targetY = 0, frame = 0, current = 0
let lastTime = 0, zTop = 1, cleanupTimer
let viewWidth = globalThis.innerWidth || 1, viewHeight = globalThis.innerHeight || 1
let loadToken = 0, preloading = false, preloadFailed = false
let blink, bounce

function setPose(angle, instant = false) {
  if (!poses.has(angle) || (!instant && angle === current)) return
  clearTimeout(cleanupTimer)
  const next = poses.get(angle)
  current = angle
  if (instant) {
    zTop = 1
    for (const [k, entry] of poses) {
      const on = k === angle
      entry.el.classList.toggle('active', on)
      entry.el.style.zIndex = on ? '1' : '0'
    }
    return
  }
  // Keep outgoing layer(s) opaque underneath while the new angle fades in on top,
  // avoiding any semi-transparent alpha dip on the solid character body.
  next.el.style.zIndex = String(++zTop)
  next.el.classList.add('active')
  cleanupTimer = setTimeout(() => {
    for (const [k, entry] of poses) {
      if (k !== current) {
        entry.el.classList.remove('active')
        entry.el.style.zIndex = '0'
      }
    }
    if (zTop > 1000) {
      zTop = 1
      poses.get(current).el.style.zIndex = '1'
    }
  }, fadeCleanupMs)
}

function selectAngle(pos) {
  const clamped = Math.max(-3, Math.min(3, pos))
  if (Math.abs(clamped - current) < switchThreshold) return current
  return Math.round(clamped)
}

function releaseFrames() {
  loadToken++
  preloading = false
  preloadFailed = false
  clearTimeout(cleanupTimer)
  setPose(0, true)
  for (const [angle, entry] of poses) {
    if (angle === 0) continue
    for (const img of entry.imgs) img.src = ''
    entry.el.remove?.()
    poses.delete(angle)
  }
  if (drift.children.length > 1) drift.replaceChildren(basePose)
}

function loadImage(face, angle) {
  const img = new Image()
  img.alt = ''
  img.draggable = false
  img.src = `/art/${face}${angle}.webp`
  if (face === 'closed') img.className = 'sleep'
  return img
}

function isLoadStale(token) {
  return token !== loadToken || stationary()
}

async function decodeTurnImage(face, angle, token) {
  const img = loadImage(face, angle)
  try {
    await img.decode()
  } catch (error) {
    img.src = ''
    console.warn('Could not decode a turn frame', error)
    return null
  }
  if (isLoadStale(token)) {
    img.src = ''
    return null
  }
  return img
}

async function mountPrimaryAngle(angle, face, token) {
  const img = await decodeTurnImage(face, angle, token)
  if (!img) return
  const el = document.createElement('span')
  el.className = 'pose'
  el.style.zIndex = '0'
  el.append(img)
  drift.append(el)
  poses.set(angle, { el, imgs: [img] })
  if (selectAngle(x * 3) === angle) setPose(angle)
}

async function attachSecondaryAngle(angle, face, token) {
  if (!poses.has(angle)) return
  const img = await decodeTurnImage(face, angle, token)
  const entry = img ? poses.get(angle) : null
  if (!entry) {
    if (img) img.src = ''
    return
  }
  entry.el.append(img)
  entry.imgs.push(img)
}

async function preload() {
  if (preloading || preloadFailed || stationary() || poses.size > 1) return
  preloading = true
  const token = ++loadToken
  const eyesShut = body.classList.contains('eyes-shut')
  const primaryFace = eyesShut ? 'closed' : 'open'
  const secondaryFace = eyesShut ? 'open' : 'closed'
  try {
    // Phase 1: decode all 6 angles for the currently visible expression in parallel
    // so full turning works within ~1 frame of the first pointer movement.
    await Promise.all(turnAngles.map(angle => mountPrimaryAngle(angle, primaryFace, token)))
    if (isLoadStale(token)) return
    if (poses.size === 1) {
      preloadFailed = true
      return
    }
    // Phase 2: fill in the opposite expression (for blinks / focus-break switches).
    await Promise.all(turnAngles.map(angle => attachSecondaryAngle(angle, secondaryFace, token)))
  } finally {
    if (token === loadToken) preloading = false
  }
}

function applyPose() {
  if (x === 0 && y === 0) {
    clouds.style.transform = ''
    trinkets.style.transform = ''
    buddy.style.transform = ''
    return
  }
  const px = x * 10
  const py = y * 8
  clouds.style.transform = `translate3d(${(-px * .6).toFixed(2)}px,${(-py * .6).toFixed(2)}px,0)`
  trinkets.style.transform = `translate3d(${px.toFixed(2)}px,${py.toFixed(2)}px,16px)`
  buddy.style.transform = `translate3d(${(x * 6).toFixed(2)}px,${(y * 4).toFixed(2)}px,0) rotateY(${(x * 8).toFixed(2)}deg) rotateX(${(-y * 7).toFixed(2)}deg)`
}

function updateView(now = performance.now()) {
  const dt = lastTime ? Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000)) : 1 / 60
  lastTime = now
  const ease = 1 - Math.exp(-16 * dt)
  x += (targetX - x) * ease
  y += (targetY - y) * ease
  const settled = Math.abs(x - targetX) + Math.abs(y - targetY) <= .002
  if (settled) {
    x = targetX
    y = targetY
    frame = 0
    lastTime = 0
  } else {
    frame = requestAnimationFrame(updateView)
  }
  const angle = selectAngle(x * 3)
  if (angle !== current && poses.has(angle)) setPose(angle)
  applyPose()
}

function look(toX, toY) {
  targetX = toX
  targetY = toY
  if (!frame) {
    lastTime = 0
    frame = requestAnimationFrame(updateView)
  }
}

function stationary() {
  return body.classList.contains('still') || reduce.matches || Boolean(document.hidden)
}

function clearPose() {
  body.classList.toggle('paused', Boolean(document.hidden))
  cancelAnimationFrame(frame)
  frame = x = y = targetX = targetY = lastTime = 0
  clearTimeout(cleanupTimer)
  setPose(0, true)
  applyPose()
  bounce?.cancel()
  clearTimeout(blink)
  body.classList.remove('blinking')
  if (stationary()) {
    releaseFrames()
  } else {
    blink = setTimeout(wink, 5300)
  }
}

function wink() {
  if (stationary()) return
  body.classList.add('blinking')
  blink = setTimeout(() => {
    body.classList.remove('blinking')
    blink = setTimeout(wink, 4200 + Math.random() * 4100)
  }, 155)
}

export function greet() {
  if (stationary()) return
  bounce?.cancel()
  bounce = drift.animate([
    { transform: 'scale(1)' },
    { transform: 'translateY(4%) scale(1.06,.91)', offset: .2 },
    { transform: 'translateY(-10%) rotate(-5deg) scale(.96,1.05)', offset: .48 },
    { transform: 'translateY(1.5%) rotate(2deg) scale(1.03,.97)', offset: .8 },
    { transform: 'scale(1)' },
  ], { duration: 550, easing: 'ease-in-out' })
}

export function setMotion(still) {
  body.classList.toggle('still', still)
  clearPose()
}

buddy.onclick = () => {
  if (stationary()) {
    body.classList.toggle('eyes-shut')
  } else {
    greet()
    clearTimeout(blink)
    wink()
  }
}
window.addEventListener('resize', () => {
  viewWidth = globalThis.innerWidth || 1
  viewHeight = globalThis.innerHeight || 1
}, { passive: true })
window.addEventListener('pointermove', event => {
  if (stationary() || event.pointerType === 'touch') return
  if (poses.size === 1 && !preloading && !preloadFailed) preload()
  look(event.clientX / viewWidth * 2 - 1, event.clientY / viewHeight * 2 - 1)
}, { passive: true })
document.addEventListener('pointerleave', () => {
  if (stationary() || (!frame && x === 0 && y === 0)) return
  look(0, 0)
})
window.addEventListener('blur', clearPose)
document.addEventListener('visibilitychange', clearPose)
reduce.addEventListener('change', () => setMotion(body.classList.contains('still')))
