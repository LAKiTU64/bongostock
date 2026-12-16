import type { KeyboardColors, KurocatRuntime, KurocatSkin } from './runtime'

import black from './black.kurocat?raw'
import { validateSkin } from './format.mjs'
import orangeWhite from './orangeWhite.kurocat?raw'
import shorthair from './shorthair.kurocat?raw'
import siamese from './siamese.kurocat?raw'

export type SkinKind = 'cat' | 'keyboard'

interface SkinEntry {
  id: string
  name: string
  author: string
  builtIn: boolean
}

export interface CatSkinEntry extends SkinEntry {
  kind: 'cat'
  skin: KurocatSkin
}

export interface KeyboardSkinEntry extends SkinEntry {
  kind: 'keyboard'
  colors: KeyboardColors
}

export type SkinEntryOfEitherKind = CatSkinEntry | KeyboardSkinEntry
export const DEFAULT_CAT_ID = 'kurocat:black'
export const DEFAULT_KEYBOARD_ID = 'kurokb:cream'
export function skinExtension(kind: SkinKind) {
  return kind === 'cat' ? 'kurocat' : 'kurokb'
}

export function parseSkin(runtime: KurocatRuntime, id: string, kind: SkinKind, source: string, builtIn = false): SkinEntryOfEitherKind {
  const checked = validateSkin(runtime.spec, kind, source)
  const entry = { id, builtIn, name: checked.name, author: checked.author }
  return checked.kind === 'cat'
    ? { ...entry, kind: 'cat', skin: runtime.spec.resolveSkin(checked.raw) }
    : { ...entry, kind: 'keyboard', colors: checked.colors }
}

export function builtinSkins(runtime: KurocatRuntime) {
  const cats = [
    [DEFAULT_CAT_ID, black],
    ['kurocat:siamese', siamese],
    ['kurocat:shorthair', shorthair],
    ['kurocat:orangeWhite', orangeWhite],
  ].map(([id, raw]) => ({
    ...parseSkin(runtime, id, 'cat', raw, true),
    // The four stock files use the project name rather than the Workshop author.
    author: 'chanke17',
  }))
  const keyboardThemes = [
    [DEFAULT_KEYBOARD_ID, 'classicMilk', '经典奶白暖黄'],
    ['kurokb:graphite', 'midnightHacker', '暗夜极客黑'],
    ['kurokb:retro-cream', 'retroCream', '复古奶油灰'],
  ] as const
  const keyboards: KeyboardSkinEntry[] = keyboardThemes.map(([id, theme, name]) => ({
    kind: 'keyboard',
    id,
    builtIn: true,
    name,
    author: '',
    colors: runtime.renderer.getKeyboardThemeColors(theme),
  }))
  return [...cats, ...keyboards]
}
