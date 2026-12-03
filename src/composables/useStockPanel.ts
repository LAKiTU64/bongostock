import { emit } from '@tauri-apps/api/event'
import { WebviewWindow } from '@tauri-apps/api/webviewWindow'

import { LISTEN_KEY, WINDOW_LABEL } from '@/constants'
import { hideWindow, toggleAuxiliaryWindow } from '@/plugins/window'
import { fitPanelSize, panelSizeOnDesktop } from '@/utils/panelWindow'
import { placePanel, selectScreen } from '@/utils/windowGeometry'
import { desktopGeometry, moveWindow, placeWindow, readWindowRect } from '@/utils/windowPlacement'

/** Place before showing, using one desktop coordinate space for both windows. */
export async function positionStockPanelNearPet(): Promise<void> {
  const panel = await WebviewWindow.getByLabel(WINDOW_LABEL.STOCK_PANEL)
  const pet = await WebviewWindow.getByLabel(WINDOW_LABEL.MAIN)
  if (!panel || !pet) throw new Error('Pet or stock panel window is unavailable')
  const [petRect, desktop] = await Promise.all([
    readWindowRect(pet),
    desktopGeometry(),
  ])
  const screen = selectScreen(desktop.screens, desktop.primaryId, petRect)
  const target = placePanel(petRect, panelSizeOnDesktop(screen), screen.work)
  // Move onto the target display before applying logical dimensions on mixed-DPI desktops.
  await moveWindow(panel, target)
  await fitPanelSize(panel, screen, true)
  await placeWindow(panel, target, screen.work)
}

export function toggleStockPanel(): Promise<void> {
  return toggleAuxiliaryWindow(WINDOW_LABEL.STOCK_PANEL, () => closeStockPanel('retain'))
}

export type StockPanelCloseReason = 'discard' | 'retain' | 'blur' | 'pet-click' | 'boss'

export function closeStockPanel(reason: StockPanelCloseReason): Promise<void> {
  return emit(LISTEN_KEY.CLOSE_STOCK_PANEL, reason)
}

/** Called by the main webview, which owns the desktop pet. */
export function hidePetAndClosePanel() {
  return Promise.all([hideWindow(), closeStockPanel('discard')])
}
