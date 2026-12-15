import type { Pinia } from 'pinia'

import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'

export interface MarketSettingsSnapshot {
  bearerToken?: string
  external: {
    baseUrl: string
    timeoutMs: number
  }
}

export interface MarketStore {
  external: {
    baseUrl: string
    timeoutMs: number
  }
  bearerToken: string
}

export const DEFAULT_BASE_URL = 'https://123.57.156.148'

/** Keep configured endpoints, including old local gateways. The transport validates the scheme. */
export function normalizeBaseUrl(value: string) {
  return value.trim().replace(/\/+$/, '') || DEFAULT_BASE_URL
}

function normalizeTimeout(value: number) {
  return Math.min(30_000, Math.max(1_000, Number.isFinite(value) ? Math.round(value) : 8_000))
}

function setupMarket() {
  const bearerToken = ref('')
  const external = reactive<MarketStore['external']>({
    baseUrl: DEFAULT_BASE_URL,
    timeoutMs: 8_000,
  })

  function init() {
    external.baseUrl = normalizeBaseUrl(external.baseUrl)
    external.timeoutMs = normalizeTimeout(external.timeoutMs)
  }

  function snapshot(): MarketSettingsSnapshot {
    return {
      bearerToken: bearerToken.value,
      external: {
        baseUrl: external.baseUrl,
        timeoutMs: external.timeoutMs,
      },
    }
  }

  function replaceFromEvent(value: MarketSettingsSnapshot) {
    bearerToken.value = value.bearerToken ?? bearerToken.value
    external.baseUrl = normalizeBaseUrl(value.external?.baseUrl ?? external.baseUrl)
    external.timeoutMs = normalizeTimeout(value.external?.timeoutMs ?? 8_000)
  }

  return {
    external,
    bearerToken,
    init,
    snapshot,
    replaceFromEvent,
  }
}

// Never persist the token in Pinia. A preview gateway URL must not receive the
// release token on the next launch (or change the release gateway at all).
const options = { tauri: { filterKeys: ['bearerToken'] } }
const regular = defineStore('market', setupMarket, options)
const preview = defineStore('market-preview', setupMarket, options)
let previewMode = false

export function selectMarketStorage(testing: boolean) {
  previewMode = testing
}

export function useMarketStore(pinia?: Pinia) {
  return previewMode ? preview(pinia) : regular(pinia)
}
