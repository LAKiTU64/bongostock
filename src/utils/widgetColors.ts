export function normalizeColor(value: unknown): string | null {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value.toLowerCase() : null
}

export function contrastingInk(hex: string): '#000000' | '#ffffff' {
  const valid = normalizeColor(hex)
  if (!valid) return '#ffffff'

  const channels = [1, 3, 5].map(offset => Number.parseInt(valid.slice(offset, offset + 2), 16) / 255)
  const [red, green, blue] = channels.map(channel => channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4)
  const luminance = 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!
  return luminance > 0.179 ? '#000000' : '#ffffff'
}

export interface CounterColors {
  background: string | null
  foreground: string | null
}

export function resolveCounterColors(colors?: CounterColors, keyboardBase?: string) {
  const background = normalizeColor(colors?.background) ?? normalizeColor(keyboardBase) ?? '#1a1a1f'
  return {
    background,
    foreground: normalizeColor(colors?.foreground) ?? contrastingInk(background),
  }
}
