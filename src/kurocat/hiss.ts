import type { KurocatRuntime, KurocatSkin, KurocatState, SceneOptions } from './runtime'

type Context = CanvasRenderingContext2D
type XY = [number, number]

export const HISS_SECONDS = 4.48
const white = '#fffffff5'
const TAU = Math.PI * 2

const mix = (a: number, b: number, rise: number) => a + (b - a) * rise
const sat = (u: number) => Math.max(0, Math.min(1, u))

function smooth(t: number, a: number, b: number) {
  const u = sat((t - a) / (b - a))
  return u * u * (3 - 2 * u)
}
const beat = (t: number, a: number, b: number, c: number) => smooth(t, a, b) * (1 - smooth(t, b, c))
const pulse = (t: number, a: number, b: number, c: number, d: number) => smooth(t, a, b) * (1 - smooth(t, c, d))
const wave = (x: number) => Math.sin(TAU * x)

// Keep the live simulation running. Ease into the encounter, then hand the head
// and paws back to the current pointer/typing pose, not a snapshot of the old one.
function alertState(t: number, live: KurocatState, renderer: KurocatRuntime['renderer']) {
  const weight = pulse(t, 0, 0.44, 4.1, HISS_SECONDS)
  const state = { ...live }
  for (const key of [
    'headPitch',
    'headTilt',
    'bodyShiftX',
    'bodyTilt',
    'petHead',
    'petBody',
    'sleepiness',
    'blinkProgress',
    'earFold',
    'headOffsetY',
    'headYaw',
    'eyeGazeX',
    'eyeGazeY',
    'angerIntensity',
  ] as const) {
    state[key] *= 1 - weight
  }
  state.bodySquash = mix(live.bodySquash, 1, weight)
  for (const side of ['leftPaw', 'rightPaw'] as const) {
    const rest = side === 'leftPaw' ? renderer.LEFT_PAW_REST : renderer.RIGHT_PAW_REST
    state[side] = { x: mix(live[side].x, rest.x, weight), y: mix(live[side].y, rest.y, weight) }
  }
  if (weight === 1) state.leftPawActive = state.rightPawActive = false
  return state
}

// Seated reaction, expressed as offsets on a throwaway live frame. Slot 0 is
// the paw nearest the visitor, before the outer canvas mirror transform.
function startle(t: number, live: KurocatState, renderer: KurocatRuntime['renderer']) {
  if (t <= 0 || t >= HISS_SECONDS) return live
  const s = alertState(t, live, renderer)
  const glance = pulse(t, 0.37, 0.52, 3.87, 4.26)
  const look = pulse(t, 0.5, 0.94, 3.74, 4.38)
  const brace = beat(t, 0.94, 1.13, 1.26)
  // A fast recoil with a short overshoot. The second hiss makes only the
  // nearer ear and curled toes twitch; no second full-body jump.
  const snap = beat(t, 1.22, 1.38, 1.68)
  const hold = pulse(t, 1.215, 1.39, 2.99, 3.6)
  const tremor = beat(t, 2.19, 2.3, 2.53)
  const settle = beat(t, 1.48, 1.61, 1.8)
  const glanceOut = beat(t, 2.94, 3.52, 4.1)
  const recoil = hold + 0.4 * snap - 0.09 * settle + 0.1 * tremor
  s.headYaw += -0.7 * look + 0.17 * hold + 0.055 * snap - 0.18 * glanceOut
  s.headPitch += 0.22 * look + 0.09 * hold - 0.23 * snap
  s.headTilt += -0.048 * look + 0.102 * recoil + 0.019 * glanceOut
  s.eyeGazeX -= 0.93 * glance - 0.23 * hold
  s.eyeGazeY += 0.22 * glance + 0.12 * hold
  s.headOffsetY += 2.8 * brace - 7 * hold - 5 * snap + 1.8 * settle - tremor
  s.bodyTilt += -0.008 * look + 0.042 * recoil
  s.bodyShiftX += 2.3 * recoil
  s.bodySquash += -0.023 * brace + 0.04 * hold + 0.015 * snap
  s.earFold += 0.09 * look + 1.36 * hold + 0.56 * snap + 0.13 * tremor
  s.earTwitch += -2.4 * beat(t, 0.39, 0.47, 0.56) + 1.7 * beat(t, 0.49, 0.57, 0.69) - 1.6 * tremor
  s.pupilScale += 0.22 * glance + 0.42 * pulse(t, 1.205, 1.335, 2.92, 3.82) + 0.18 * snap
  // One continuous, shared eyelid motion. Zero velocity and acceleration at
  // both ends, with the fastest part just as the visitor hisses again.
  const u = sat((t - 1.775) / 0.765)
  const lower = u * u * u * (10 + u * (6 * u - 15))
  const release = 1 - smooth(t, 3.66, 3.7)
  const follow = smooth(t, 2.855, 3.235)
  const eyelid = {
    drop: (0.418 * lower + 0.038 * follow) * release,
    slant: (0.17 * lower - 0.047 * follow) * release,
  }
  const glanceSide = lower * (1 - smooth(t, 3.375, 3.67))
  s.eyeGazeX -= 0.21 * glanceSide
  s.eyeGazeY += 0.13 * glanceSide
  s.pupilScale -= 0.11 * glanceSide
  s.blinkProgress = Math.max(s.blinkProgress, beat(t, 3.55, 3.68, 3.81))
  const flick = pulse(t, 1.25, 1.47, 2.81, 3.73)
  s.tailFlickX += -10 * flick - 4 * beat(t, 1.44, 1.59, 1.82)
  s.tailFlickY += -48 * flick - 12 * beat(t, 1.29, 1.51, 1.81) + 3.4 * beat(t, 1.56, 1.79, 2.05)
  s.tailCurl += 0.8 * flick
  const nearPaw = pulse(t, 1.235, 1.405, 3.25, 3.51)
  const farPaw = pulse(t, 1.268, 1.46, 3.06, 3.36)
  // The visitor comes nearer. Ease back a little, then scoot to the side
  // on the hiss, taking the weight off the forepaws before the hips move.
  const leanBack = pulse(t, 0.57, 1.235, 3.04, 3.54)
  const scoot = pulse(t, 1.26, 1.505, 2.995, 3.335)
  const hop = beat(t, 1.255, 1.37, 1.515)
  const land = beat(t, 1.46, 1.545, 1.685)
  const back = beat(t, 2.99, 3.16, 3.345)
  const depth = 0.63 * leanBack + 0.37 * pulse(t, 1.275, 1.57, 2.99, 3.43)
  s.startle = {
    scale: 1 - 0.09 * depth,
    shift: 16 * (0.18 * leanBack + 0.82 * scoot) + 1.1 * land,
    lift: 4.3 * hop + 2.5 * back,
    recoilX: 6.8 * recoil,
    eyelid,
    pawLift: [nearPaw * (0.85 + 0.15 * snap + 0.08 * tremor), farPaw * (0.73 + 0.18 * snap + 0.025 * tremor)],
  }
  s.headOffsetY += 1.4 * land
  return s
}

function visitor(t: number) {
  const enter = sat((t + 0.045) / 1.06)
  const exit = sat((t - 2.87) / 1.2)
  const easeIn = (u: number) => (u < 0.7 ? u / 0.85 : (0.7 + (u - 0.7) * (1 - (u - 0.7) / 0.6)) / 0.85)
  const away = 1 - easeIn(enter) + 1 - easeIn(1 - exit)
  const shift = 277 * away
  const walk = smooth(shift, 0, 24)
  const stride = shift / 75
  const arch = pulse(t, 0.82, 1.22, 2.67, 3.21)
  const focus = pulse(t, 0.83, 1.16, 2.79, 3.17)
  const puff = beat(t, 1.09, 1.246, 1.6) + 0.94 * beat(t, 2.06, 2.228, 2.58)
  const retreat = beat(t, 1.53, 1.72, 2.05) + beat(t, 2.48, 2.74, 2.97)

  return {
    arch,
    puff,
    focus,
    t,
    centre: 49 - 4 * puff + 3 * retreat,
    bounce: walk * 2.05 * Math.cos(2 * TAU * stride),
    lean: 1.4 * wave(t * 0.62),
    whip: t + 0.34,
    shift,
    walk,
    stride,
  }
}
type Pose = ReturnType<typeof visitor>

function foot(a: Pose, i: number): XY {
  const { walk, stride } = a
  const [x, y] = [[39, 226], [56, 233], [111, 226], [137, 233]][i]
  const p = (stride + [0.5, 0, 0.18, 0.68][i]) % 1
  const swing = p < 0.5 ? 0 : Math.sin((p - 0.5) * TAU)
  const dx = p < 0.5 ? 18.75 - 75 * p : -18.75 + 37.5 * smooth(p, 0.5, 1)
  return [x + walk * (dx + [12, 5, -6, -12][i]), y - walk * 11 * swing]
}

function part(c: Context, outline: boolean, fill: string | CanvasGradient, rim?: string | null, width = 1.15) {
  c.lineJoin = 'round'
  c.lineCap = 'round'
  if (outline) {
    c.lineWidth = 3.6
    c.strokeStyle = white
    c.stroke()
    return
  }
  c.fillStyle = fill
  c.fill()
  if (rim) {
    c.lineWidth = width
    c.strokeStyle = rim
    c.stroke()
  }
}

// Only the visiting Siamese needs a side-view rig. The resident always uses
// the live scene renderer, so its coat, decorations and keyboard are preserved.
export function createHissRenderer({ renderer, spec }: KurocatRuntime, guestSkin: KurocatSkin) {
  const css = spec.rgbaToCss
  const guestState = renderer.createDefaultState()
  guestState.headYaw = -0.94
  guestState.eyeGazeY = -0.38
  const build = renderer.getBuild(guestSkin)
  const palette = guestSkin.palette

  function rig(a: Pose) {
    const { arch, centre, lean, puff, bounce } = a
    const cx = centre + lean * 0.45
    const cy = 144 + 4 * arch - 1.2 * puff + lean + bounce
    const yaw = -0.6 - 0.11 * arch
    const pitch = -0.1
    const back = mix(117, 97, arch) + bounce + lean * 0.8 - 3 * puff
    const feet = Array.from({ length: 4 }, (_, i) => foot(a, i))
    return { ...a, cx, cy, yaw, pitch, back, feet }
  }
  type Rig = ReturnType<typeof rig>

  function tail(c: Context, a: Rig, outlineOnly: boolean) {
    const { back, arch, whip, walk } = a
    const flick = wave(whip * 0.86) * 5 + wave(whip * 1.65) * 1.9
    const flag = arch * 0.72 + 0.28
    const tip: XY = [mix(144, 107, flag) + flick + walk * 6, back + mix(-14, -41, flag) + wave(whip * 1.24) * 3]
    c.lineWidth = build.tailWidth * guestSkin.shape.tailThickness + 2.6 + (outlineOnly ? 3.6 : 0)
    c.lineCap = 'round'
    c.strokeStyle = outlineOnly ? white : css(palette.tail)
    c.beginPath()
    c.moveTo(124, back + 54)
    c.bezierCurveTo(154 + walk * 5, back + 36, 154 + walk * 10 + flick * 0.3, tip[1] - 7, ...tip)
    c.stroke()
  }

  function paw(c: Context, x: number, y: number, w: number) {
    c.bezierCurveTo(x + w + 2, y + 3.5, x + w - 2, y + 5.5, x, y + 5.5)
    c.bezierCurveTo(x - w + 1, y + 5.5, x - w - 3, y + 4, x - w, y - 2)
  }

  function torso(c: Context, a: Rig, outlineOnly: boolean) {
    const { arch, cx, cy, back, lean, feet } = a
    const [fx, fy] = feet[1]
    const [hx, hy] = feet[3]
    const rump = 140 + (hx - 137) * 0.08
    const hip = back + 75 - 13 * (1 - arch)
    const chest = back + 82 - 12 * (1 - arch)
    // The two near legs share a continuous silhouette with the chest and rump.
    c.beginPath()
    c.moveTo(cx + 6 + 1.2 * guestState.headYaw, cy - 20)
    c.bezierCurveTo(cx + 14, cy - 24 - 11 * arch, 72 + lean, back, 104 + lean, back)
    c.bezierCurveTo(126 + lean, back, 138, back + 26, rump, back + 55)
    c.bezierCurveTo(rump + 2, back + 87, hx + 8, hy - 17, hx + 10, hy - 3)
    paw(c, hx, hy, 10)
    c.bezierCurveTo(hx - 10, hy - 12, mix(112, hx - 10, 0.53), hip + 6, 112, hip)
    c.bezierCurveTo(103, hip - 1, 82, chest - 4, 72, chest)
    c.bezierCurveTo(68, chest + 9, mix(72, fx + 10, 0.7), fy - 16, fx + 10, fy - 3)
    paw(c, fx, fy, 10)
    c.bezierCurveTo(mix(fx - 10, cx + 8, 0.25), fy - 17, cx + 10, cy + 42, cx + 8, cy + 5)
    c.lineTo(cx + 5, cy - 5)
    c.closePath()
    const ink = c.createLinearGradient(0, back, 0, 237)
    ink.addColorStop(0.14, css(palette.body))
    ink.addColorStop(0.58, css(palette.bodyShade))
    ink.addColorStop(0.94, css(palette.pointsMid))
    ink.addColorStop(1, css(palette.points))
    part(c, outlineOnly, ink, css(palette.outline))
  }

  function farLeg(c: Context, a: Rig, i: 0 | 2, outlineOnly: boolean) {
    const [x, y] = a.feet[i]
    const sx = i === 0 ? a.cx + 9 : 119
    const sy = i === 0 ? a.cy + 8 : a.back + 47
    const mx = mix(sx, x, 0.52) + (i === 0 ? 3 : -2.5)
    const my = mix(sy, y, 0.53)
    const root = 12
    const w = 8.6
    c.save()
    c.beginPath()
    c.moveTo(sx + root, sy)
    c.quadraticCurveTo(mx + root * 0.89, my, x + w, y - 3)
    paw(c, x, y, w)
    c.quadraticCurveTo(mx - root * 0.9, my, sx - root, sy)
    c.closePath()
    const fill = c.createLinearGradient(0, sy, 0, y + 6)
    fill.addColorStop(0.25, css(palette.bodyShade))
    fill.addColorStop(0.84, css(palette.pointsMid))
    fill.addColorStop(1, css(palette.points))
    part(c, outlineOnly, fill, css(palette.outline))
    if (!outlineOnly) {
      c.fillStyle = 'rgba(29,24,30,0.17)'
      c.fill()
    }
    c.restore()
  }

  function head(c: Context, a: Rig, outlineOnly: boolean) {
    const { cx, cy, yaw, pitch } = a
    const dx = guestState.headYaw * 1.2
    c.save()
    c.translate(cx, cy)
    c.beginPath()
    c.moveTo(dx * 0.5, build.crownBaseY)
    const w = 42.5
    c.bezierCurveTo(26 + dx * 0.75, -30, 44 + dx, -14, dx + w, 5)
    c.bezierCurveTo(dx + w - 1, 25, 21, 33, dx, 33)
    c.bezierCurveTo(-25, 33, -42 + dx, 25, dx - w, 5)
    c.bezierCurveTo(-44 + dx, -14, -26 + dx * 0.75, -30, dx * 0.5, build.crownBaseY)
    c.closePath()
    if (!outlineOnly) {
      const shade = c.createLinearGradient(0, a.back - cy, 0, 237 - cy)
      shade.addColorStop(0.14, css(palette.body))
      shade.addColorStop(0.58, css(palette.bodyShade))
      part(c, false, shade)

      c.save()
      c.clip()
      const m = renderer.projectHead3D(0, 3, 27, yaw, pitch)
      c.translate(m.x - 1, m.y + 2)
      c.scale(Math.cos(yaw * 0.7) * 1.43, 1.02)
      const g = c.createRadialGradient(0, 0, 0, 0, 0, 33)
      g.addColorStop(0, css(palette.points))
      g.addColorStop(0.44, css(palette.points, 0.94))
      g.addColorStop(0.76, css(palette.pointsMid, 0.6))
      g.addColorStop(1, css(palette.pointsMid, 0))
      c.fillStyle = g
      c.fillRect(-34, -34, 68, 68)
      c.restore()
      c.beginPath()
      c.moveTo(-23, -26.6)
      c.bezierCurveTo(-35, -21, -44 + dx, -9, dx - w, 5)
      c.bezierCurveTo(-42 + dx, 25, -25, 33, dx, 33)
      c.strokeStyle = css(palette.outline)
      c.lineWidth = 1.1
      c.stroke()
    } else {
      part(c, true, white)
    }
    c.restore()
  }

  function ears(c: Context, a: Rig, outlineOnly: boolean) {
    const { cx, cy, arch, focus, puff, t } = a
    for (const far of [true, false]) {
      const side = far ? -1 : 1
      c.save()
      c.translate(cx, cy)
      c.translate(far ? 4 : 6, far ? 0 : -3.4)
      c.rotate((far ? 0.255 : -0.225) + 0.045 * wave(t * 2.7))
      c.scale(1.23, 1 - 0.065 * arch)
      renderer.drawEar3D(c, far, a.yaw, a.pitch, guestState.earFold + 0.14 * focus, side * 0.055 * puff, guestSkin, outlineOnly)
      c.restore()
    }
  }

  function bristle(c: Context, a: Rig, outlineOnly: boolean) {
    const { arch, back, lean } = a
    if (arch < 0.03) return
    c.save()
    c.translate(104 + lean, back + 1)
    c.scale(1, arch)
    c.beginPath()
    c.moveTo(-14, 4)
    c.lineTo(-13, -0.6)
    c.quadraticCurveTo(-9, -1, -4, 1)
    c.lineTo(-8, -3.3)
    c.quadraticCurveTo(-1, -3, 3, 0)
    c.lineTo(0.5, -2.7)
    c.quadraticCurveTo(8, -2.3, 14, 3)
    c.lineTo(14, 7)
    c.closePath()
    part(c, outlineOnly, css(palette.body))
    c.restore()
  }

  function face(c: Context, a: Rig) {
    const { cx, cy, yaw, pitch, focus, arch, puff } = a
    c.save()
    c.translate(cx, cy)
    guestState.pupilScale = 1.13 + focus * 0.19
    for (const far of [true, false]) {
      const s = far ? -1 : 1
      const p = renderer.projectHead3D(s * 17.2, -2, 27.5, yaw, pitch)
      c.save()
      c.translate(far ? -31.5 : -10, 2 + arch * 1.8)
      c.scale(far ? 0.9 : 1.08, 1.1)
      if (focus > 0.001) {
        // Stronger lowered inner eyelids; pupils and irises remain those of this skin.
        const lift = mix(-15, -3.2, focus)
        const slope = s * focus * (far ? 0.69 : 0.51)
        c.beginPath()
        c.moveTo(-22, lift + 22 * slope)
        c.lineTo(22, lift - 22 * slope)
        c.lineTo(22, 24)
        c.lineTo(-22, 24)
        c.closePath()
        c.clip()
      }
      c.translate(-p.x, -p.y)
      guestState.eyeGazeX = far ? -0.26 : -1.14
      renderer.drawEye3D(c, far, yaw, pitch, guestState, guestSkin.colorpoint ? 'siameseBlue' : 'neonChartreuse', guestSkin)
      c.restore()
    }
    if (focus > 0) {
      c.save()
      c.translate(-24.5, 18.4 + arch * 1.2)
      c.scale(0.8 + 0.16 * focus, 0.8 + 0.16 * focus)
      c.globalAlpha = smooth(focus, 0.03, 0.9)
      c.lineWidth = 1.12
      c.lineJoin = 'round'
      c.fillStyle = '#ead9be'
      c.strokeStyle = '#584133'
      c.beginPath()
      c.moveTo(-8, -3.2)
      c.quadraticCurveTo(-6, -5.5, -1, -3.4)
      c.quadraticCurveTo(3, -5, 7, -4)
      c.bezierCurveTo(16, -3, 11, 7, 6, 6.5)
      c.quadraticCurveTo(1, 6, -1, 3)
      c.bezierCurveTo(-6.5, 9, -12, 1, -8, -3.2)
      c.closePath()
      c.fill()
      c.stroke()
      c.beginPath()
      c.moveTo(-4.8, -3.8)
      c.quadraticCurveTo(-1, -4.4, 1.3, -3.8)
      c.quadraticCurveTo(-1.5, 1, -4.8, -3.8)
      c.fillStyle = '#46352d'
      c.fill()
      if (puff > 0) {
        c.beginPath()
        c.ellipse(-0.5, 4.65, 2.6, 2.4 * puff, 0, 0, TAU)
        c.fillStyle = '#462e31'
        c.fill()
      }
      c.restore()
    }
    c.strokeStyle = css(palette.whiskers)
    c.lineWidth = 1
    c.lineCap = 'round'
    for (let i = 0; i < 3; i++) {
      const x = 11 - i * 0.65
      const y = 12 + i * 8 + (i - 1) * puff * 2
      const base = 18 + i * 3
      c.beginPath()
      c.moveTo(-17, base)
      c.quadraticCurveTo((x - 17) / 2, (base + y) / 2 - 0.8, x, y)
      c.stroke()
    }
    c.restore()
  }

  function standing(c: Context, pose: Pose, whiteOutline: boolean) {
    const a = rig(pose)
    c.save()
    c.scale(-1, 1)
    c.translate(a.shift, 0)
    for (const outlineOnly of whiteOutline ? [true, false] : [false]) {
      tail(c, a, outlineOnly)
      farLeg(c, a, 0, outlineOnly)
      farLeg(c, a, 2, outlineOnly)
      torso(c, a, outlineOnly)
      bristle(c, a, outlineOnly)
      ears(c, a, outlineOnly)
      head(c, a, outlineOnly)
    }
    face(c, a)
    c.restore()
  }

  return function drawHiss(c: Context, t: number, host: KurocatSkin, live: KurocatState, opts: SceneOptions) {
    const s = startle(t, live, renderer)
    renderer.drawScene(c, host, s, opts)
    const incoming = visitor(t)
    const aisle = 128.5
    const scale = 0.815
    if (incoming.shift * scale >= aisle + 4) return
    c.save()
    c.scale(c.canvas.width / 360, c.canvas.height / 320)
    c.save()
    c.translate(aisle, 233)
    c.scale(scale, scale)
    c.translate(0, -233)
    standing(c, incoming, !!opts.whiteOutline)
    c.restore()
    if (incoming.walk > 0) {
      const edge = c.createLinearGradient(0, 0, 12, 0)
      edge.addColorStop(0, '#000')
      edge.addColorStop(1, 'transparent')
      c.globalCompositeOperation = 'destination-out'
      c.fillStyle = edge
      c.fillRect(0, 0, 12, 238)
    }
    c.restore()
  }
}
