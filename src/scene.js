const body = document.body
const buddy = document.querySelector('#buddy')
const drift = buddy.querySelector('.drift')
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
const sky = document.querySelector('.sky')

// Positions follow the open spaces between the clouds, not a random star field.
const glints = [
  [9, 14, 12], [27, 24, 19], [19, 41, 10], [33, 50, 14], [8, 57, 19],
  [84, 28, 18], [69, 46, 11], [78, 53, 20], [94, 19, 10], [90, 62, 12],
  [5, 38, 6], [22, 19, 4], [24, 49, 6], [13, 65, 5], [71, 23, 5],
  [82, 43, 5], [92, 50, 7], [65, 10, 4], [16, 12, 4], [32, 33, 5],
]
for (const [x, y, size] of glints) {
  const sparkle = document.createElement('i')
  sparkle.className = size > 8 ? 'spark' : 'bead'
  sparkle.style.cssText = `left:${x}%;top:${y}%;width:${size}px;height:${size}px`
  sky.append(sparkle)
}

// Only paint during input. Each stop is a new camera view, not a skewed flat sprite.
const frames = new Map([[0, [...drift.children]]])
let x = 0, y = 0, targetX = 0, targetY = 0, frame = 0, current = 0
let blink, bounce

function preload() {
  for (const angle of [-3, -2, -1, 1, 2, 3]) {
    const pair = ['open', 'closed'].map(face => {
      const img = new Image()
      img.alt = ''
      img.draggable = false
      img.src = `/art/${face}${angle}.webp`
      if (face === 'closed') img.className = 'sleep'
      return img
    })
    Promise.all(pair.map(img => img.decode())).then(() => frames.set(angle, pair))
      .catch(error => console.warn('Could not decode a turn frame', error))
  }
}

function updateView() {
  x += (targetX - x) * .15
  y += (targetY - y) * .15
  const angle = Math.round(x * 3)
  if (angle !== current && frames.has(angle)) {
    drift.replaceChildren(...frames.get(angle))
    current = angle
  }
  body.style.setProperty('--x', `${x * 10}px`)
  body.style.setProperty('--y', `${y * 8}px`)
  buddy.style.setProperty('--pitch', `${-y * 6}deg`)
  buddy.style.setProperty('--yaw', `${x * 5}deg`)
  frame = Math.abs(x - targetX) + Math.abs(y - targetY) > .002 ? requestAnimationFrame(updateView) : 0
}

function look(toX, toY) {
  targetX = toX
  targetY = toY
  if (!frame) frame = requestAnimationFrame(updateView)
}

function stationary() {
  return body.classList.contains('still') || reduce.matches || document.hidden
}

function clearPose() {
  cancelAnimationFrame(frame)
  frame = x = y = targetX = targetY = 0
  updateView()
  bounce?.cancel()
  clearTimeout(blink)
  body.classList.remove('blinking')
  if (!stationary()) blink = setTimeout(wink, 5300)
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
  if (!stationary() && frames.size === 1) preload()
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
window.addEventListener('pointermove', event => {
  if (stationary() || event.pointerType === 'touch') return
  look(event.clientX / innerWidth * 2 - 1, event.clientY / innerHeight * 2 - 1)
})
document.addEventListener('pointerleave', () => look(0, 0))
window.addEventListener('blur', clearPose)
document.addEventListener('visibilitychange', clearPose)
reduce.addEventListener('change', () => setMotion(body.classList.contains('still')))
