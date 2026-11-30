import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'

import { DEFAULT_CAT_ID, DEFAULT_KEYBOARD_ID } from '@/kurocat/catalog'

export type PetFrameRate = '30' | '60' | 'unlimited'

export interface CatStore {
  window: {
    visible: boolean
    passThrough: boolean
    alwaysOnTop: boolean
    scale: number
    opacity: number
    frameRate: PetFrameRate
    hideOnHover: boolean
    hideOnHoverDelay: number
    keepInScreen: boolean
  }
}

export const useCatStore = defineStore('cat', () => {
  const interactionCount = ref(0)
  const catSkinId = ref(DEFAULT_CAT_ID)
  const keyboardSkinId = ref(DEFAULT_KEYBOARD_ID)
  const keyboardMarquee = ref(true)

  /* ------------ 废弃字段（后续删除） ------------ */

  /** @deprecated 请使用 `window.passThrough` */
  const penetrable = ref(false)

  /** @deprecated 请使用 `window.alwaysOnTop` */
  const alwaysOnTop = ref(true)

  /** @deprecated 请使用 `window.scale` */
  const scale = ref(100)

  /** @deprecated 请使用 `window.opacity` */
  const opacity = ref(100)

  /** @deprecated 用于标识数据是否已迁移，后续版本将删除 */
  const migrated = ref(false)

  const window = reactive<CatStore['window']>({
    visible: true,
    passThrough: false,
    alwaysOnTop: false,
    scale: 100,
    opacity: 100,
    frameRate: '60',
    hideOnHover: false,
    hideOnHoverDelay: 0,
    keepInScreen: true,
  })

  const init = () => {
    if (!['30', '60', 'unlimited'].includes(window.frameRate)) window.frameRate = '60'
    if (migrated.value) return

    window.visible = true
    window.passThrough = penetrable.value
    window.alwaysOnTop = alwaysOnTop.value
    window.scale = scale.value
    window.opacity = opacity.value

    migrated.value = true
  }

  return {
    interactionCount,
    catSkinId,
    keyboardSkinId,
    keyboardMarquee,
    migrated,
    window,
    init,
  }
})
