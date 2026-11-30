import { warn } from '@tauri-apps/plugin-log'
import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'

import type { SkinEntryOfEitherKind } from '@/kurocat/catalog'

import { builtinSkins, DEFAULT_CAT_ID, DEFAULT_KEYBOARD_ID, parseSkin } from '@/kurocat/catalog'
import { loadKurocat } from '@/kurocat/runtime'
import { listSkinFiles } from '@/skins/skinService'

export const useSkinStore = defineStore('skin', () => {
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

  return { cats, keyboards, refresh, resolveCat, resolveKeyboard }
})
