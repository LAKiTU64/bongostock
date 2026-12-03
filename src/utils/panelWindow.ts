import type { WebviewWindow } from '@tauri-apps/api/webviewWindow'

import { LogicalSize } from '@tauri-apps/api/dpi'

import type { ScreenArea, Size } from './windowGeometry'

import { fittedPanelSize, panelConstraints, preferredPanelSize, resizedPanelPreference } from './panelGeometry'
import { selectScreen } from './windowGeometry'
import { coordinateSpace, desktopGeometry, readWindowRect } from './windowPlacement'

const STORAGE_KEY = 'bongostock.panel.preferredSize'
let appliedScreen: ScreenArea | undefined

export function readPreferredPanelSize() {
  try {
    return preferredPanelSize(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'))
  } catch {
    return preferredPanelSize(null)
  }
}

export function panelSizeOnDesktop(screen: ScreenArea): Size {
  const { width, height } = fittedPanelSize(readPreferredPanelSize(), screen, coordinateSpace)
  const scale = coordinateSpace === 'physical' ? screen.scale : 1
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

export async function panelScreen(panel: WebviewWindow) {
  const [desktop, rect] = await Promise.all([desktopGeometry(), readWindowRect(panel)])
  return selectScreen(desktop.screens, desktop.primaryId, rect)
}

export async function fitPanelSize(panel: WebviewWindow, screen: ScreenArea, force = false) {
  if (!force && appliedScreen && appliedScreen.id === screen.id && appliedScreen.scale === screen.scale
    && appliedScreen.work.width === screen.work.width && appliedScreen.work.height === screen.work.height) {
    return
  }
  // Constraint updates may themselves emit intermediate resize events.
  appliedScreen = undefined
  const target = fittedPanelSize(readPreferredPanelSize(), screen, coordinateSpace)
  await panel.setSizeConstraints(panelConstraints(screen, coordinateSpace))
  await panel.setSize(new LogicalSize(target.width, target.height))
  appliedScreen = screen
}

export function rememberPanelResize(actual: Size, scale: number) {
  if (!appliedScreen || appliedScreen.scale !== scale) return
  const previous = readPreferredPanelSize()
  const next = resizedPanelPreference(previous, actual, appliedScreen, coordinateSpace)
  if (next.width !== previous.width || next.height !== previous.height)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
}
