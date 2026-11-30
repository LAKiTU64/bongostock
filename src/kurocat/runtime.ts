export interface KurocatSkin {
  name: string
  renderStyle?: string
  decorations?: { png?: string }[]
  partTextures?: Record<string, string>
}

export interface KurocatKeycap {
  id: string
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
  bodyTilt: number
  bodySquash: number
  petHead: number
  petBody: number
  eyeGazeX: number
  eyeGazeY: number
  tailPhase: number
  blinkProgress: number
  sleepiness: number
  earFold: number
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
  keyGlow: Record<string, number>
}

export type KeyboardColors = Record<'mouseBody' | 'mouseBorder' | 'wheel' | 'base' | 'deck' | 'key' | 'keyBorder' | 'accent', string> & { darkText?: boolean }

interface KurocatRenderer {
  LEFT_PAW_REST: Point
  RIGHT_PAW_REST: Point
  MOUSE_BASE: Point
  createDefaultState: () => KurocatState
  mapKeyboardEventToCap: (event: Pick<KeyboardEvent, 'code'>) => KurocatKeycap
  triggerKeyTap: (state: KurocatState, skin: KurocatSkin, cap: KurocatKeycap) => void
  triggerMouseClick: (state: KurocatState, skin: KurocatSkin, isRight: boolean) => void
  hitTestCat: (point: Point, skin: KurocatSkin, state: KurocatState) => KurocatZone
  stepPhysicsExtras: (state: KurocatState, skin: KurocatSkin, pose: 'idle' | 'typing' | 'drag', dt: number) => void
  drawScene: (context: CanvasRenderingContext2D, skin: KurocatSkin, state: KurocatState, options?: { kbTheme: string, whiteOutline?: boolean }) => void
  registerKeyboardTheme: (id: string, colors: KeyboardColors) => void
  getKeyboardThemeColors: (id: string) => KeyboardColors
  drawKeyboardCardPreview: (context: CanvasRenderingContext2D, colors: KeyboardColors) => void
  preloadDecorations: (decorations: KurocatSkin['decorations']) => void
  preloadPartTextures: (skin: KurocatSkin) => void
  preloadSpecialAssets: (style: string, onLoad?: () => void) => void
}

interface KurocatSpec {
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
