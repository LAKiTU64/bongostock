import type { KurocatKeycap, KurocatRuntime, KurocatSkin, KurocatState } from './runtime'

import { kurocatKeyCode } from './input'
import { SmartTail } from './smartTail'

type Renderer = KurocatRuntime['renderer']
type Limb = 'left' | 'right' | 'foot' | 'tail'
interface HeldKey { cap: KurocatKeycap, limb?: Limb }

const shortcutKey = /^(?:Control|Alt|Meta)/

function standardRig(skin: KurocatSkin) {
  return (!skin.renderStyle || skin.renderStyle === 'standard' || skin.renderStyle === 'dazed')
    && skin.typingStyle !== 'douni'
}

export class PetTyping {
  private readonly held = new Map<string, HeldKey>()
  private readonly mouse = new Set<string>()
  private readonly tail = new SmartTail()
  private leftUntil = 0
  private rightUntil = 0

  constructor(private readonly renderer: Renderer, private readonly state: KurocatState, private smartTail = true) {}

  get active() {
    return this.held.size > 0 || !!this.state.tailStroke
  }

  setSmartTail(enabled: boolean) {
    if (enabled === this.smartTail) return
    this.smartTail = enabled
    this.tail.reset()
    this.clearTailPose()
    for (const key of this.held.values()) {
      if (key.limb === 'tail') key.limb = undefined
    }
  }

  // Keyboard coordinates stay in the cat's unmirrored space. Recompute them
  // for a held key if the user changes the keyboard angle.
  private point(cap: KurocatKeycap) {
    return this.renderer.screenQuadPoint(1 - cap.xUnits - cap.widthUnits / 2, 1 - (cap.row + 0.5) / 5, !this.state.levelKeyboard)
  }

  private assign(code: string, cap: KurocatKeycap, now: number, mouseMoving: boolean): Limb | undefined {
    let leftBusy = mouseMoving || this.mouse.size > 0
    let rightBusy = false
    let footBusy = false
    let shortcut = shortcutKey.test(code)
    for (const [held, key] of this.held) {
      if (key.limb === 'left') leftBusy = true
      if (key.limb === 'right') rightBusy = true
      if (key.limb === 'foot') footBusy = true
      if (shortcutKey.test(held)) shortcut = true
    }
    const flourish = this.smartTail && this.tail.wantsEnter(code, now, shortcut)
    const modifiedEnter = shortcut && (code === 'Enter' || code === 'NumpadEnter')
    if (this.smartTail && !modifiedEnter && (flourish || (leftBusy && rightBusy))
      && this.tail.tryStrike(cap, now, flourish)) {
      return 'tail'
    }
    if (!leftBusy && (rightBusy || this.point(cap).x < 188)) return 'left'
    if (!rightBusy) return 'right'
    if (!footBusy) return 'foot'
    // More keys than available limbs: keep the key lit without stealing a paw.
    return undefined
  }

  press(kind: 'KeyboardPress' | 'MousePress', key: string, skin: KurocatSkin, now: number, options: { mouseMoving?: boolean, feedbackOnly?: boolean } = {}) {
    const { state, renderer } = this
    if (kind === 'MousePress') {
      if (key !== 'Left' && key !== 'Right') return
      this.mouse.add(key)
      renderer.triggerMouseClick(state, skin, key === 'Right', options.feedbackOnly)
      if (!options.feedbackOnly) this.leftUntil = now + 175
      return
    }
    if (state.passwordFieldFocused) return
    const code = kurocatKeyCode(key)
    if (!code || this.held.has(code)) return
    const cap = renderer.mapKeyboardEventToCap({ code })
    const standard = standardRig(skin)
    const limb = standard && !options.feedbackOnly ? this.assign(code, cap, now, !!options.mouseMoving) : undefined
    this.held.set(code, { cap, limb })
    // Artwork-based rigs keep their own gestures. On standard skins emit the
    // badge/glow once, without the renderer also moving a default paw.
    renderer.triggerKeyTap(state, skin, cap, standard || options.feedbackOnly)
    if (limb === 'left' || limb === 'right') {
      this.movePaw(limb, cap)
      if (limb === 'left') this.leftUntil = now + 135
      else this.rightUntil = now + 135
    }
  }

  private movePaw(limb: 'left' | 'right', cap: KurocatKeycap) {
    if (limb === 'left') {
      this.state.leftPaw = this.point(cap)
      this.state.leftPawActive = true
    } else {
      this.state.rightPaw = this.point(cap)
      this.state.rightPawActive = true
    }
  }

  release(kind: 'KeyboardRelease' | 'MouseRelease', key: string, now: number) {
    if (kind === 'MouseRelease') {
      this.mouse.delete(key)
      return
    }
    const code = kurocatKeyCode(key)
    if (!code) return
    if (this.held.get(code)?.limb === 'tail') this.tail.release(now)
    this.held.delete(code)
  }

  private clearTailPose() {
    const { state } = this
    state.tailStroke = undefined
    state.tailTypingTarget = state.tailTyping = state.tailTypingVel = 0
    state.tailTip = state.tailTipGoal = { x: 256, y: 248 }
  }

  // Preserve physical holds for repeat filtering and key glow during a hiss.
  // Discard their gestures instead of replaying them when the cat sits down.
  cancelGestures() {
    for (const key of this.held.values()) key.limb = undefined
    this.tail.reset()
    this.clearTailPose()
    this.leftUntil = this.rightUntil = 0
    const { state, renderer } = this
    state.leftPaw = renderer.LEFT_PAW_REST
    state.rightPaw = renderer.RIGHT_PAW_REST
    state.leftPawActive = state.rightPawActive = false
    state.hindFootActive = 0
    state.hindFoot = renderer.HIND_FOOT_REST
    state.kbSparkTimer = state.douniSlapTimer = 0
    state.alfieLeftTimer = state.alfieRightTimer = 0
  }

  reset() {
    this.held.clear()
    this.mouse.clear()
    this.cancelGestures()
    this.state.keyGlow = {}
    this.state.floatingBadges = []
    this.state._recentKeyTimes = []
  }

  setSecureInput(secure: boolean) {
    if (secure) this.reset()
    this.state.passwordFieldFocused = secure
  }

  step(now: number, elapsed: number, holdingMouse: boolean, allowMotion = true) {
    const { state, renderer } = this
    const mouseBusy = allowMotion && (holdingMouse || this.mouse.size > 0)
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

    let foot: KurocatKeycap | undefined
    for (const { cap, limb } of this.held.values()) {
      state.keyGlow[cap.id] = 1
      if (limb === 'left' || limb === 'right') this.movePaw(limb, cap)
      else if (limb === 'foot') foot = cap
    }
    const stroke = this.tail.sample(now)
    if (stroke) {
      state.tailStroke = { ...this.point(stroke.cap), reach: stroke.reach, lift: stroke.lift }
    } else if (state.tailStroke) {
      this.clearTailPose()
    }
    if (foot || state.hindFootActive) {
      const blend = 1 - Math.exp(-24 * elapsed)
      state.hindFootActive += (Number(!!foot) - state.hindFootActive) * blend
      if (!foot && state.hindFootActive < 0.01) state.hindFootActive = 0
      const goal = foot ? this.point(foot) : renderer.HIND_FOOT_REST
      state.hindFoot = {
        x: state.hindFoot.x + (goal.x - state.hindFoot.x) * blend,
        y: state.hindFoot.y + (goal.y - state.hindFoot.y) * blend,
      }
    }
    return now < this.leftUntil || now < this.rightUntil || this.active
  }
}
