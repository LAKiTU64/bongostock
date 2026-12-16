import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { error as logError, info as logInfo } from '@tauri-apps/plugin-log'
import { isNil } from 'es-toolkit'
import {
  checkAccessibilityPermission,
  checkInputMonitoringPermission,
  requestAccessibilityPermission,
  requestInputMonitoringPermission,
} from 'tauri-plugin-macos-permissions-api'
import { onMounted, onUnmounted, ref, watch } from 'vue'

import type { Rect } from '@/utils/windowGeometry'

import { useAppStore } from '@/stores/app'
import { useCatStore } from '@/stores/cat'
import { isMac } from '@/utils/platform'

import { INVOKE_KEY, LISTEN_KEY, WINDOW_LABEL } from '../constants'
import { useTauriListen } from './useTauriListen'

interface MouseButtonEvent {
  kind: 'MousePress' | 'MouseRelease'
  value: string
}

export interface CursorPoint {
  x: number
  y: number
}

interface MouseMoveEvent {
  kind: 'MouseMove'
  value: CursorPoint
}

interface KeyboardEvent {
  kind: 'KeyboardPress' | 'KeyboardRelease'
  value: string
}

type DeviceEvent = MouseButtonEvent | MouseMoveEvent | KeyboardEvent | { kind: 'SecureInput', value: boolean }

interface DeviceFeedback {
  trackPointer: () => boolean
  movePointer: (point: CursorPoint, window: Rect) => boolean
  press: (kind: 'KeyboardPress' | 'MousePress', key: string) => void
  release: (kind: 'KeyboardRelease' | 'MouseRelease', key: string) => void
  releaseDrag: () => void
  hoverHidden: (hidden: boolean) => void
}

const appWindow = getCurrentWebviewWindow()

export function useDevice(feedback: DeviceFeedback) {
  const appStore = useAppStore()
  const catStore = useCatStore()
  const scaleFactor = ref(1)
  let requestedAccessibility = false
  let requestedInputMonitoring = false
  let listeningRequested = false
  let unlistenFocus: (() => void) | undefined

  watch([() => catStore.window.hideOnHover, () => feedback.trackPointer()], ([enabled, trackPointer]) => {
    void invoke(INVOKE_KEY.SET_MOUSE_MOVE_ENABLED, { enabled, trackPointer })
  }, { immediate: true })

  onUnmounted(() => {
    unlistenFocus?.()
  })

  onMounted(async () => {
    scaleFactor.value = isMac ? await appWindow.scaleFactor() : 1

    appWindow.onScaleChanged(({ payload }) => {
      if (!isMac) return

      scaleFactor.value = payload.scaleFactor
    })

    if (isMac) {
      unlistenFocus = await appWindow.onFocusChanged(({ payload: focused }) => {
        if (focused) void ensureDeviceListening(true)
      })
    }
  })

  async function ensureDeviceListening(openSettings: boolean) {
    if (listeningRequested) return

    const [accessibilityAuthorized, inputMonitoringAuthorized] = isMac
      ? await Promise.all([
          checkAccessibilityPermission(),
          checkInputMonitoringPermission(),
        ])
      : [true, true]

    if (isMac) {
      await logInfo(
        `[device] Accessibility authorized: ${accessibilityAuthorized}; Input Monitoring authorized: ${inputMonitoringAuthorized}`,
      )
    }

    if (!accessibilityAuthorized || !inputMonitoringAuthorized) {
      // Both are requested, not just the first missing one: Input Monitoring
      // only appears in the Privacy list once the app has actually asked for it.
      if (openSettings && !inputMonitoringAuthorized && !requestedInputMonitoring) {
        requestedInputMonitoring = true

        const granted = await invoke<boolean>(INVOKE_KEY.REQUEST_INPUT_MONITORING_ACCESS)

        await logInfo(`[device] Input Monitoring access request granted: ${granted}`)

        if (!granted) await requestInputMonitoringPermission()
      }

      if (openSettings && !accessibilityAuthorized && !requestedAccessibility) {
        requestedAccessibility = true

        await requestAccessibilityPermission()
      }

      return
    }

    requestedAccessibility = false
    requestedInputMonitoring = false
    listeningRequested = true

    try {
      await logInfo('[device] Starting native input listener')
      await invoke(INVOKE_KEY.START_DEVICE_LISTENING)
    } catch (error) {
      listeningRequested = false
      await logError(`[device] Failed to start input listener: ${String(error)}`)
    }
  }

  const startListening = () => {
    void ensureDeviceListening(true)
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let wasInWindow = false
  const altKeys = new Set<string>()
  const altHeld = ref(false)
  const secureInput = ref(false)

  function resetHover() {
    clearTimeout(timer)
    timer = undefined
    wasInWindow = false
    feedback.hoverHidden(false)
  }

  watch(() => catStore.window.hideOnHover, (enabled) => {
    if (!enabled) resetHover()
  })
  onUnmounted(resetHover)

  function onHideOnHover(isInWindow: boolean) {
    if (isInWindow === wasInWindow) return

    if (timer) {
      clearTimeout(timer)
      timer = void 0
    }

    if (isInWindow) {
      timer = setTimeout(() => {
        feedback.hoverHidden(true)
      }, catStore.window.hideOnHoverDelay * 1000)
    } else {
      feedback.hoverHidden(false)
    }

    wasInWindow = isInWindow
  }

  useTauriListen<DeviceEvent>(LISTEN_KEY.DEVICE_CHANGED, ({ payload }) => {
    if (payload.kind === 'SecureInput') {
      secureInput.value = payload.value
      if (payload.value) {
        altKeys.clear()
        altHeld.value = false
      }
      return
    }
    if (secureInput.value && (payload.kind === 'KeyboardPress' || payload.kind === 'KeyboardRelease')) return
    if ((payload.kind === 'KeyboardPress' || payload.kind === 'KeyboardRelease')
      && (payload.value === 'Alt' || payload.value === 'AltGr')) {
      if (payload.kind === 'KeyboardPress') altKeys.add(payload.value)
      else altKeys.delete(payload.value)
      altHeld.value = altKeys.size > 0
    }
    if (payload.kind === 'MouseRelease' && payload.value === 'Left') feedback.releaseDrag()
    if (payload.kind === 'KeyboardRelease' || payload.kind === 'MouseRelease') {
      feedback.release(payload.kind, payload.value)
      return
    }

    if (payload.kind === 'KeyboardPress' || payload.kind === 'MousePress') {
      catStore.interactionCount += 1
      feedback.press(payload.kind, payload.value)
      return
    }

    if (payload.kind !== 'MouseMove') return

    const window = appStore.windowState[WINDOW_LABEL.MAIN]
    const multiplier = window?.space === 'macos-logical' ? 1 : scaleFactor.value
    const { x, y } = payload.value

    if (feedback.trackPointer() && window?.width && window.height && !isNil(window.x) && !isNil(window.y)) {
      const onPet = feedback.movePointer({ x: x * multiplier, y: y * multiplier }, { x: window.x, y: window.y, width: window.width, height: window.height })
      if (catStore.window.hideOnHover) onHideOnHover(onPet)
    }
  })

  return {
    startListening,
    altHeld,
    secureInput,
  }
}
