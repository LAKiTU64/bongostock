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
import { closeStockPanel, hidePetAndClosePanel, toggleStockPanel } from '@/composables/useStockPanel'
import { useTray } from '@/composables/useTray'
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
const zoneCursors: Partial<Record<KurocatZone, string>> = { head: 'grab', body: 'grab', keyboard: 'grab', mouse: 'pointer' }
const { startListening } = useDevice({
  trackPointer: () => catStore.window.visible,
  movePointer: (point, window) => kurocatScene.value?.movePointer(point, window),
  press: (kind, key) => {
    if (kind === 'MousePress' && key === 'Left' && (pointerZone.value === 'head' || pointerZone.value === 'body')) return
    kurocatScene.value?.press(kind, key)
  },
  releaseDrag: () => kurocatScene.value?.endDrag(),
})
const { getBaseMenu, getExitMenu } = useAppMenu()
useTray()
useAppShortcuts()
const generalStore = useGeneralStore()
const skinStore = useSkinStore()
const displayScaleFactor = ref(globalThis.devicePixelRatio)
const selectedCat = computed(() => skinStore.resolveCat(catStore.catSkinId))
const selectedKeyboard = computed(() => skinStore.resolveKeyboard(catStore.keyboardSkinId))
const countLabel = computed(() => new Intl.NumberFormat('en-US').format(catStore.interactionCount).replaceAll(',', ' '))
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
let contextMenuOpen = false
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

watch(() => catStore.window.passThrough, (value) => {
  appWindow.setIgnoreCursorEvents(value)
}, { immediate: true })

watch(() => catStore.window.alwaysOnTop, setAlwaysOnTop, { immediate: true })

watch(() => generalStore.app.taskbarVisible, setTaskbarVisibility, { immediate: true })

function isPetDragZone(zone: KurocatZone | undefined) {
  return zone === 'head' || zone === 'body' || zone === 'keyboard'
}

function handlePointerDown(event: PointerEvent) {
  if (event.button !== 0) return

  suppressDragClick = false
  const zone = kurocatScene.value?.zoneAt(event.clientX, event.clientY)
  pointerStart = isPetDragZone(zone) ? { x: event.screenX, y: event.screenY } : undefined
}

function handlePointerMove(event: PointerEvent) {
  if (kurocatScene.value && event.buttons === 0) {
    const zone = kurocatScene.value.zoneAt(event.clientX, event.clientY)
    pointerZone.value = zone
    if (zone === 'head' || zone === 'body') kurocatScene.value.pet(zone, 220)
  }

  if (!pointerStart || (event.buttons & 1) === 0) return

  const distance = Math.hypot(event.screenX - pointerStart.x, event.screenY - pointerStart.y)

  if (distance < DRAG_THRESHOLD) return

  suppressDragClick = true
  pointerStart = undefined
  kurocatScene.value?.startDrag()
  void appWindow.startDragging().catch((error) => {
    kurocatScene.value?.endDrag()
    return logWindowError('start pet drag', error)
  })
}

function handlePointerEnd(event: PointerEvent) {
  pointerStart = undefined
  if (event.type === 'pointerup') kurocatScene.value?.endDrag()
}

function handlePetClick(event: MouseEvent) {
  // A native drag may deliver a click late or swallow it. The next press
  // starts a fresh gesture either way.
  if (suppressDragClick) return

  const zone = kurocatScene.value?.zoneAt(event.clientX, event.clientY)
  if (isPetDragZone(zone) || zone === 'mouse') {
    void toggleStockPanel()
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
  if (!disposed && !contextMenuOpen && !recoveringWindows.value) void closeStockPanel('blur')
}

async function handleContextmenu(event: MouseEvent) {
  event.preventDefault()

  if (event.shiftKey) return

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

  contextMenuOpen = true

  try {
    await menu.popup()
  } finally {
    contextMenuOpen = false
    requestPanelFocusCheck()
  }

  // Restore always-on-top after the menu is closed
  if (!isWindows || !catStore.window.alwaysOnTop) return

  setAlwaysOnTop(true)
}
</script>

<template>
  <div
    class="relative size-screen overflow-hidden children:(absolute size-full)"
    :style="{
      opacity: catStore.window.opacity / 100,
      cursor: zoneCursors[pointerZone],
    }"
    @click.stop="handlePetClick"
    @contextmenu="handleContextmenu"
    @pointercancel="handlePointerEnd"
    @pointerdown="handlePointerDown"
    @pointerleave="pointerZone = 'none'"
    @pointermove="handlePointerMove"
    @pointerup="handlePointerEnd"
  >
    <div
      v-if="selectedCat && selectedKeyboard"
      :style="compactPetStyle"
    >
      <KuroCatScene
        ref="kurocatScene"
        :count-label="countLabel"
        :frame-rate="catStore.window.frameRate"
        :keyboard="selectedKeyboard"
        :keyboard-marquee="catStore.keyboardMarquee"
        :pixel-ratio="displayScaleFactor"
        :skin="selectedCat.skin"
        :visible="catStore.window.visible"
        @toggle-panel="toggleStockPanel"
      />
    </div>
  </div>
</template>
