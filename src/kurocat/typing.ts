import type { KurocatKeycap, KurocatRuntime, KurocatSkin, KurocatState } from './runtime'

import { kurocatKeyCode } from './input'

export const typingModes = ['both', 'foot', 'tail', 'paws'] as const
export type TypingMode = typeof typingModes[number]
type Renderer = KurocatRuntime['renderer']
interface Target { x: number, y: number }

// Coordinates are in the renderer's unmirrored space, not screen pixels.
// Use the newest key on each side, lending the other paw when available.
function assign(keys: Target[], mode: TypingMode, mouseBusy: boolean) {
  let left: Target | undefined
  let right: Target | undefined
  for (const key of keys) {
    if (key.x < 188) left = key
    else right = key
  }
  if (keys.length > 1 && (!right || (!left && !mouseBusy))) {
    left = keys.reduce((a, b) => a.x <= b.x ? a : b)
    right = keys.reduce((a, b) => a.x > b.x ? a : b)
  }
  const spare = keys.filter(key => key !== left && key !== right)
  const foot = mode === 'foot' || mode === 'both' ? spare[0] : undefined
  const tail = mode === 'tail' ? spare[0] : mode === 'both' && keys.length >= 4 ? spare[1] : undefined
  return { left, right, foot, tail }
}

export class PetTyping {
  private readonly held = new Map<string, KurocatKeycap>()
  private readonly mouse = new Set<string>()
  private leftUntil = 0
  private rightUntil = 0

  constructor(private readonly renderer: Renderer, private readonly state: KurocatState) {}

  get active() {
    return this.held.size > 0
  }

  press(kind: 'KeyboardPress' | 'MousePress', key: string, skin: KurocatSkin, now: number) {
    const { state, renderer } = this
    if (kind === 'MousePress') {
      if (key !== 'Left' && key !== 'Right') return
      this.mouse.add(key)
      renderer.triggerMouseClick(state, skin, key === 'Right')
      this.leftUntil = now + 175
      return
    }
    if (state.passwordFieldFocused) return
    const code = kurocatKeyCode(key)
    if (!code || this.held.has(code)) return
    const cap = renderer.mapKeyboardEventToCap({ code })
    this.held.set(code, cap)
    const previousLeft = state.leftPaw
    renderer.triggerKeyTap(state, skin, cap)
    // Preserve the short tap animation without counting released keys as a chord.
    if (state.leftPaw !== previousLeft) this.leftUntil = now + 135
    else this.rightUntil = now + 135
  }

  release(kind: 'KeyboardRelease' | 'MouseRelease', key: string) {
    if (kind === 'MouseRelease') {
      this.mouse.delete(key)
      return
    }
    const code = kurocatKeyCode(key)
    if (code) this.held.delete(code)
  }

  reset() {
    this.held.clear()
    this.mouse.clear()
    this.leftUntil = this.rightUntil = 0
    const { state, renderer } = this
    state.leftPaw = renderer.LEFT_PAW_REST
    state.rightPaw = renderer.RIGHT_PAW_REST
    state.leftPawActive = state.rightPawActive = false
    state.hindFootActive = 0
    state.hindFoot = renderer.HIND_FOOT_REST
    state.tailTypingTarget = state.tailTyping = state.tailTypingVel = 0
    state.tailTip = state.tailTipGoal = { x: 256, y: 248 }
    state.keyGlow = {}
    state.floatingBadges = []
    state._recentKeyTimes = []
    state.kbSparkTimer = state.douniSlapTimer = 0
    state.alfieLeftTimer = state.alfieRightTimer = 0
  }

  setSecureInput(secure: boolean) {
    if (secure) this.reset()
    this.state.passwordFieldFocused = secure
  }

  step(skin: KurocatSkin, mode: TypingMode, now: number, elapsed: number, mouseMoving: boolean) {
    const { state, renderer } = this
    const mouseBusy = mouseMoving || this.mouse.size > 0
    const tapping = now < this.leftUntil || now < this.rightUntil
    if (now >= this.leftUntil) {
      state.leftPawActive = mouseBusy
      state.leftPaw = mouseBusy
        ? { x: renderer.MOUSE_BASE.x + state.mouseOffsetX, y: renderer.MOUSE_BASE.y + state.mouseOffsetY - 3 }
        : renderer.LEFT_PAW_REST
    }
    if (now >= this.rightUntil) {
      state.rightPawActive = false
      state.rightPaw = renderer.RIGHT_PAW_REST
    }
    if (!this.active && !state.hindFootActive && !state.tailTypingTarget) return tapping

    // Artwork-based rigs have dedicated tap gestures and different key coordinates.
    const keys: Target[] = []
    const standard = (!skin.renderStyle || skin.renderStyle === 'standard' || skin.renderStyle === 'dazed')
      && skin.typingStyle !== 'douni'
    for (const cap of this.held.values()) {
      state.keyGlow[cap.id] = 1
      if (standard) keys.push(renderer.screenQuadPoint(1 - cap.xUnits - cap.widthUnits / 2, 1 - (cap.row + 0.5) / 5, !state.levelKeyboard))
    }
    const { left, right, foot, tail } = assign(keys, mode, mouseBusy)
    if (left) {
      state.leftPaw = left
      state.leftPawActive = true
    }
    if (right) {
      state.rightPaw = right
      state.rightPawActive = true
    }

    const blend = 1 - Math.exp(-24 * elapsed)
    state.hindFootActive += (Number(!!foot) - state.hindFootActive) * blend
    if (!foot && state.hindFootActive < 0.01) state.hindFootActive = 0
    const goal = foot ?? renderer.HIND_FOOT_REST
    state.hindFoot = {
      x: state.hindFoot.x + (goal.x - state.hindFoot.x) * blend,
      y: state.hindFoot.y + (goal.y - state.hindFoot.y) * blend,
    }
    state.tailTypingTarget = Number(!!tail)
    if (tail) state.tailTipGoal = { x: tail.x, y: tail.y - 3 * (1 + Math.sin(state.time * 18)) }
    return tapping || this.active
  }
}
