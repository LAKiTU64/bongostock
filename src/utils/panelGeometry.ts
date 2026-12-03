import type { CoordinateSpace, ScreenArea, Size } from './windowGeometry'

import { validSize } from './windowGeometry'

export const DEFAULT_PANEL_SIZE = { width: 296, height: 225 }
const MAX_PANEL_SIZE = { width: 800, height: 600 }

export function panelConstraints(screen: ScreenArea, space: CoordinateSpace) {
  const scale = space === 'physical' ? screen.scale : 1
  const maxWidth = Math.max(1, Math.min(MAX_PANEL_SIZE.width, Math.floor(screen.work.width * 0.9 / scale)))
  const maxHeight = Math.max(1, Math.min(MAX_PANEL_SIZE.height, Math.floor(screen.work.height * 0.9 / scale)))
  return {
    minWidth: Math.min(DEFAULT_PANEL_SIZE.width, maxWidth),
    minHeight: Math.min(DEFAULT_PANEL_SIZE.height, maxHeight),
    maxWidth,
    maxHeight,
  }
}

export function preferredPanelSize(value: unknown): Size {
  if (!value || typeof value !== 'object' || !validSize(value as Partial<Size>)) return { ...DEFAULT_PANEL_SIZE }
  const { width, height } = value as Size
  return {
    width: Math.max(DEFAULT_PANEL_SIZE.width, Math.min(Math.round(width), MAX_PANEL_SIZE.width)),
    height: Math.max(DEFAULT_PANEL_SIZE.height, Math.min(Math.round(height), MAX_PANEL_SIZE.height)),
  }
}

export function fittedPanelSize(preferred: Size, screen: ScreenArea, space: CoordinateSpace): Size {
  const { maxWidth, maxHeight } = panelConstraints(screen, space)
  return { width: Math.min(preferred.width, maxWidth), height: Math.min(preferred.height, maxHeight) }
}

/** Keep a larger preferred dimension when the monitor constrained just that axis. */
export function resizedPanelPreference(preferred: Size, actual: Size, screen: ScreenArea, space: CoordinateSpace): Size {
  const fitted = fittedPanelSize(preferred, screen, space)
  return preferredPanelSize({
    width: Math.abs(actual.width - fitted.width) <= 0.5 ? preferred.width : actual.width,
    height: Math.abs(actual.height - fitted.height) <= 0.5 ? preferred.height : actual.height,
  })
}
