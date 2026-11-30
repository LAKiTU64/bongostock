// Shared by the desktop importer and the stdio MCP server.
export const KUROCAT_COMPATIBILITY = '1.6.2'
export const MAX_SKIN_BYTES = 2 * 1024 * 1024

const keyboardFields = ['mouseBody', 'mouseBorder', 'wheel', 'base', 'deck', 'key', 'keyBorder', 'accent']

function record(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalidSkin')
  return value
}

export function validateSkin(spec, kind, source) {
  let raw
  try {
    if (new TextEncoder().encode(source).length > MAX_SKIN_BYTES) throw new Error('invalidSkin')
    raw = record(JSON.parse(source.replace(/^\uFEFF/, '')))
  } catch {
    throw new Error('invalidSkin')
  }

  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : ''
  const author = typeof raw.author === 'string' ? raw.author.trim().slice(0, 40) : ''
  if (!name) throw new Error('invalidSkin')

  if (kind === 'cat') {
    if (!spec.validateRawSkin(raw).ok) throw new Error('invalidCat')
    const required = spec.requiredAppVersion(raw).version
    if ([required, raw.minAppVersion].some(version => typeof version === 'string'
      && spec.compareVersions(version, KUROCAT_COMPATIBILITY) > 0)) {
      throw new Error('newerSkin')
    }
    return { kind, name, author, raw }
  }

  if (kind !== 'keyboard' || raw.formatVersion !== 1) throw new Error('invalidKeyboard')
  const colors = record(raw.colors)
  if (!keyboardFields.every(key => typeof colors[key] === 'string' && /^#[0-9a-f]{6}$/i.test(colors[key]))) throw new Error('invalidKeyboard')
  if (colors.darkText !== undefined && typeof colors.darkText !== 'boolean') throw new Error('invalidKeyboard')
  return {
    kind, name, author,
    colors: { ...Object.fromEntries(keyboardFields.map(key => [key, colors[key]])), darkText: colors.darkText !== false },
  }
}
