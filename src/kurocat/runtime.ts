interface SkinColor { r: number, g: number, b: number, a: number }

export interface KurocatSkin {
  palette: Record<'body' | 'tail' | 'legs' | 'paws' | 'whiskers' | 'bodyShade' | 'points' | 'pointsMid' | 'outline', SkinColor | null>
  shape: { tailThickness: number }
  colorpoint: boolean
  name: string
  renderStyle?: string
  typingStyle?: string
  decorations?: { png?: string }[]
  partTextures?: Record<string, string>
}

export interface KurocatKeycap {
  id: string
  row: number
  xUnits: number
  widthUnits: number
}

interface Point {
  x: number
  y: number
}

export type KurocatZone = 'head' | 'body' | 'keyboard' | 'mouse' | 'none'

export interface KurocatState {
  time: number
  headYaw: number
  headPitch: number
  headTilt: number
  bodyShiftX: number
  bodyTilt: number
  bodySquash: number
  petHead: number
  petBody: number
  eyeGazeX: number
  eyeGazeY: number
  angerIntensity: number
  dizzyIntensity: number
  pupilScale: number
  tailPhase: number
  blinkProgress: number
  passwordFieldFocused?: boolean
  sleepiness: number
  earFold: number
  earTwitch: number
  tailFlickX: number
  tailFlickY: number
  tailCurl: number
  // A per-frame pose, never written back to the live input state.
  startle?: {
    scale: number
    shift: number
    lift: number
    recoilX: number
    eyelid: { drop: number, slant: number }
    pawLift: [number, number]
  }
  headOffsetY: number
  mouseOffsetX: number
  mouseOffsetY: number
  marqueeEnabled: boolean
  levelKeyboard: boolean
  showKeyLegends: boolean
  showKeyBadges: boolean
  showMouseBadges: boolean
  allowAnger: boolean
  horizontalFlip: boolean
  musicHeadphones: boolean
  dragSwingTarget: number
  dragSwingYTarget: number
  scruffDrag: number
  leftPaw: Point
  rightPaw: Point
  leftPawActive: boolean
  rightPawActive: boolean
  hindFoot: Point
  hindFootActive: number
  tailStroke?: Point & { reach: number, lift: number }
  tailTypingTarget: number
  tailTyping: number
  tailTypingVel: number
  tailTip: Point
  tailTipGoal: Point
  floatingBadges: unknown[]
  _recentKeyTimes?: number[]
  kbSparkTimer: number
  douniSlapTimer: number
  alfieLeftTimer: number
  alfieRightTimer: number
  keyGlow: Record<string, number>
}

export type KeyboardColors = Record<'mouseBody' | 'mouseBorder' | 'wheel' | 'base' | 'deck' | 'key' | 'keyBorder' | 'accent', string> & { darkText?: boolean }

export interface SceneOptions { kbTheme: string, whiteOutline?: boolean }

interface KurocatRenderer {
  SEAT_ANCHOR: Point
  getBuild: (skin: KurocatSkin) => { tailWidth: number, crownBaseY: number }
  projectHead3D: (x: number, y: number, z: number, yaw: number, pitch: number) => Point
  tailCurve: (x: number, y: number, state: KurocatState, skin: KurocatSkin) => { root: Point, c1: Point, c2: Point, tip: Point }
  drawEar3D: (ctx: CanvasRenderingContext2D, left: boolean, yaw: number, pitch: number, fold: number, twitch: number, skin: KurocatSkin, outline: boolean) => void
  drawEye3D: (ctx: CanvasRenderingContext2D, left: boolean, yaw: number, pitch: number, state: KurocatState, eye: string, skin: KurocatSkin) => void
  drawMouse: (ctx: CanvasRenderingContext2D, state: KurocatState, keyboard: string) => void
  drawKeyboard: (ctx: CanvasRenderingContext2D, state: KurocatState, keyboard: string, eye: string) => void
  drawFloatingBadges: (ctx: CanvasRenderingContext2D, state: KurocatState) => void
  LEFT_PAW_REST: Point
  RIGHT_PAW_REST: Point
  HIND_FOOT_REST: Point
  screenQuadPoint: (u: number, v: number, angled: boolean) => Point
  MOUSE_BASE: Point
  createDefaultState: () => KurocatState
  mapKeyboardEventToCap: (event: Pick<KeyboardEvent, 'code'>) => KurocatKeycap
  triggerKeyTap: (state: KurocatState, skin: KurocatSkin, cap: KurocatKeycap, feedbackOnly?: boolean) => void
  triggerMouseClick: (state: KurocatState, skin: KurocatSkin, isRight: boolean, feedbackOnly?: boolean) => void
  hitTestCat: (point: Point, skin: KurocatSkin, state: KurocatState) => KurocatZone
  stepPhysicsExtras: (state: KurocatState, skin: KurocatSkin, pose: 'idle' | 'typing' | 'drag', dt: number) => void
  drawScene: (context: CanvasRenderingContext2D, skin: KurocatSkin, state: KurocatState, options?: SceneOptions) => void
  registerKeyboardTheme: (id: string, colors: KeyboardColors) => void
  getKeyboardThemeColors: (id: string) => KeyboardColors
  drawKeyboardCardPreview: (context: CanvasRenderingContext2D, colors: KeyboardColors) => void
  preloadDecorations: (decorations: KurocatSkin['decorations']) => void
  preloadPartTextures: (skin: KurocatSkin) => void
  preloadSpecialAssets: (style: string, onLoad?: () => void) => void
}

interface KurocatSpec {
  rgbaToCss: (color: SkinColor | null, alpha?: number) => string
  compareVersions: (left: string, right: string) => number
  requiredAppVersion: (raw: unknown) => { version: string }
  validateRawSkin: (raw: unknown) => { ok: boolean, error?: string }
  resolveSkin: (raw: unknown) => KurocatSkin
}

export interface KurocatRuntime {
  spec: KurocatSpec
  renderer: KurocatRenderer
}

let loading: Promise<KurocatRuntime> | undefined

function loadScript(filename: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = `${import.meta.env.BASE_URL}vendor/kurocat/${filename}`
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`Could not load KuroCat ${filename}`))
    document.head.append(script)
  })
}

export function loadKurocat() {
  loading ??= (async () => {
    await loadScript('spec.js')
    await loadScript('renderer.js')
    const { KuroSpec: spec, KuroRenderer: renderer } = window as Window & {
      KuroSpec?: KurocatSpec
      KuroRenderer?: KurocatRenderer
    }
    if (!spec || !renderer) throw new Error('KuroCat runtime did not initialize')
    return { spec, renderer }
  })()
  return loading
}
