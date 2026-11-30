<script setup lang="ts">
import { error as logError } from '@tauri-apps/plugin-log'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { KeyboardSkinEntry } from '@/kurocat/catalog'
import type { KurocatRuntime, KurocatSkin, KurocatState, KurocatZone } from '@/kurocat/runtime'
import type { PetFrameRate } from '@/stores/cat'
import type { Point, Rect } from '@/utils/windowGeometry'

import { kurocatKeyCode } from '@/kurocat/input'
import { loadKurocat } from '@/kurocat/runtime'

const props = defineProps<{
  countLabel: string
  frameRate: PetFrameRate
  skin: KurocatSkin
  keyboard: KeyboardSkinEntry
  keyboardMarquee: boolean
  visible: boolean
  pixelRatio: number
}>()
const emit = defineEmits<{ togglePanel: [] }>()
const { t } = useI18n()

const canvas = ref<HTMLCanvasElement>()
const dragging = ref(false)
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
let leftPawUntil = 0
let rightPawUntil = 0
let yaw = 0
let pitch = 0
let pointer: Point | undefined
let lastPointerAt = -Infinity
let mouseMotionAnchor: Point | undefined
let lastMouseMotionAt = -Infinity
let mouseTargetX = 0
let mouseTargetY = 0
let petZone: 'head' | 'body' = 'head'
let petUntil = 0
let disposed = false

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
  const sleeping = idleTime >= sleepAfterMs
  const typing = now < leftPawUntil || now < rightPawUntil
  const petting = !isDragging && now < petUntil
  const mouseMoving = now - lastMouseMotionAt < pointerMoveWindowMs
  const holdingMouse = !isDragging && !petting && now - lastMouseMotionAt < 750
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
  const blink = state.time % 4.4
  state.blinkProgress = state.time > 4.4 && !sleeping && blink < 0.25
    ? 1 - Math.abs(blink / 0.125 - 1)
    : 0

  if (now >= leftPawUntil) {
    state.leftPawActive = holdingMouse
    state.leftPaw = holdingMouse
      ? { x: runtime.renderer.MOUSE_BASE.x + state.mouseOffsetX, y: runtime.renderer.MOUSE_BASE.y + state.mouseOffsetY - 3 }
      : runtime.renderer.LEFT_PAW_REST
  }
  if (now >= rightPawUntil) {
    state.rightPawActive = false
    state.rightPaw = runtime.renderer.RIGHT_PAW_REST
  }
  for (const key in state.keyGlow) {
    const opacity = state.keyGlow[key] - elapsed * 3.8
    if (opacity > 0) state.keyGlow[key] = opacity
    else delete state.keyGlow[key]
  }

  runtime.renderer.stepPhysicsExtras(state, props.skin, isDragging ? 'drag' : typing ? 'typing' : 'idle', Math.min(elapsed, 0.045))
  context.save()
  const lift = Math.min(1, state.scruffDrag)
  if (lift > 0.005) {
    // Leave room for the keyboard to swing without resizing the native window.
    const { width, height } = context.canvas
    const padding = lift * 0.085
    context.clearRect(0, 0, width, height)
    context.translate(width * padding, height * padding)
    context.scale(1 - 2 * padding, 1 - 2 * padding)
  }
  runtime.renderer.drawScene(context, props.skin, state, { kbTheme: props.keyboard.id })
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

function zoneAt(clientX: number, clientY: number): KurocatZone {
  if (!canvas.value || !runtime || !state || dragging.value) return 'none'
  const bounds = canvas.value.getBoundingClientRect()
  if (!bounds.width || !bounds.height) return 'none'
  const x = (clientX - bounds.left) * 360 / bounds.width
  const y = (clientY - bounds.top) * 320 / bounds.height
  const zone = runtime.renderer.hitTestCat({ x, y }, props.skin, state)
  if (zone === 'none' && y < 120 && runtime.renderer.hitTestCat({ x, y: y + 20 }, props.skin, state) === 'head') return 'head'
  return zone
}

function pet(zone: 'head' | 'body', duration: number) {
  const now = performance.now()
  petZone = zone
  petUntil = Math.max(petUntil, now + duration)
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

  yaw = Math.tanh((point.x - window.x - window.width * 0.5) / Math.max(220, window.width))
  pitch = Math.tanh((point.y - window.y - window.height * 0.42) / Math.max(180, window.height)) * 0.85
  if (gap < pointerMoveWindowMs) {
    const dx = point.x - previous.x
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
  if (!runtime || !state || !props.visible || document.hidden) return
  const { renderer } = runtime
  const { skin } = props
  const now = performance.now()
  lastActivityAt = now
  scheduleFrame()

  if (kind === 'KeyboardPress') {
    const code = kurocatKeyCode(key)
    if (!code) return
    const previousLeft = state.leftPaw
    renderer.triggerKeyTap(state, skin, renderer.mapKeyboardEventToCap({ code }))
    if (state.leftPaw !== previousLeft) leftPawUntil = now + 135
    else rightPawUntil = now + 135
  } else {
    if (key !== 'Left' && key !== 'Right') return
    renderer.triggerMouseClick(state, skin, key === 'Right')
    leftPawUntil = now + 175
  }
}

function startDrag() {
  dragging.value = true
  lastMouseMotionAt = -Infinity
  leftPawUntil = 0
  rightPawUntil = 0
  petUntil = 0
  scheduleFrame()
}

function endDrag() {
  if (!dragging.value) return

  dragging.value = false
  lastActivityAt = performance.now()
  scheduleFrame()
}

defineExpose({ movePointer, press, startDrag, endDrag, zoneAt, pet })

function onVisibilityChange() {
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
watch(() => props.frameRate, () => {
  nextFrameAt = 0
})
watch(() => props.visible, onVisibilityChange)
watch(() => props.pixelRatio, resize, { flush: 'post' })

onMounted(async () => {
  const element = canvas.value
  if (!element) return
  try {
    const loaded = await loadKurocat()
    if (disposed) return
    context = element.getContext('2d')
    if (!context) throw new Error('Canvas 2D is unavailable')
    runtime = loaded
    state = runtime.renderer.createDefaultState()
    prepareAppearance()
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
  <canvas
    ref="canvas"
    aria-hidden="true"
    class="kurocat-scene"
  />
  <button
    :aria-label="t('pet.counter', { count: countLabel })"
    class="keyboard-counter"
    :class="{ 'is-dragging': dragging }"
    :disabled="dragging"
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

.keyboard-counter {
  position: absolute;
  bottom: 2.3%;
  left: 55%;
  display: grid;
  box-sizing: border-box;
  min-width: calc(25px * var(--pet-scale, 1));
  height: calc(12.5px * var(--pet-scale, 1));
  padding: 0 calc(5px * var(--pet-scale, 1));
  place-items: center;
  transform: translateX(-50%);
  border: max(0.5px, calc(0.8px * var(--pet-scale, 1))) solid #6e6254;
  border-radius: 999px;
  background: #f5eddf;
  box-shadow: 0 1px 1px rgb(55 44 36 / 18%);
  color: #40362e;
  font-size: calc(var(--counter-font-size, 13px) * 0.76);
  font-variant-numeric: tabular-nums;
  font-weight: 650;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: opacity 100ms ease 160ms;
}

.keyboard-counter.is-dragging {
  opacity: 0;
  pointer-events: none;
  transition-delay: 0ms;
}
</style>
