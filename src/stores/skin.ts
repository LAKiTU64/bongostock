import { emit } from '@tauri-apps/api/event'
import { warn } from '@tauri-apps/plugin-log'
import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'

import type { SkinEntryOfEitherKind, SkinKind } from '@/kurocat/catalog'

import { LISTEN_KEY } from '@/constants'
import { builtinSkins, DEFAULT_CAT_ID, DEFAULT_KEYBOARD_ID, parseSkin } from '@/kurocat/catalog'
import { loadKurocat } from '@/kurocat/runtime'
import { importSkinFile, installSkin, listSkinFiles } from '@/skins/skinService'

import { useCatStore } from './cat'

export const useSkinStore = defineStore('skin', () => {
  const cat = useCatStore()
  const entries = shallowRef<SkinEntryOfEitherKind[]>([])
  const cats = computed(() => entries.value.filter(item => item.kind === 'cat'))
  const keyboards = computed(() => entries.value.filter(item => item.kind === 'keyboard'))
  let revision = 0

  async function refresh() {
    const request = ++revision
    const runtime = await loadKurocat()
    let imports: Awaited<ReturnType<typeof listSkinFiles>> = []
    try {
      imports = await listSkinFiles()
    } catch (error) {
      void warn(`[skin] Could not read skin catalogue: ${String(error)}`)
      if (entries.value.length) return
    }
    const items = builtinSkins(runtime)
    for (const { id, raw } of imports) {
      try {
        items.push(parseSkin(runtime, id, id.endsWith('.kurocat') ? 'cat' : 'keyboard', raw))
      } catch (error) {
        void warn(`[skin] Skipped ${id}: ${String(error)}`)
      }
    }
    if (request === revision) entries.value = items
  }

  function resolveCat(id: string) {
    return cats.value.find(item => item.id === id) ?? cats.value.find(item => item.id === DEFAULT_CAT_ID)
  }

  function resolveKeyboard(id: string) {
    return keyboards.value.find(item => item.id === id) ?? keyboards.value.find(item => item.id === DEFAULT_KEYBOARD_ID)
  }

  async function select(kind: SkinKind, id: string, libraryChanged = false) {
    if (kind === 'cat') cat.catSkinId = id
    else cat.keyboardSkinId = id
    await emit(LISTEN_KEY.SKIN_CHANGED, { kind, id, libraryChanged })
  }

  async function applyImported(entry: SkinEntryOfEitherKind) {
    await refresh()
    await select(entry.kind, entry.id, true)
    return entry
  }

  async function applyFile(path: string, kind: SkinKind) {
    return applyImported(await importSkinFile(path, kind))
  }

  async function applySource(raw: string, kind: SkinKind) {
    return applyImported(await installSkin(raw, kind))
  }

  async function applyInstalled(kind: SkinKind, id: string) {
    await refresh()
    if (!(kind === 'cat' ? cats.value : keyboards.value).some(item => item.id === id)) throw new Error('skinNotFound')
    await select(kind, id)
  }

  return { cats, keyboards, refresh, resolveCat, resolveKeyboard, select, applyFile, applySource, applyInstalled }
})
