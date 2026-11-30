<script setup lang="ts">
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { error } from '@tauri-apps/plugin-log'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEventListener } from '@vueuse/core'
import { isString } from 'es-toolkit'
import isURL from 'is-url'
import { onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterView } from 'vue-router'

import type { SkinKind } from './kurocat/catalog'
import type { MarketSettingsSnapshot } from './stores/market'

import { useMcpSkinRequests } from './composables/useMcpSkinRequests'
import { useTauriListen } from './composables/useTauriListen'
import { useWindowState } from './composables/useWindowState'
import { LANGUAGE, LISTEN_KEY, WINDOW_LABEL } from './constants'
import { startWatchlistSync } from './market/watchlistSync'
import { hideWindow, showWindow } from './plugins/window'
import { useAppStore } from './stores/app'
import { useCatStore } from './stores/cat'
import { useGeneralStore } from './stores/general'
import { useMarketStore } from './stores/market'
import { useNewsStore } from './stores/news'
import { useShortcutStore } from './stores/shortcut.ts'
import { useSkinStore } from './stores/skin'
import { useWatchlistStore } from './stores/watchlist'

const appStore = useAppStore()
const catStore = useCatStore()
const generalStore = useGeneralStore()
const marketStore = useMarketStore()
const newsStore = useNewsStore()
const skinStore = useSkinStore()
const shortcutStore = useShortcutStore()
const watchlistStore = useWatchlistStore()
const appWindow = getCurrentWebviewWindow()
const { isRestored, restoreState } = useWindowState()
const { locale } = useI18n()
const startMcpRequests = useMcpSkinRequests()

onMounted(async () => {
  if (appWindow.label !== WINDOW_LABEL.STOCK_PANEL) {
    await skinStore.refresh().catch(reason => error(`[skin] ${String(reason)}`))
  }
  await appStore.$tauri.start()
  await appStore.init()
  await catStore.$tauri.start()
  catStore.init()
  await generalStore.$tauri.start()
  await generalStore.init()
  await marketStore.$tauri.start()
  marketStore.init()
  await newsStore.$tauri.start()
  newsStore.init()
  await shortcutStore.$tauri.start()
  await watchlistStore.$tauri.start()
  watchlistStore.init()
  startWatchlistSync()
  await restoreState()
  if (appWindow.label === WINDOW_LABEL.MAIN) startMcpRequests()
})

useTauriListen<MarketSettingsSnapshot>(LISTEN_KEY.MARKET_SETTINGS_CHANGED, ({ payload }) => {
  marketStore.replaceFromEvent(payload)
})

useTauriListen<{ kind: SkinKind, id: string, libraryChanged?: boolean }>(LISTEN_KEY.SKIN_CHANGED, ({ payload }) => {
  if (appWindow.label === WINDOW_LABEL.STOCK_PANEL) return
  if (payload.kind === 'cat') catStore.catSkinId = payload.id
  else catStore.keyboardSkinId = payload.id
  if (payload.libraryChanged) void skinStore.refresh().catch(reason => error(`[skin] ${String(reason)}`))
})

watch(() => generalStore.appearance.language, (value) => {
  locale.value = value ?? LANGUAGE.EN_US
})

useTauriListen(LISTEN_KEY.SHOW_WINDOW, ({ payload }) => {
  if (appWindow.label !== payload) return

  // The stock panel must finish restoring its mode, size and position before
  // its first visible frame. Its page owns the final show operation.
  if (appWindow.label === WINDOW_LABEL.STOCK_PANEL) return

  showWindow()
})

useTauriListen(LISTEN_KEY.HIDE_WINDOW, ({ payload }) => {
  if (appWindow.label !== payload) return

  hideWindow()
})

useEventListener('unhandledrejection', ({ reason }) => {
  const message = isString(reason)
    ? reason
    : reason instanceof Error
      ? reason.stack ?? reason.message
      : JSON.stringify(reason)

  error(message)
})

useEventListener('click', (event) => {
  const link = (event.target as HTMLElement).closest('a')

  if (!link) return

  const { href, target } = link

  if (target === '_blank') return

  event.preventDefault()

  if (!isURL(href)) return

  openUrl(href)
})
</script>

<template>
  <RouterView v-if="isRestored" />
</template>
