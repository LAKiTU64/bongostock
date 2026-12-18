<script setup lang="ts">
import { error as logError } from '@tauri-apps/plugin-log'
import { computed, onMounted, onUnmounted, ref, shallowReactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { KeyboardSkinEntry } from '@/kurocat/catalog'
import type { KurocatRuntime, KurocatSkin, KurocatState, KurocatZone } from '@/kurocat/runtime'
import type { PetEffects, PetFrameRate } from '@/stores/cat'
import type { CounterColors } from '@/utils/widgetColors'
import type { Point, Rect } from '@/utils/windowGeometry'

import { PetBehavior } from '@/kurocat/behavior'
import { createHissRenderer, HISS_SECONDS } from '@/kurocat/hiss'
import { loadKurocat } from '@/kurocat/runtime'
import siamese from '@/kurocat/siamese.kurocat?raw'
import { PetTyping } from '@/kurocat/typing'
import { contrastingInk, resolveCounterColors } from '@/utils/widgetColors'

const props = defineProps<{
  countLabel: string
  counterColors?: CounterColors
  frameRate: PetFrameRate
  skin: KurocatSkin
  keyboard: KeyboardSkinEntry
  keyboardMarquee: boolean
  secureInput: boolean
  smartTail: boolean
  effects?: PetEffects
  musicHeadphones?: boolean
  chime?: string
  unread?: boolean
  visible: boolean
  pixelRatio: number
}>()
const emit = defineEmits<{ togglePanel: [] }>()
const { t } = useI18n()
const counterStyle = computed(() => {
  const { background, foreground } = resolveCounterColors(props.counterColors, props.keyboard.colors.base)
  return {
    'backgroundColor': background,
    'color': foreground,
    '--unread-color': contrastingInk(background) === '#ffffff' ? '#ffc65e' : '#804600',
  }
})

const canvas = ref<HTMLCanvasElement>()
const counter = ref<HTMLButtonElement>()
let hitProbe: CanvasRenderingContext2D | null = null
const behavior = shallowReactive(new PetBehavior())
const dragging = computed(() => behavior.dragging)
const sleepAfterMs = 24_000
const mouseMoveThreshold = 4
const pointerMoveWindowMs = 140
let runtime: KurocatRuntime | undefined
let state: KurocatState | undefined
let context: CanvasRenderingContext2D | null = null
let resizeObserver: ResizeObserver | undefined
let animationFrame: number | undefined
let nextFrameAt = 0
let lastFrameAt = 0
let lastActivityAt = performance.now()
let keyboard: PetTyping | undefined
let yaw = 0
let pitch = 0
let pointer: Point | undefined
let lastPointerAt = -Infinity
let mouseMotionAnchor: Point | undefined
let lastMouseMotionAt = -Infinity
let mouseTargetX = 0
let mouseTargetY = 0
let petZone: 'head' | 'body' = 'head'
let disposed = false
let drawHiss: ReturnType<typeof createHissRenderer> | undefined

function playMonitorAlert() {
  const now = performance.now()
  if (!runtime || !context || disposed) return false
  // A live notification overlapping a preview is covered by the same encounter.
  if (behavior.alerting) return true
  if (!behavior.startAlert(now)) return false
  drawHiss ??= createHissRenderer(runtime, runtime.spec.resolveSkin(JSON.parse(siamese)))
  keyboard?.cancelGestures()
  lastActivityAt = now
  scheduleFrame()
  return true
}

function stopMonitorAlert() {
  behavior.stopAlert()
}

function cancelFrame() {
  if (animationFrame !== undefined) window.cancelAnimationFrame(animationFrame)
  animationFrame = undefined
}

function scheduleFrame() {
  if (!props.visible || document.hidden || disposed) {
    cancelFrame()
    lastFrameAt = 0
    nextFrameAt = 0
    return
  }

  if (!runtime || !context || !state || animationFrame !== undefined) return
  animationFrame = window.requestAnimationFrame(drawFrame)
}

function drawFrame(frameTime: number) {
  animationFrame = undefined
  if (!runtime || !context || !state || !props.visible || document.hidden) return

  const now = performance.now()
  const isDragging = dragging.value
  const idleTime = isDragging ? 0 : now - lastActivityAt
  if (props.frameRate !== 'unlimited') {
    if (frameTime + 0.5 < nextFrameAt) {
      scheduleFrame()
      return
    }
    const interval = 1000 / Number(props.frameRate)
    nextFrameAt = nextFrameAt && nextFrameAt > frameTime - interval ? nextFrameAt + interval : frameTime + interval
  }
  const elapsed = lastFrameAt ? Math.min((now - lastFrameAt) / 1000, 0.22) : 0
  lastFrameAt = now
  const seconds = behavior.alertSeconds(now, HISS_SECONDS)
  const sleeping = !behavior.alerting && idleTime >= sleepAfterMs && !props.musicHeadphones && !keyboard?.active && !props.secureInput
  const petting = props.effects?.petting !== false && behavior.isPetting(now)
  const mouseMoving = now - lastMouseMotionAt < pointerMoveWindowMs
  const holdingMouse = !petting && now - lastMouseMotionAt < 750
  const blend = 1 - Math.exp(-9 * elapsed)
  const mouseBlend = 1 - Math.exp(-15 * elapsed)

  state.time += elapsed
  state.tailPhase += elapsed * (sleeping ? 0.6 : 2.2)
  state.headYaw += ((sleeping || isDragging ? 0 : yaw) - state.headYaw) * blend
  state.headPitch += ((sleeping ? 0.35 : isDragging ? 0 : pitch) - state.headPitch) * blend
  state.headTilt = state.headYaw * 0.06
  state.bodyTilt = state.headYaw * 0.04
  state.eyeGazeX = state.headYaw
  state.eyeGazeY = state.headPitch
  state.sleepiness += (Number(sleeping) - state.sleepiness) * blend
  state.petHead += (Number(petting && petZone === 'head') - state.petHead) * blend
  state.petBody += (Number(petting && petZone === 'body') - state.petBody) * blend
  state.earFold = Math.max(state.sleepiness * 0.32, state.petHead * 0.78, state.petBody * 0.45)
  state.bodySquash = 1 - 0.05 * Math.max(state.petHead, state.petBody)
  state.headOffsetY = state.sleepiness * 6 + state.petHead * 3
  state.mouseOffsetX += ((mouseMoving && !isDragging && !petting ? mouseTargetX : 0) - state.mouseOffsetX) * mouseBlend
  state.mouseOffsetY += ((mouseMoving && !isDragging && !petting ? mouseTargetY : 0) - state.mouseOffsetY) * mouseBlend
  state.marqueeEnabled = props.keyboardMarquee
  state.horizontalFlip = props.effects?.horizontalFlip === true
  state.levelKeyboard = props.effects?.levelKeyboard !== false
  state.showKeyLegends = props.effects?.keyLegends !== false
  state.showKeyBadges = props.effects?.keyBadges !== false
  state.showMouseBadges = props.effects?.mouseBadges !== false
  state.allowAnger = props.effects?.anger !== false && behavior.canMoveLimbs && !props.secureInput
  state.musicHeadphones = props.musicHeadphones === true && !sleeping && !isDragging
  const blink = state.time % 4.4
  state.blinkProgress = props.secureInput
    ? 1
    : state.time > 4.4 && !sleeping && blink < 0.25
      ? 1 - Math.abs(blink / 0.125 - 1)
      : 0

  for (const key in state.keyGlow) {
    const opacity = state.keyGlow[key] - elapsed * 3.8
    if (opacity > 0) state.keyGlow[key] = opacity
    else delete state.keyGlow[key]
  }

  const typing = keyboard?.step(now, elapsed, holdingMouse, behavior.canMoveLimbs)
  runtime.renderer.stepPhysicsExtras(state, props.skin, isDragging && props.effects?.dragAnimation !== false ? 'drag' : typing ? 'typing' : 'idle', Math.min(elapsed, 0.045))
  if (props.secureInput) state.dizzyIntensity = 0
  context.save()
  const { width, height } = context.canvas
  if (state.horizontalFlip) {
    context.translate(width, 0)
    context.scale(-1, 1)
  }
  const lift = Math.min(1, state.scruffDrag)
  if (lift > 0.005) {
    // Leave room for the keyboard to swing without resizing the native window.
    const padding = lift * 0.085
    context.clearRect(0, 0, width, height)
    context.translate(width * padding, height * padding)
    context.scale(1 - 2 * padding, 1 - 2 * padding)
  }
  const options = { kbTheme: props.keyboard.id, whiteOutline: props.effects?.whiteOutline }
  if (drawHiss && seconds !== undefined) {
    drawHiss(context, seconds, props.skin, state, options)
  } else {
    runtime.renderer.drawScene(context, props.skin, state, options)
  }
  context.restore()

  scheduleFrame()
}

function resize() {
  const element = canvas.value
  if (!element || element.clientWidth === 0 || element.clientHeight === 0) return
  const width = Math.max(1, Math.round(element.clientWidth * props.pixelRatio))
  const height = Math.max(1, Math.round(element.clientHeight * props.pixelRatio))
  if (element.width === width && element.height === height) return

  element.width = width
  element.height = height
  scheduleFrame()
}

function targetAt(clientX: number, clientY: number): KurocatZone | 'counter' {
  const element = canvas.value
  if (!element || !runtime || !state || dragging.value) return 'none'
  if (counter.value?.contains(document.elementFromPoint(clientX, clientY))) return 'counter'

  const bounds = element.getBoundingClientRect()
  if (!bounds.width || !bounds.height || clientX < bounds.left || clientX >= bounds.right
    || clientY < bounds.top || clientY >= bounds.bottom) {
    return 'none'
  }

  const horizontal = (clientX - bounds.left) / bounds.width
  const vertical = (clientY - bounds.top) / bounds.height
  const canvasX = horizontal * 360
  const x = props.effects?.horizontalFlip ? 360 - canvasX : canvasX
  const y = vertical * 320
  let zone = runtime.renderer.hitTestCat({ x, y }, props.skin, state)
  if (zone === 'none' && y < 120 && runtime.renderer.hitTestCat({ x, y: y + 20 }, props.skin, state) === 'head') zone = 'head'
  // The visitor and the recoiling cat can extend beyond the usual hit zones.
  // Only painted pixels in that area should intercept a click.
  const encounter = behavior.alerting && y < 240
  if ((!encounter && zone === 'none') || !hitProbe) return zone

  // Probe just the pointer pixel without putting the animated canvas into readback mode.
  const sampleX = Math.floor(horizontal * element.width)
  const sampleY = Math.floor(vertical * element.height)
  hitProbe.clearRect(0, 0, 1, 1)
  hitProbe.drawImage(element, sampleX, sampleY, 1, 1, 0, 0, 1, 1)
  try {
    if (hitProbe.getImageData(0, 0, 1, 1).data[3]! < 32) return 'none'
    return zone === 'none' ? 'body' : zone
  } catch {
    // A canvas containing a protected texture cannot be read. Keep geometry-based targeting usable.
    hitProbe.canvas.width = 1
    return zone
  }
}

function pet(zone: 'head' | 'body', duration: number) {
  const now = performance.now()
  if (props.effects?.petting === false || !behavior.pet(now, duration)) return
  petZone = zone
  lastActivityAt = now
  scheduleFrame()
}

function clamp(value: number, limit: number) {
  return Math.max(-limit, Math.min(limit, value))
}

function movePointer(point: Point, window: Rect) {
  const now = performance.now()
  const gap = now - lastPointerAt
  const previous = pointer ?? point
  const anchor = gap < pointerMoveWindowMs ? mouseMotionAnchor ?? previous : previous
  const movingMouse = !dragging.value && Math.hypot(point.x - anchor.x, point.y - anchor.y) >= mouseMoveThreshold
  // Measure displacement so back-and-forth jitter does not add up.
  mouseMotionAnchor = movingMouse || dragging.value ? point : anchor
  if (movingMouse) lastMouseMotionAt = now

  const horizontal = props.effects?.horizontalFlip ? -1 : 1
  yaw = horizontal * Math.tanh((point.x - window.x - window.width * 0.5) / Math.max(220, window.width))
  pitch = Math.tanh((point.y - window.y - window.height * 0.42) / Math.max(180, window.height)) * 0.85
  if (gap < pointerMoveWindowMs) {
    const dx = horizontal * (point.x - previous.x)
    const dy = point.y - previous.y
    if (movingMouse) {
      const elapsed = Math.max(8, gap) / 1000
      mouseTargetX = clamp(dx / elapsed * 0.0045, 5.5)
      mouseTargetY = clamp(dy / elapsed * 0.0045, 4.5)
    }
    if (dragging.value && state) {
      state.dragSwingTarget = clamp(state.dragSwingTarget * 0.65 - dx * 0.04, 0.95)
      state.dragSwingYTarget = clamp(state.dragSwingYTarget * 0.65 - dy * 0.035, 0.78)
    }
  } else {
    mouseTargetX = 0
    mouseTargetY = 0
  }
  pointer = point
  lastPointerAt = now
  lastActivityAt = now
  scheduleFrame()
}

function press(kind: 'KeyboardPress' | 'MousePress', key: string) {
  if (!keyboard || !behavior.acceptsInput) return
  const now = performance.now()
  lastActivityAt = now
  // The paw rests on the mouse longer than the actual movement. A resting
  // paw is free to type; only recent motion or a held button reserves it.
  keyboard.press(kind, key, props.skin, now, {
    mouseMoving: now - lastMouseMotionAt < pointerMoveWindowMs && !behavior.isPetting(now),
    feedbackOnly: !behavior.canMoveLimbs,
  })
  scheduleFrame()
}

function release(kind: 'KeyboardRelease' | 'MouseRelease', key: string) {
  keyboard?.release(kind, key, performance.now())
}

function startDrag() {
  behavior.startDrag()
  lastMouseMotionAt = -Infinity
  keyboard?.reset()
  scheduleFrame()
}

function endDrag() {
  if (!dragging.value) return

  behavior.endDrag()
  lastActivityAt = performance.now()
  scheduleFrame()
}

defineExpose({ playMonitorAlert, stopMonitorAlert, movePointer, press, release, startDrag, endDrag, targetAt, pet })

function onVisibilityChange() {
  const visible = props.visible && !document.hidden
  behavior.setEnvironment(visible, props.secureInput)
  if (!visible) {
    lastMouseMotionAt = -Infinity
    keyboard?.reset()
  }
  scheduleFrame()
}

function prepareAppearance() {
  const renderer = runtime?.renderer
  if (!renderer) return
  renderer.registerKeyboardTheme(props.keyboard.id, props.keyboard.colors)
  renderer.preloadDecorations(props.skin.decorations)
  renderer.preloadPartTextures(props.skin)
  if (props.skin.renderStyle) renderer.preloadSpecialAssets(props.skin.renderStyle)
  scheduleFrame()
}

watch(() => [props.keyboard, props.skin], prepareAppearance)
watch(() => props.skin, () => {
  behavior.clearTransient()
  keyboard?.reset()
})
watch(() => props.secureInput, (secure) => {
  behavior.setEnvironment(props.visible && !document.hidden, secure)
  keyboard?.setSecureInput(secure)
  lastActivityAt = performance.now()
  scheduleFrame()
}, { flush: 'sync' })
watch(() => props.frameRate, () => {
  nextFrameAt = 0
})
watch(() => props.visible, onVisibilityChange, { immediate: true, flush: 'sync' })
watch(() => props.smartTail, enabled => keyboard?.setSmartTail(enabled), { flush: 'sync' })
watch(() => props.chime, chime => behavior.announce(chime ?? ''), { immediate: true })
watch(() => props.pixelRatio, resize, { flush: 'post' })

onMounted(async () => {
  const element = canvas.value
  if (!element) return
  try {
    const loaded = await loadKurocat()
    if (disposed) return
    context = element.getContext('2d')
    if (!context) throw new Error('Canvas 2D is unavailable')
    const probe = document.createElement('canvas')
    probe.width = probe.height = 1
    hitProbe = probe.getContext('2d', { willReadFrequently: true })
    runtime = loaded
    state = runtime.renderer.createDefaultState()
    keyboard = new PetTyping(runtime.renderer, state, props.smartTail)
    keyboard.setSecureInput(props.secureInput)
    prepareAppearance()
    behavior.setEnvironment(props.visible && !document.hidden, props.secureInput)
    resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(element)
    document.addEventListener('visibilitychange', onVisibilityChange)
    resize()
    scheduleFrame()
  } catch (error) {
    void logError(`[skin] Failed to start KuroCat renderer: ${String(error)}`)
  }
})

onUnmounted(() => {
  disposed = true
  cancelFrame()
  resizeObserver?.disconnect()
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
</script>

<template>
  <output
    v-if="behavior.chime"
    class="hourly-chime"
  >{{ behavior.chime }}</output>
  <canvas
    ref="canvas"
    aria-hidden="true"
    class="kurocat-scene"
  />
  <button
    ref="counter"
    :aria-label="t('pet.counter', { count: countLabel })"
    class="pet-counter"
    :class="{
      'has-unread': unread,
      'is-dragging': dragging,
      'is-flipped': effects?.horizontalFlip,
      'is-tilted': effects?.levelKeyboard === false,
    }"
    :disabled="dragging"
    :style="counterStyle"
    type="button"
    @click.stop="emit('togglePanel')"
    @pointerdown.stop
  >
    {{ countLabel }}
  </button>
</template>

<style scoped>
.kurocat-scene {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.pet-counter {
  --counter-rotation: 0deg;
  --unread-dot: 0px;

  /* Match the painted right edge of the keyboard, including the rounded rim. */
  position: absolute;
  top: 91.1%;
  right: 19.4%;
  display: block;
  box-sizing: border-box;
  /* Extend left by the dot and its gap, even when the digit count is short. */
  min-width: calc(22px * var(--pet-scale, 1) + 2 * var(--unread-dot));
  padding: calc(1.7px * var(--pet-scale, 1)) calc(4.2px * var(--pet-scale, 1));
  transform: translate(-1px, -2px) rotate(var(--counter-rotation));
  transform-origin: top right;
  border: 0;
  border-radius: 0 0 calc(3px * var(--pet-scale, 1)) calc(3px * var(--pet-scale, 1));
  font-family: 'SFMono-Regular', Menlo, Monaco, 'Cascadia Mono', Consolas, 'Liberation Mono', monospace;
  font-size: calc(var(--counter-font-size, 13px) * 0.67);
  font-weight: 600;
  line-height: 1.15;
  text-align: center;
  white-space: nowrap;
  cursor: pointer;
  transition: opacity 100ms ease 160ms;
}

.pet-counter.has-unread {
  --unread-dot: 0.44em;
}

.pet-counter.has-unread::before {
  display: inline-block;
  width: var(--unread-dot);
  height: var(--unread-dot);
  margin-right: var(--unread-dot);
  /* Center on the digits above their baseline, not on the button box. */
  vertical-align: 0.14em;
  background: var(--unread-color);
  border-radius: 50%;
  content: '';
}

.pet-counter.is-flipped {
  right: 27.6%;
}

.pet-counter.is-tilted {
  --counter-rotation: 3.15deg;

  top: 92.5%;
  right: 19.6%;
}

.pet-counter.is-flipped.is-tilted {
  --counter-rotation: -3.15deg;

  top: 89.8%;
  right: 27.6%;
}

.pet-counter:focus-visible {
  box-shadow: inset 0 0 0 1px currentColor;
}

.hourly-chime {
  position: absolute;
  z-index: 1;
  top: 4%;
  left: 7%;
  padding: calc(4px * var(--pet-scale, 1)) calc(8px * var(--pet-scale, 1));
  border: 1px solid #c9c3bb;
  border-radius: calc(6px * var(--pet-scale, 1));
  border-bottom-right-radius: 0;
  background: #fffaf3;
  color: #443f3c;
  font-family: 'SFMono-Regular', Menlo, Monaco, 'Cascadia Mono', Consolas, 'Liberation Mono', monospace;
  font-size: var(--counter-font-size, 13px);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
  pointer-events: none;
}

.pet-counter.is-dragging {
  opacity: 0;
  pointer-events: none;
  transition-delay: 0ms;
}
</style>
