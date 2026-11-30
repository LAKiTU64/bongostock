import type { KeyboardColors, KurocatRuntime, KurocatSkin } from './runtime'

import black from './black.kurocat?raw'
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
export const KUROCAT_COMPATIBILITY = '1.6.2'

const keyboardFields = ['mouseBody', 'mouseBorder', 'wheel', 'base', 'deck', 'key', 'keyBorder', 'accent'] as const

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalidSkin')
  return value as Record<string, unknown>
}

export function skinExtension(kind: SkinKind) {
  return kind === 'cat' ? 'kurocat' : 'kurokb'
}

export function parseSkin(runtime: KurocatRuntime, id: string, kind: SkinKind, source: string, builtIn = false): SkinEntryOfEitherKind {
  let raw: Record<string, unknown>
  try {
    raw = record(JSON.parse(source.replace(/^\uFEFF/, '')))
  } catch {
    throw new Error('invalidSkin')
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  const author = typeof raw.author === 'string' ? raw.author.trim().slice(0, 40) : ''
  if (!name) throw new Error('invalidSkin')
  const entry = { id, name: name.slice(0, 40), author, builtIn }
  if (kind === 'cat') {
    if (!runtime.spec.validateRawSkin(raw).ok) throw new Error('invalidCat')
    const required = runtime.spec.requiredAppVersion(raw).version
    if ([required, raw.minAppVersion].some(version => typeof version === 'string'
      && runtime.spec.compareVersions(version, KUROCAT_COMPATIBILITY) > 0)) {
      throw new Error('newerSkin')
    }
    return { ...entry, kind, skin: runtime.spec.resolveSkin(raw) }
  }

  if (raw.formatVersion !== 1) throw new Error('invalidKeyboard')
  const colors = record(raw.colors)
  if (!keyboardFields.every(key => typeof colors[key] === 'string' && /^#[0-9a-f]{6}$/i.test(colors[key]))) throw new Error('invalidKeyboard')
  if (colors.darkText !== undefined && typeof colors.darkText !== 'boolean') throw new Error('invalidKeyboard')
  return { ...entry, kind, colors: { ...Object.fromEntries(keyboardFields.map(key => [key, colors[key]])), darkText: colors.darkText !== false } as KeyboardColors }
}

export function builtinSkins(runtime: KurocatRuntime) {
  const cats = [
    [DEFAULT_CAT_ID, black],
    ['kurocat:siamese', siamese],
    ['kurocat:shorthair', shorthair],
    ['kurocat:orangeWhite', orangeWhite],
  ].map(([id, raw]) => parseSkin(runtime, id, 'cat', raw, true))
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
