<script setup lang="ts">
import { LogicalSize } from '@tauri-apps/api/dpi'
import { Menu, PredefinedMenuItem } from '@tauri-apps/api/menu'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

import type { KurocatZone } from '@/kurocat/runtime'

import KuroCatScene from '@/components/KuroCatScene.vue'
import { useAppMenu } from '@/composables/useAppMenu'
import { useAppShortcuts } from '@/composables/useAppShortcuts'
import { useDevice } from '@/composables/useDevice'
import { useMonitor } from '@/composables/useMonitor'
import { usePetEnvironment } from '@/composables/usePetEnvironment'
import { closeStockPanel, hidePetAndClosePanel, toggleStockPanel } from '@/composables/useStockPanel'
import { useTauriListen } from '@/composables/useTauriListen'
import { useTray } from '@/composables/useTray'
import { LISTEN_KEY } from '@/constants'
import { hasUnreadSignal, shouldSignal } from '@/market/monitor'
import { setAlwaysOnTop, setTaskbarVisibility, showWindow } from '@/plugins/window'
import { installWindowRecovery, logWindowError, recoveringWindows } from '@/plugins/windowRecovery'
import { useCatStore } from '@/stores/cat'
import { useGeneralStore } from '@/stores/general.ts'
import { useSkinStore } from '@/stores/skin'
import { compactPetLayout } from '@/utils/petLayout'
import { isMac, isWindows } from '@/utils/platform'
import { ensureWindowOnScreen, windowPositionQueue } from '@/utils/windowPlacement'

const appWindow = getCurrentWebviewWindow()
const catStore = useCatStore()
const kurocatScene = ref<InstanceType<typeof KuroCatScene>>()
const pointerZone = ref<KurocatZone>('none')
const pointerOverPet = ref(true)
const nativePointerSeen = ref(false)
const dragButtonDown = ref(false)
const contextMenuOpen = ref(false)
let lastPointer: { x: number, y: number } | undefined
const zoneCursors: Partial<Record<KurocatZone, string>> = { head: 'grab', body: 'grab', keyboard: 'grab', mouse: 'pointer' }
const { fullscreenHidden, musicHeadphones, chime } = usePetEnvironment()
const hoverHidden = ref(false)
const { startListening, altHeld, secureInput } = useDevice({
  trackPointer: () => catStore.window.visible && !fullscreenHidden.value,
  hoverHidden: (value) => {
    hoverHidden.value = value
  },
  movePointer: (point, frame) => {
    kurocatScene.value?.movePointer(point, frame)
    nativePointerSeen.value = true
    return checkPointer(
      (point.x - frame.x) * globalThis.innerWidth / frame.width,
      (point.y - frame.y) * globalThis.innerHeight / frame.height,
    )
  },
  press: (kind, key) => {
    if (kind === 'MousePress' && key === 'Left' && (pointerZone.value === 'head' || pointerZone.value === 'body')) return
    kurocatScene.value?.press(kind, key)
  },
  release: (kind, key) => kurocatScene.value?.release(kind, key),
  releaseDrag: endPointer,
})
const { getBaseMenu, getExitMenu } = useAppMenu()
useTray()
const discreet = ref(false)
useAppShortcuts(() => {
  discreet.value = true
  kurocatScene.value?.stopMonitorAlert()
})
const monitor = useMonitor(() => catStore.window.visible && !discreet.value, true)
const hasSignal = computed(() => !discreet.value && hasUnreadSignal(monitor.head))
function playMonitorAlert() {
  if (discreet.value || hoverHidden.value || fullscreenHidden.value || !catStore.window.visible) return false
  return kurocatScene.value?.playMonitorAlert() ?? false
}

// Manual playback never changes read state or consumes the notification cooldown.
useTauriListen(LISTEN_KEY.PREVIEW_MONITOR_ALERT, playMonitorAlert)
watch([hasSignal, hoverHidden], ([unread, hidden]) => {
  if (!unread || hidden) kurocatScene.value?.stopMonitorAlert()
})
let lastSignal = -Infinity
let lastPoll = 0
watch(() => monitor.head, (next, previous) => {
  const now = Date.now()
  const continuous = now - lastPoll < 30_000
  lastPoll = now
  if (!continuous || !next || !hasSignal.value || now - lastSignal < 60_000) return
  if (shouldSignal(previous, next, now) && playMonitorAlert()) lastSignal = now
})
function togglePanel() {
  if (discreet.value) {
    lastSignal = Date.now()
    discreet.value = false
  }
  void toggleStockPanel()
}
const generalStore = useGeneralStore()
const skinStore = useSkinStore()
const displayScaleFactor = ref(globalThis.devicePixelRatio)
const selectedCat = computed(() => skinStore.resolveCat(catStore.catSkinId))
const selectedKeyboard = computed(() => skinStore.resolveKeyboard(catStore.keyboardSkinId))
const countFormatter = new Intl.NumberFormat('en-US')
const countLabel = computed(() => countFormatter.format(catStore.interactionCount).replace(/,/g, ' '))
const layout = computed(() => compactPetLayout(catStore.window.scale, isMac ? 1 : displayScaleFactor.value))
const compactPetStyle = computed(() => ({
  '--pet-scale': layout.value.scale,
  '--counter-font-size': `${(isMac ? 13 : 11) * layout.value.scale}px`,
  'left': `${layout.value.left}px`,
  'top': '0px',
  'width': `${layout.value.width}px`,
  'height': `${layout.value.height}px`,
}))
let pointerStart: { x: number, y: number } | undefined
let suppressDragClick = false
let disposed = false
const listeners: (() => void)[] = []
function keepListener(unlisten: () => void) {
  if (disposed) unlisten()
  else listeners.push(unlisten)
  return !disposed
}

const DRAG_THRESHOLD = 5

onMounted(startListening)

onUnmounted(() => {
  disposed = true
  listeners.forEach(unlisten => unlisten())
})

onMounted(async () => {
  if (!keepListener(await installWindowRecovery())) return
  const unlistenScale = await appWindow.onScaleChanged(async ({ payload }) => {
    if (disposed) return
    displayScaleFactor.value = isMac ? payload.scaleFactor : globalThis.devicePixelRatio
    await setCompactWindowSize()
  })
  if (!keepListener(unlistenScale)) return

  keepListener(await appWindow.onFocusChanged(({ payload: focused }) => {
    if (!focused) requestPanelFocusCheck()
  }))
})

watch(() => catStore.window.scale, setCompactWindowSize)

watch(() => catStore.window.visible, async (value) => {
  if (value) {
    if (recoveringWindows.value) return
    showWindow()
    return
  }

  await hidePetAndClosePanel()
})

const ignorePointer = computed(() => fullscreenHidden.value
  || hoverHidden.value
  || (catStore.window.passThrough && !altHeld.value)
  || (nativePointerSeen.value && !pointerOverPet.value && !dragButtonDown.value && !contextMenuOpen.value))
watch([ignorePointer, recoveringWindows], ([ignore, recovering]) => {
  if (recovering) return
  void appWindow.setIgnoreCursorEvents(ignore)
}, { immediate: true })

function checkPointer(x: number, y: number) {
  lastPointer = { x, y }
  const target = kurocatScene.value?.targetAt(x, y) ?? 'none'
  pointerOverPet.value = target !== 'none'
  pointerZone.value = target === 'counter' ? 'none' : target
  return pointerOverPet.value
}

function endPointer() {
  if (!dragButtonDown.value) return
  pointerStart = undefined
  kurocatScene.value?.endDrag()
  if (lastPointer) checkPointer(lastPointer.x, lastPointer.y)
  dragButtonDown.value = false
}

watch(() => catStore.window.alwaysOnTop, setAlwaysOnTop, { immediate: true })

watch(() => generalStore.app.taskbarVisible, setTaskbarVisibility, { immediate: true })

function isPetDragZone(zone: KurocatZone | 'counter' | undefined) {
  return zone === 'head' || zone === 'body' || zone === 'keyboard'
}

function handlePointerDown(event: PointerEvent) {
  if (event.button !== 0) return

  suppressDragClick = false
  const zone = kurocatScene.value?.targetAt(event.clientX, event.clientY)
  pointerStart = isPetDragZone(zone) ? { x: event.screenX, y: event.screenY } : undefined
  dragButtonDown.value = Boolean(pointerStart)
}

function handlePointerMove(event: PointerEvent) {
  if (event.buttons === 0) {
    checkPointer(event.clientX, event.clientY)
    const zone = pointerZone.value
    if (zone === 'head' || zone === 'body') kurocatScene.value?.pet(zone, 220)
  }

  if (!pointerStart || (event.buttons & 1) === 0) return

  const distance = Math.hypot(event.screenX - pointerStart.x, event.screenY - pointerStart.y)

  if (distance < DRAG_THRESHOLD) return

  suppressDragClick = true
  pointerStart = undefined
  kurocatScene.value?.startDrag()
  void appWindow.startDragging().catch((error) => {
    endPointer()
    return logWindowError('start pet drag', error)
  })
}

function handlePetClick(event: MouseEvent) {
  // A native drag may deliver a click late or swallow it. The next press
  // starts a fresh gesture either way.
  if (suppressDragClick) return

  const zone = kurocatScene.value?.targetAt(event.clientX, event.clientY)
  if (isPetDragZone(zone) || zone === 'mouse') {
    togglePanel()
    return
  }

  void closeStockPanel('pet-click')
}

async function setCompactWindowSize() {
  const forceSafePosition = recoveringWindows.value
  await windowPositionQueue(async () => {
    if (disposed) return
    if (!isMac) displayScaleFactor.value = globalThis.devicePixelRatio

    await appWindow.setSize(new LogicalSize({
      width: layout.value.windowWidth,
      height: layout.value.windowHeight,
    }))
    if (!disposed && (forceSafePosition || catStore.window.keepInScreen)) await ensureWindowOnScreen(appWindow)
  }).catch(error => logWindowError('size pet window', error))
}

function requestPanelFocusCheck() {
  if (!disposed && !contextMenuOpen.value && !recoveringWindows.value) void closeStockPanel('blur')
}

async function handleContextmenu(event: MouseEvent) {
  event.preventDefault()

  if (event.shiftKey || kurocatScene.value?.targetAt(event.clientX, event.clientY) === 'none') return

  const menu = await Menu.new({
    items: [
      ...await getBaseMenu(),
      await PredefinedMenuItem.new({ item: 'Separator' }),
      ...await getExitMenu(),
    ],
  })

  // Temporarily disable always-on-top on Windows so the context menu is not covered
  if (isWindows && catStore.window.alwaysOnTop) {
    setAlwaysOnTop(false)
  }

  contextMenuOpen.value = true

  try {
    await menu.popup()
  } finally {
    contextMenuOpen.value = false
    requestPanelFocusCheck()
  }

  // Restore always-on-top after the menu is closed
  if (!isWindows || !catStore.window.alwaysOnTop) return

  setAlwaysOnTop(true)
}
</script>

<template>
  <div
    class="pet-window relative size-screen overflow-hidden children:(absolute size-full)"
    :class="{ 'fades-on-hover': catStore.window.hideOnHover && !fullscreenHidden }"
    :style="{
      opacity: fullscreenHidden || hoverHidden ? 0 : catStore.window.opacity / 100,
      cursor: zoneCursors[pointerZone],
    }"
    @click.stop="handlePetClick"
    @contextmenu="handleContextmenu"
    @pointercancel="endPointer"
    @pointerdown="handlePointerDown"
    @pointerleave="pointerZone = 'none'"
    @pointermove="handlePointerMove"
    @pointerup="endPointer"
  >
    <div
      v-if="selectedCat && selectedKeyboard"
      :style="compactPetStyle"
    >
      <KuroCatScene
        ref="kurocatScene"
        :chime="chime"
        :count-label="countLabel"
        :counter-colors="catStore.counterColors"
        :effects="catStore.effects"
        :frame-rate="catStore.window.frameRate"
        :keyboard="selectedKeyboard"
        :keyboard-marquee="catStore.keyboardMarquee"
        :music-headphones="musicHeadphones"
        :pixel-ratio="displayScaleFactor"
        :secure-input="secureInput"
        :skin="selectedCat.skin"
        :smart-tail="catStore.smartTail"
        :unread="hasSignal"
        :visible="catStore.window.visible && !fullscreenHidden && !hoverHidden"
        @toggle-panel="togglePanel"
      />
    </div>
  </div>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .pet-window.fades-on-hover {
    transition: opacity 160ms ease-out;
  }
}
</style>
