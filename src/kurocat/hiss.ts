import type { KurocatRuntime, KurocatSkin, KurocatState, SceneOptions } from './runtime'

type Context = CanvasRenderingContext2D
type XY = [number, number]

export const HISS_SECONDS = 6.2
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
const mixPoint = (a: XY, b: XY, rise: number): XY => [mix(a[0], b[0], rise), mix(a[1], b[1], rise)]

// Keep the live simulation running. Ease into the encounter, then hand the head
// and paws back to the current pointer/typing pose, not a snapshot of the old one.

function alertState(t: number, live: KurocatState, renderer: KurocatRuntime['renderer']) {
  const weight = pulse(t, 0, 0.58, 5.68, HISS_SECONDS)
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

// The back foot moves first when the resident steps aside. Forepaws
// replant independently; in the stare both cats keep their feet still.

function resident(t: number, state: KurocatState, host: KurocatSkin) {
  const rise = pulse(t, 0.9, 1.47, 4.51, 5.19)
  const watch = pulse(t, 0.63, 0.89, 5.2, 5.68)
  const flinch = beat(t, 0.74, 0.94, 1.16) + beat(t, 5.03, 5.24, 5.5)
  const arch = pulse(t, 1.22, 1.73, 4.13, 4.86)
  const puff = beat(t, 1.91, 2.16, 2.66) + 0.7 * beat(t, 3.19, 3.48, 3.93)
  const recoil = beat(t, 1.56, 1.82, 2.11) + 0.68 * beat(t, 2.89, 3.12, 3.39)
  const focus = pulse(t, 1.2, 1.68, 4.01, 4.5)
  state.headYaw -= watch * 0.61
  state.eyeGazeX -= 0.95 * watch
  state.eyeGazeY += 0.23 * watch
  state.headOffsetY += 5 * flinch - 2 * beat(t, 0.59, 0.75, 0.92)
  state.earFold += 0.14 * watch
  state.blinkProgress += beat(t, 5.38, 5.47, 5.58)
  return {
    rise,
    arch,
    puff,
    focus,
    walk: 0,
    t,
    state,
    skin: host,
    guest: false,
    centre: 46.5 + 9 * (1 - arch) + 3.8 * recoil - 2.6 * puff,
    bounce: 4 * flinch,
    lean: 1.7 * wave(t * 0.76) + 2.1 * recoil,
    whip: t,
    shift: 0,
    stride: 0,
  }
}

function visitor(t: number, state: KurocatState, guest: KurocatSkin) {
  const enter = sat((t - 0.22) / 1.28)
  const exit = sat((t - 4.02) / 1.26)
  const easeIn = (u: number) => (u < 0.7 ? u / 0.85 : (0.7 + (u - 0.7) * (1 - (u - 0.7) / 0.6)) / 0.85)
  const away = 1 - easeIn(enter) + 1 - easeIn(1 - exit)
  const shift = 277 * away
  const walk = smooth(shift, 0, 24)
  const stride = shift / 75
  const arch = pulse(t, 1.09, 1.67, 3.92, 4.65)
  const focus = pulse(t, 1.09, 1.51, 4.08, 4.62)
  const puff = beat(t, 1.52, 1.78, 2.21) + 0.94 * beat(t, 2.83, 3.08, 3.62)
  const retreat = beat(t, 2.0, 2.32, 2.84) + beat(t, 3.29, 3.69, 4.19)

  state.headYaw = -0.94
  state.eyeGazeX = -0.88
  state.eyeGazeY = 0.25
  return {
    rise: 1,
    arch,
    puff,
    focus,
    t,
    state,
    skin: guest,
    guest: true,
    centre: 46.5 - 2.6 * puff + 3 * retreat,
    bounce: walk * 2.05 * Math.cos(2 * TAU * stride),
    lean: 1.4 * wave(t * 0.62),
    whip: t + 0.34,
    shift,
    walk,
    stride,
  }
}
type Pose = ReturnType<typeof resident>

function foot(a: Pose, i: number): XY {
  const { rise, guest, walk, stride } = a

  const end = [
    [39, 226],
    [56, 233],
    [118, 226],
    [151, 233],
  ][i]
  if (guest) {
    const p = (stride + [0.5, 0, 0.18, 0.68][i]) % 1
    const swing = p < 0.5 ? 0.0 : Math.sin((p - 0.5) * TAU)
    const dx = p < 0.5 ? 18.75 - 75 * p : -18.75 + 37.5 * smooth(p, 0.5, 1)
    return [end[0] + walk * (dx + [12, 5, -6, -12][i]), end[1] - walk * 11 * swing]
  }
  if (i === 0) {
    // Short first step out from under the chest; hold it while the
    // nearer forepaw swings. This keeps one paw planted through the turn.
    const first = smooth(rise, 0, 0.28)
    const second = smooth(rise, 0.56, 0.98)
    return [
      -16 + 12 * first + 43 * second,
      238 - 4 * first - 8 * second - 5 * Math.sin(first * Math.PI) - 7 * Math.sin(second * Math.PI),
    ]
  }
  if (i === 1) {
    const first = smooth(rise, 0.28, 0.56)
    const second = smooth(rise, 0.72, 1)
    return [
      16 + 21 * first + 19 * second,
      238 - 3 * first - 2 * second - 6 * Math.sin(Math.PI * first) - 4 * Math.sin(Math.PI * second),
    ]
  }
  if (i === 3) {
    const swing = 0.63 * rise + 0.37 * smooth(rise, 0.03, 0.93)
    return [26.5 + 124.5 * swing, 236.5 - 3.5 * swing - 8 * Math.sin(smooth(rise, 0, 0.72) * Math.PI)]
  }
  const d = 0.32 * rise + 0.68 * smooth(rise, 0.08, 0.87)
  return [
    -26.5 + 144.5 * d + 12 * Math.sin(Math.PI * smooth(rise, 0, 0.46)),
    234.5 - 8.5 * d - 10 * Math.sin(Math.PI * d) - 10 * Math.sin(Math.PI * smooth(rise, 0, 0.61)),
  ]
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
// The side pose uses the resident's palette, not its front-view marks.
// Only the visiting Siamese has a dedicated gradient coat.
export function createHissRenderer({ renderer, spec }: KurocatRuntime, guestSkin: KurocatSkin) {
  const css = spec.rgbaToCss
  const guestState = renderer.createDefaultState()
  function rig(a: Pose) {
    const { state, rise, arch, centre, lean, puff, bounce, skin } = a
    const breath = Math.sin(state.time * 2.1) * 1.6
    const turn = 1 - (1 - rise) ** 1.25
    const cx = mix(state.headYaw * 7.5, centre + lean * 0.45, turn)
    const cy
      = mix(126 + state.headOffsetY + 1.1 * breath, 148 + 8 * arch + 2.7 * puff + lean, rise)
        + bounce * rise
        + 10 * Math.sin(Math.PI * rise)
    const yaw = mix(state.headYaw * 0.5, -0.6 - 0.11 * arch, turn)
    const pitch = 0.07 * rise
    const back = mix(117, 97, arch) + bounce + lean * 0.8 - 3 * puff
    const feet = Array.from({ length: 4 }, (_, i) => foot(a, i))
    return { ...a, cx, cy, yaw, pitch, back, feet, breath, build: renderer.getBuild(skin), palette: skin.palette }
  }
  type Rig = ReturnType<typeof rig>

  function tail(c: Context, a: Rig, outlineOnly: boolean) {
    const { rise, back, arch, whip, skin, state, build, palette, walk } = a
    const q = renderer.tailCurve(0, 226, state, skin)
    const start = mixPoint([q.root.x, q.root.y], [134, back + 57], rise)
    const flick = wave(whip * 0.86) * 5 + wave(whip * 1.65) * 1.9
    const flag = arch * 0.72 + 0.28
    const tip: XY = [mix(169, 141, flag) + flick + walk * 3, back + mix(-6, -32, flag) + wave(whip * 1.24) * 3]
    const c1 = mixPoint([q.c1.x, q.c1.y], [167 + walk * 4, back + 44], rise)
    const c2 = mixPoint([q.c2.x, q.c2.y], [169 + walk * 11 + flick * 0.5, tip[1] + 6], rise)
    c.lineWidth = build.tailWidth * skin.shape.tailThickness + rise * 2.6 + (outlineOnly ? 3.6 : 0)
    c.lineCap = 'round'
    c.strokeStyle = outlineOnly ? white : css(palette.tail)
    c.beginPath()
    c.moveTo(...start)
    c.bezierCurveTo(...c1, ...c2, ...mixPoint([q.tip.x, q.tip.y], tip, rise))
    c.stroke()
  }

  function paw(c: Context, x: number, y: number, w: number) {
    c.bezierCurveTo(x + w + 2, y + 3.5, x + w - 2, y + 5.5, x, y + 5.5)
    c.bezierCurveTo(x - w + 1, y + 5.5, x - w - 3, y + 4, x - w, y - 2)
  }

  function torso(c: Context, a: Rig, outlineOnly: boolean) {
    const { rise, guest, arch, cx, cy, state, back, lean, feet, palette, breath } = a
    const [fx, fy] = feet[1]
    const [hx, hy] = feet[3]
    const b = (p: XY, q: XY) => mixPoint(p, q, rise)
    const start: XY = [cx + 42.5 + 1.2 * state.headYaw - 36.5 * rise, cy + 5 - 25 * rise]
    // Subdivide the original shoulder curve, keeping its exact tangent at lift-off.
    const h0: XY = [cx + 42.5 + 1.2 * state.headYaw, cy + 5]
    const h1: XY = [cx + 40 + 1.2 * state.headYaw, cy + 24]
    const h2: XY = [51.5, 178 + breath * 0.5]
    const h3: XY = [49, 212]
    const ha = mixPoint(h0, h1, 0.5)
    const hb = mixPoint(h1, h2, 0.5)
    const hc = mixPoint(h2, h3, 0.5)
    const hd = mixPoint(ha, hb, 0.5)
    const he = mixPoint(hb, hc, 0.5)
    const apex = b(mixPoint(hd, he, 0.5), [104 + lean, back])
    const rump = b([49, 212], [152 + (hx - 151) * 0.08, back + 55])
    const hip = b([24, 238], [112, back + 75 - 13 * (1 - arch)])
    const chest = b([-24, 238], [72, back + 82 - 12 * (1 - arch)])
    const neck = b([cx - 42.5 + state.headYaw * 1.2, cy + 5], [cx + 5, cy - 5])
    const tuck = Math.sin(rise * Math.PI)
    chest[0] += 9 * tuck
    chest[1] -= 12 * tuck
    hip[1] -= 11 * tuck
    c.beginPath()
    c.moveTo(...start)
    c.bezierCurveTo(...b(ha, [cx + 14, cy - 24 - 11 * arch]), ...b(hd, [72 + lean, back]), ...apex)
    c.bezierCurveTo(...b(he, [133 + lean, back]), ...b(hc, [150, back + 26]), ...rump)
    if (guest) {
      c.bezierCurveTo(rump[0] + 2, back + 87, hx + 8, hy - 17, hx + 10, hy - 3)
      paw(c, hx, hy, 10)
      c.bezierCurveTo(hx - 10, hy - 12, mix(hip[0], hx - 10, 0.53), hip[1] + 6, ...hip)
    } else {
      c.bezierCurveTo(...b([47, 231], [154, back + 73]), ...b([36, 238], [135, back + 75]), ...hip)
    }
    c.bezierCurveTo(
      ...b([8, 238 - 12 * tuck], [103, hip[1] - 1]),
      ...b([-8 + 10 * tuck, 238 - 12 * tuck], [82, chest[1] - 4]),
      ...chest,
    )
    if (guest) {
      c.bezierCurveTo(chest[0] - 4, chest[1] + 9, mix(chest[0], fx + 10, 0.7), fy - 16, fx + 10, fy - 3)
      paw(c, fx, fy, 10)
      c.bezierCurveTo(mix(fx - 10, cx + 8, 0.25), fy - 17, cx + 10, cy + 42, cx + 8, cy + 5)
      c.lineTo(...neck)
    } else {
      const leftHip = b([-49 + 31 * tuck, 212 - 8 * tuck], [cx + 13, cy + 12])
      c.bezierCurveTo(
        ...b([-36 + 15 * tuck, 238 - 12 * tuck], [cx + 19, cy + 25]),
        ...b([-47 + 25 * tuck, 231 - 10 * tuck], [cx + 14, cy + 15]),
        ...leftHip,
      )
      c.bezierCurveTo(
        ...b([-51.5 + 18 * tuck, 178 + breath * 0.5], [cx + 10, cy + 5]),
        ...b([cx - 40 + 1.2 * state.headYaw, cy + 24], [cx + 8, cy]),
        ...neck,
      )
    }
    c.closePath()
    let ink: string | CanvasGradient = css(palette.body)
    if (guest) {
      ink = c.createLinearGradient(0, back, 0, 237)
      ink.addColorStop(0.14, css(palette.body))
      ink.addColorStop(0.58, css(palette.bodyShade))
      ink.addColorStop(0.94, css(palette.pointsMid))
      ink.addColorStop(1, css(palette.points))
    }
    part(c, outlineOnly, ink, guest ? css(palette.outline) : null)
  }

  function limb(c: Context, a: Rig, i: number, outlineOnly: boolean) {
    const { rise, guest, feet, palette, back, cx, cy } = a
    const front = i < 2
    const far = i % 2 === 0
    const [x, y] = feet[i]
    const seated: XY[] = [
      [-20, 177],
      [20, 177],
      [-26.5, 218],
      [26.5, 218],
    ]
    const standing: XY[] = [
      [cx + 9, cy + 8],
      [cx + 23, cy + 7],
      [119, back + 47],
      [136, back + 40],
    ]
    let [sx, sy] = mixPoint(seated[i], standing[i], rise)
    if (!guest && front) {
      sx += Math.sin(Math.PI * rise) * (x - sx) * 0.31
    }
    const w = mix(front ? 6.85 : 8.0, far ? 8.6 : 10, rise)
    const root = mix(front ? 8 : 8.5, far ? 12 : 16, rise)
    const mx = mix(sx, x, 0.52) + (front ? 3 : -2.5) * rise
    const my = mix(sy, y, 0.53)
    c.save()
    const stand = smooth(rise, 0, 0.31)
    if (!guest && stand < 1) {
      if (outlineOnly) c.globalAlpha = stand
      const rr = front ? 6.5 : 5.5
      const hw = front ? 7.5 : 8.5
      const height = front ? 5.0 : i === 2 ? 5.5 : 6.25
      const m = (a: number, b: number) => mix(a, b, stand)
      c.beginPath()
      c.moveTo(sx + root, sy)
      c.quadraticCurveTo(m(x + hw, mx + root * 0.89), my, x + m(hw, w), y + m(height - rr, -3))
      c.bezierCurveTo(
        x + m(hw, w + 2),
        y + m(height - rr * 0.45, 3.5),
        x + m(hw - rr * 0.45, w - 2),
        y + m(height, 5.5),
        x,
        y + m(height, 5.5),
      )
      c.bezierCurveTo(
        x - m(hw - rr * 0.45, w - 1),
        y + m(height, 5.5),
        x - m(hw, w + 3),
        y + m(height - rr * 0.45, 4),
        x - m(hw, w),
        y + m(height - rr, -2),
      )
      c.quadraticCurveTo(m(x - hw, mx - root * 0.9), my, sx - root, sy)
      c.closePath()
    } else {
      c.beginPath()
      c.moveTo(sx + root, sy)
      c.quadraticCurveTo(mx + root * 0.89, my, x + w, y - 3)
      paw(c, x, y, w)
      c.quadraticCurveTo(mx - root * 0.9, my, sx - root, sy)
      c.closePath()
    }
    let fill: string | CanvasGradient = css(palette.legs)
    if (guest) {
      fill = c.createLinearGradient(0, sy, 0, y + 6)
      fill.addColorStop(0.25, css(palette.bodyShade))
      fill.addColorStop(0.84, css(palette.pointsMid))
      fill.addColorStop(1, css(palette.points))
    }
    part(c, outlineOnly, fill, guest ? css(palette.outline) : null)
    if (!outlineOnly && far) {
      c.save()
      c.fillStyle = `rgba(29,24,30,${(guest ? 0.17 : 0.25) * rise})`
      c.fill()
      c.restore()
    }
    c.restore()
  }

  function seams(c: Context, a: Rig, whiteOutline: boolean) {
    const { rise, palette, feet, cx, cy } = a
    if (a.guest || rise === 1) return
    c.save()
    c.lineWidth = 1.45 - 0.4 * rise
    c.lineCap = 'round'
    for (const i of [0, 1]) {
      const [x, y] = feet[i]
      const sign = i ? 1 : -1
      let sx = mix(20 * sign, cx + (i ? 23 : 9), rise)
      const sy = mix(Math.max(177, cy + 51), cy + 21, rise)
      sx += Math.sin(Math.PI * rise) * (x - sx) * 0.31
      if (rise < 0.31 && whiteOutline) {
        c.save()
        c.globalAlpha = 1 - smooth(rise, 0, 0.31)
        c.strokeStyle = white
        c.lineWidth = 3.24
        c.beginPath()
        c.arc(x, y - 1.5, 7.2, 0.15, Math.PI - 0.15)
        c.stroke()
        c.fillStyle = css(palette.paws)
        c.beginPath()
        c.roundRect(x - 7.5, y - 13, 15, 18, 6.5)
        c.fill()
        c.restore()
      }
      c.strokeStyle = `rgba(255,255,255,${0.75 * (1 - smooth(rise, i ? 0.19 : 0.09, i ? 0.74 : 0.51)) ** 1.4})`
      c.beginPath()
      c.moveTo(sx + sign * 8.5, sy)
      c.quadraticCurveTo(mix(sx, x, 0.42 * rise) + sign * 9.5, (sy + y) / 2, x + sign * 7.5, y - 1)
      c.moveTo(sx - sign * 7, sy + 4)
      c.quadraticCurveTo(mix(sx, x, 0.42 * rise) - sign * 6.5, (sy + y) / 2, x - sign * 6, y - 1)
      c.stroke()
    }
    c.restore()
  }

  function head(c: Context, a: Rig, outlineOnly: boolean) {
    const { cx, cy, yaw, pitch, palette, guest, state, build } = a
    const dx = state.headYaw * 1.2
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
    if (!outlineOnly && guest) {
      const shade = c.createLinearGradient(0, a.back - cy, 0, 237 - cy)
      shade.addColorStop(0.14, css(palette.body))
      shade.addColorStop(0.58, css(palette.bodyShade))
      part(c, false, shade)
    } else {
      part(c, outlineOnly, css(palette.body))
    }
    if (!outlineOnly && guest) {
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
    }
    c.restore()
  }

  function ears(c: Context, a: Rig, outlineOnly: boolean) {
    const { cx, cy, state, rise, skin, arch, focus, puff, t, guest } = a
    for (const far of [true, false]) {
      const side = far ? -1 : 1
      c.save()
      c.translate(cx, cy)
      c.translate((far ? 4 : 6) * rise, (far ? 0 : -3.4) * rise)
      c.rotate((far ? 0.255 : -0.225) * rise + 0.045 * wave(t * 2.7) * rise)
      c.scale(1 + 0.23 * rise, 1 - 0.065 * arch * rise)
      const tilt = state.earFold + 0.14 * focus
      if (!outlineOnly && !far && !guest && rise > 0) {
        c.save()
        c.globalAlpha = 0.24 * smooth(rise, 0.63, 1)
        c.translate(0.25, 0.15)
        renderer.drawEar3D(c, false, a.yaw, a.pitch, tilt, side * 0.055 * puff, skin, true)
        c.restore()
      }
      renderer.drawEar3D(c, far, a.yaw, a.pitch, tilt, side * 0.055 * puff, skin, outlineOnly)
      c.restore()
    }
  }

  function bristle(c: Context, a: Rig, outlineOnly: boolean) {
    const { rise, arch, back, lean, palette } = a
    if (arch < 0.03 || rise < 0.95) return
    c.save()
    c.translate(mix(45, 104 + lean, rise), mix(170, back, rise) + 1)
    c.scale(1, arch * smooth(rise, 0.95, 1))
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
    const { cx, cy, yaw, pitch, rise, focus, state, arch, puff, skin, palette, guest } = a
    const project = (x: number, y: number, z: number) => renderer.projectHead3D(x, y, z, yaw, pitch)
    c.save()
    c.translate(cx, cy)
    const expression = {
      ...state,
      pupilScale: 1 + 0.13 * rise + focus * 0.19,
      eyeGazeY: 0.25 * rise + state.eyeGazeY * (1 - rise),
      angerIntensity: 0,
    }
    for (const far of [true, false]) {
      const s = far ? -1 : 1
      const p = project(s * 17.2, -2, 27.5)
      const dx = mix(p.x, far ? -31.5 : -10, rise)
      const dy = mix(p.y, 2.0, rise) + arch * 1.8
      c.save()
      c.translate(dx, dy)
      c.scale(mix(1, far ? 0.9 : 1.08, rise), 1 + 0.1 * rise)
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
      renderer.drawEye3D(
        c,
        far,
        yaw,
        pitch,
        { ...expression, eyeGazeX: mix(state.eyeGazeX, far ? -0.26 : -1.14, rise) },
        skin.colorpoint ? 'siameseBlue' : 'neonChartreuse',
        skin,
      )
      c.restore()
    }
    if (focus > 0) {
      c.save()
      c.translate(-24.5, 18.4 + arch * 1.2)
      c.scale(0.8 + 0.16 * focus, 0.8 + 0.16 * focus)
      c.globalAlpha = smooth(focus, 0.03, 0.9)
      c.lineWidth = 1.12
      c.lineJoin = 'round'
      c.fillStyle = guest ? '#ead9be' : '#e8e3d8'
      c.strokeStyle = guest ? '#584133' : '#141416'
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
      c.fillStyle = guest ? '#46352d' : '#171719'
      c.fill()
      if (puff > 0) {
        c.beginPath()
        c.ellipse(-0.5, 4.65, 2.6, 2.4 * puff, 0, 0, TAU)
        c.fillStyle = '#462e31'
        c.fill()
      }
      c.restore()
    }
    for (const s of [-1, 1]) {
      c.save()
      c.globalAlpha = s < 0 ? 1 - smooth(rise, 0, 0.19) : 1
      c.strokeStyle = css(palette.whiskers)
      c.lineWidth = 1
      c.lineCap = 'round'
      c.beginPath()
      ;[
        [10.5, 36.5, 8.8],
        [14.2, 37.8, 14.2],
        [18, 35.5, 19.6],
      ].forEach(([v, x, y], i) => {
        const p = project(s * 24, v, 23)
        const q = project(s * x, y, 14)
        const v1 = mix(p.x, -17, rise)
        const v2 = mix(q.x, 11 - i * 0.65, rise)
        const w1 = mix(p.y, 18 + i * 3, rise)
        const w2 = mix(q.y, 12 + i * 8 + (i - 1) * puff * 2, rise)
        c.moveTo(v1, w1)
        c.quadraticCurveTo((v1 + v2) / 2, (w1 + w2) / 2 - 0.8, v2, w2)
      })
      c.stroke()
      c.restore()
    }
    c.restore()
  }

  function standing(c: Context, pose: Pose, whiteOutline: boolean) {
    const a = rig(pose)
    c.save()
    if (pose.guest) c.scale(-1, 1)
    c.translate(a.shift, 0)
    for (const outlineOnly of whiteOutline ? [true, false] : [false]) {
      tail(c, a, outlineOnly)
      limb(c, a, 0, outlineOnly)
      limb(c, a, 2, outlineOnly)
      if (!a.guest) {
        limb(c, a, 1, outlineOnly)
        limb(c, a, 3, outlineOnly)
      }
      torso(c, a, outlineOnly)
      bristle(c, a, outlineOnly)
      if (!outlineOnly) seams(c, a, whiteOutline)
      ears(c, a, outlineOnly)
      head(c, a, outlineOnly)
    }
    face(c, a)
    c.restore()
  }

  // Draw in the existing 360 x 320 stage. The DOM counter and the native
  // window stay put, including when the outer canvas transform is mirrored.
  return function drawHiss(c: Context, t: number, host: KurocatSkin, live: KurocatState, opts: SceneOptions) {
    const { width, height } = c.canvas
    const outline = opts.whiteOutline === true
    const state = alertState(t, live, renderer)
    const pose = resident(t, state, host)
    if (!pose.rise) renderer.drawScene(c, host, state, opts)
    else c.clearRect(0, 0, width, height)
    c.save()
    c.scale(width / 360, height / 320)
    if (pose.rise) {
      renderer.drawMouse(c, live, opts.kbTheme)
      renderer.drawKeyboard(c, live, opts.kbTheme, host.colorpoint ? 'siameseBlue' : 'neonChartreuse')
      c.save()
      c.translate(renderer.SEAT_ANCHOR.x, 0)
      standing(c, pose, outline)
      c.restore()
    }
    const incoming = visitor(t, guestState, guestSkin)
    if (incoming.shift < renderer.SEAT_ANCHOR.x) {
      c.save()
      c.translate(renderer.SEAT_ANCHOR.x, 0)
      standing(c, incoming, outline)
      c.restore()
      // Feather the entrance at the transparent window edge, outside the desk.
      if (incoming.walk > 0) {
        const edge = c.createLinearGradient(0, 0, 14, 0)
        edge.addColorStop(0, '#000')
        edge.addColorStop(1, 'transparent')
        c.save()
        c.globalCompositeOperation = 'destination-out'
        c.fillStyle = edge
        c.fillRect(0, 0, 14, 242)
        c.restore()
      }
    }
    if (pose.rise) renderer.drawFloatingBadges(c, live)
    c.restore()
  }
}
