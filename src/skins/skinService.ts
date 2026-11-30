import { invoke } from '@tauri-apps/api/core'

import type { SkinKind } from '@/kurocat/catalog'

import { parseSkin, skinExtension } from '@/kurocat/catalog'
import { loadKurocat } from '@/kurocat/runtime'

export function listSkinFiles() {
  return invoke<{ id: string, raw: string }[]>('list_skins')
}

export async function importSkinFile(path: string, kind: SkinKind) {
  const raw = await invoke<string>('read_skin_file', { sourcePath: path })
  return installSkin(raw, kind)
}

export async function installSkin(raw: string, kind: SkinKind) {
  const runtime = await loadKurocat()
  const entry = parseSkin(runtime, '', kind, raw)
  const id = await invoke<string>('install_skin', { extension: skinExtension(kind), raw: raw.replace(/^\uFEFF/, '') })
  return { ...entry, id }
}

export function deleteSkin(id: string) {
  return invoke<void>('delete_skin', { id })
}
