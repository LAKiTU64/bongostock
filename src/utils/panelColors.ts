import { contrastingInk, normalizeColor } from './widgetColors'

export const PANEL_COLOR_FIELDS = ['background', 'card', 'text', 'muted', 'divider', 'selected'] as const
export type PanelColorField = (typeof PANEL_COLOR_FIELDS)[number]
type PanelColors = Record<PanelColorField, string>

const presets = {
  'cream': { background: '#fffaf3', card: '#ffffff', text: '#443d3e', muted: '#817576', divider: '#eee9e3', selected: '#443d3e' },
  'mist-blue': { background: '#e9f2fa', card: '#fbfeff', text: '#233950', muted: '#4e667d', divider: '#d8e3ed', selected: '#3b5e81' },
  'graphite': { background: '#1f2228', card: '#30353f', text: '#eff2f7', muted: '#b6bfcd', divider: '#30343a', selected: '#bfcbdf' },
  'light-gray': { background: '#eff1f4', card: '#fcfdff', text: '#30363e', muted: '#56616c', divider: '#dee0e4', selected: '#505c6c' },
  'light-violet': { background: '#f4eef9', card: '#fefaff', text: '#392d4e', muted: '#62546f', divider: '#e4ddea', selected: '#614d7d' },
  'navy': { background: '#152234', card: '#25364c', text: '#eef5ff', muted: '#afc2dd', divider: '#263446', selected: '#9dbce5' },
} satisfies Record<string, PanelColors>

export type StockPanelPreset = keyof typeof presets
export type StockPanelTheme = StockPanelPreset | 'custom'
export const STOCK_PANEL_THEMES = [...Object.keys(presets) as StockPanelPreset[], 'custom'] as const

export interface CustomPanelPalette {
  base: StockPanelPreset
  colors: Partial<Record<PanelColorField, string | null>>
}

export interface PanelAppearanceSettings {
  theme: StockPanelTheme
  customPalette: CustomPanelPalette | null
}

export function normalizePanelAppearance(
  values: { theme?: unknown, customPalette?: unknown, accentColor?: unknown },
): PanelAppearanceSettings {
  const base = parsePreset(values.theme) ?? 'cream'
  const custom = values.customPalette
  if (custom && typeof custom === 'object' && 'base' in custom && 'colors' in custom) {
    const preset = parsePreset(custom.base)
    const raw = custom.colors as Partial<PanelColors> | null
    if (preset && raw && typeof raw === 'object') {
      const colors: CustomPanelPalette['colors'] = {}
      for (const field of PANEL_COLOR_FIELDS) {
        colors[field] = normalizeColor(raw[field])
      }
      return {
        theme: values.theme === 'custom' ? 'custom' : base,
        customPalette: { base: preset, colors },
      }
    }
  }

  const accent = normalizeColor(values.accentColor)
  if (accent) {
    const colors = { background: null, card: null, text: null, muted: null, divider: null, selected: accent }
    return { theme: 'custom', customPalette: { base, colors } }
  }
  return { theme: base, customPalette: null }
}

function parsePreset(value: unknown): StockPanelPreset | undefined {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(presets, value) ? value as StockPanelPreset : undefined
}

function channels(hex: string) {
  return [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16)).join(' ')
}

export function resolvePanelTheme({ theme, customPalette }: PanelAppearanceSettings) {
  const custom = theme === 'custom' ? customPalette : null
  const preset = theme === 'custom' ? custom?.base ?? 'cream' : theme
  const colors = { ...presets[preset] }
  for (const field of PANEL_COLOR_FIELDS) {
    const color = custom?.colors[field]
    if (color) colors[field] = color
  }
  const hasCustomColors = Boolean(custom && Object.values(custom.colors).some(Boolean))
  const style = {
    '--panel-base-rgb': channels(colors.background),
    '--panel-card-rgb': channels(colors.card),
    '--panel-ink': colors.text,
    '--panel-muted': colors.muted,
    '--panel-selected': colors.selected,
    ...(hasCustomColors && { '--panel-on-selected': contrastingInk(colors.selected) }),
    ...(custom?.colors.text && { '--panel-tint-rgb': channels(colors.text) }),
    ...(custom?.colors.divider && { '--panel-divider': colors.divider }),
    ...(custom?.colors.background && { 'color-scheme': contrastingInk(colors.background) === '#ffffff' ? 'dark' : 'light' }),
    ...(custom?.colors.muted && {
      '--panel-secondary': colors.muted,
      '--panel-caption': colors.muted,
      '--panel-quiet': colors.muted,
      '--panel-axis': colors.muted,
    }),
  }
  return { preset, colors, style }
}
