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

// Only decode turn frames on pointer interaction; release offscreen bitmaps while hidden or still.
const frames = new Map([[0, [...drift.children]]])
let x = 0, y = 0, targetX = 0, targetY = 0, frame = 0, current = 0
let viewWidth = globalThis.innerWidth || 1, viewHeight = globalThis.innerHeight || 1
let loadToken = 0, preloading = false, preloadFailed = false
let blink, bounce

function releaseFrames() {
  loadToken++
  preloading = false
  preloadFailed = false
  if (current !== 0) {
    drift.replaceChildren(...frames.get(0))
    current = 0
  }
  for (const [angle, pair] of frames) {
    if (angle === 0) continue
    for (const img of pair) img.src = ''
    frames.delete(angle)
  }
}

async function preload() {
  if (preloading || preloadFailed || stationary() || frames.size > 1) return
  preloading = true
  const token = ++loadToken
  try {
    for (const batch of [[-1, 1], [-2, 2], [-3, 3]]) {
      if (token !== loadToken || stationary()) return
      await Promise.all(batch.map(async angle => {
        const pair = ['open', 'closed'].map(face => {
          const img = new Image()
          img.alt = ''
          img.draggable = false
          img.src = `/art/${face}${angle}.webp`
          if (face === 'closed') img.className = 'sleep'
          return img
        })
        try {
          await Promise.all(pair.map(img => img.decode()))
          if (token !== loadToken || stationary()) {
            for (const img of pair) img.src = ''
            return
          }
          frames.set(angle, pair)
          if (Math.round(x * 3) === angle && current !== angle) {
            drift.replaceChildren(...pair)
            current = angle
          }
        } catch (error) {
          for (const img of pair) img.src = ''
          console.warn('Could not decode a turn frame', error)
        }
      }))
    }
    if (token === loadToken && frames.size === 1) preloadFailed = true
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
  buddy.style.transform = `rotateY(${(x * 5).toFixed(2)}deg) rotateX(${(-y * 6).toFixed(2)}deg)`
}

function updateView() {
  x += (targetX - x) * .15
  y += (targetY - y) * .15
  const settled = Math.abs(x - targetX) + Math.abs(y - targetY) <= .002
  if (settled) {
    x = targetX
    y = targetY
    frame = 0
  } else {
    frame = requestAnimationFrame(updateView)
  }
  const angle = Math.round(x * 3)
  if (angle !== current && frames.has(angle)) {
    drift.replaceChildren(...frames.get(angle))
    current = angle
  }
  applyPose()
}

function look(toX, toY) {
  targetX = toX
  targetY = toY
  if (!frame) frame = requestAnimationFrame(updateView)
}

function stationary() {
  return body.classList.contains('still') || reduce.matches || Boolean(document.hidden)
}

function clearPose() {
  body.classList.toggle('paused', Boolean(document.hidden))
  cancelAnimationFrame(frame)
  frame = x = y = targetX = targetY = 0
  if (current !== 0) {
    drift.replaceChildren(...frames.get(0))
    current = 0
  }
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
  if (frames.size === 1 && !preloading && !preloadFailed) preload()
  look(event.clientX / viewWidth * 2 - 1, event.clientY / viewHeight * 2 - 1)
}, { passive: true })
document.addEventListener('pointerleave', () => {
  if (stationary() || (!frame && x === 0 && y === 0)) return
  look(0, 0)
})
window.addEventListener('blur', clearPose)
document.addEventListener('visibilitychange', clearPose)
reduce.addEventListener('change', () => setMotion(body.classList.contains('still')))
