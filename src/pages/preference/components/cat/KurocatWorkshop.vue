<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core'
import { useEventListener } from '@vueuse/core'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { LANGUAGE } from '@/constants'
import { MAX_SKIN_BYTES } from '@/kurocat/format.mjs'
import { useGeneralStore } from '@/stores/general'
import { useSkinStore } from '@/stores/skin'
import { isMac } from '@/utils/platform'

import messages from './messages'

const emit = defineEmits<{ close: [] }>()
const { t, locale } = useI18n({ useScope: 'local', messages })
const skins = useSkinStore()
const general = useGeneralStore()
const frame = ref<HTMLIFrameElement>()
const source = `${import.meta.env.BASE_URL}kurocat-workshop.html?lang=${locale.value === LANGUAGE.ZH_CN ? 'zh' : 'en'}&theme=${general.appearance.isDark ? 'dark' : 'light'}`
const templatePaths = new Set([
  '/skins/black.kurocat',
  '/skins/orangeWhite.kurocat',
  '/skins/shorthair.kurocat',
  '/skins/siamese.kurocat',
  '/skins/samples/curve-regions-demo.kurocat',
])
let inFlight = 0

async function fetchAsset(path: string) {
  if (templatePaths.has(path)) {
    const response = await fetch(`${import.meta.env.BASE_URL}workshop${path}`)
    if (!response.ok) throw new Error('assetUnavailable')
    return response.arrayBuffer()
  }
  if (!/^\/community(?:-accessories|-keyboards)?\//.test(path)) throw new Error('assetUnavailable')
  return invoke<ArrayBuffer>('workshop_asset', { path })
}

useEventListener(window, 'message', async (event: MessageEvent) => {
  const child = frame.value?.contentWindow
  const data = event.data
  if (!child || event.source !== child || event.origin !== 'null' || data?.channel !== 'bongostock-workshop'
    || !Number.isSafeInteger(data.id)) {
    return
  }
  const reply = (result: { ok: boolean, value?: ArrayBuffer | boolean, error?: string }) => {
    const transfer = result.value instanceof ArrayBuffer ? [result.value] : []
    child.postMessage({ channel: 'bongostock-workshop-result', id: data.id, ...result }, '*', transfer)
  }
  if (inFlight >= 16) {
    reply({ ok: false, error: t('workshopBusy') })
    return
  }
  inFlight += 1
  try {
    if (data.action === 'fetch' && typeof data.value?.path === 'string') {
      reply({ ok: true, value: await fetchAsset(data.value.path) })
    } else if (data.action === 'apply') {
      const { kind, raw } = data.value ?? {}
      if ((kind !== 'cat' && kind !== 'keyboard') || typeof raw !== 'string' || raw.length > MAX_SKIN_BYTES) throw new Error('invalidSkin')
      await skins.applySource(raw, kind)
      reply({ ok: true, value: true })
    } else {
      throw new Error('assetUnavailable')
    }
  } catch (error) {
    const key = error instanceof Error ? error.message : ''
    reply({ ok: false, error: ['invalidSkin', 'invalidCat', 'invalidKeyboard', 'newerSkin'].includes(key) ? t(key) : t(data.action === 'apply' ? 'importFailed' : 'assetUnavailable') })
  } finally {
    inFlight -= 1
  }
})
</script>

<template>
  <section
    :aria-label="t('workshop')"
    class="embedded-workshop"
  >
    <header
      class="workshop-header"
      :class="{ 'workshop-header-mac': isMac }"
      data-tauri-drag-region
    >
      <button
        :aria-label="t('back')"
        class="settings-button"
        type="button"
        @click="emit('close')"
      >
        <i
          aria-hidden="true"
          class="i-lucide:arrow-left"
        />
      </button>
      <strong class="workshop-title">{{ t('workshop') }}</strong>
    </header>
    <iframe
      ref="frame"
      sandbox="allow-scripts allow-downloads"
      :src="source"
      :title="t('workshop')"
    />
  </section>
</template>

<style scoped>
.embedded-workshop {
  position: fixed;
  z-index: 20;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--settings-canvas);
  color: var(--settings-ink);
}

.workshop-header {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 5px 12px;
  user-select: none;
  border-bottom: 1px solid var(--settings-line);
}

.workshop-header-mac {
  padding-inline-start: 84px;
}

.workshop-title {
  font-weight: 650;
  pointer-events: none;
}

iframe {
  width: 100%;
  min-height: 0;
  flex: 1;
  border: 0;
}
</style>
