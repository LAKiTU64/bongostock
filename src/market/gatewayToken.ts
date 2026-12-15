import type { Pinia } from 'pinia'

import { appDataDir, join } from '@tauri-apps/api/path'
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs'
import { ref } from 'vue'

import { clearGatewayToken, loadGatewayToken, previewCredentials, saveGatewayToken } from '@/plugins/secret'
import { selectMarketStorage, useMarketStore } from '@/stores/market'

let preview = false
export const tokenStored = ref(false)

/** 写入系统凭据库成功之前保留旧文件，迁移失败不能丢掉现有 Token。 */
async function readLegacyToken(): Promise<string> {
  try {
    const path = await join(await appDataDir(), 'tauri-plugin-pinia', 'market.json')
    const parsed = JSON.parse(await readTextFile(path)) as Record<string, unknown>
    return typeof parsed.bearerToken === 'string' ? parsed.bearerToken.trim() : ''
  } catch {
    return ''
  }
}

async function removeLegacyToken() {
  const path = await join(await appDataDir(), 'tauri-plugin-pinia', 'market.json')
  const parsed = JSON.parse(await readTextFile(path)) as Record<string, unknown>
  if (!('bearerToken' in parsed)) return
  delete parsed.bearerToken
  await writeTextFile(path, JSON.stringify(parsed))
}

export async function syncGatewayToken(pinia?: Pinia) {
  preview = await previewCredentials()
  selectMarketStorage(preview)
  const store = useMarketStore(pinia)
  if (preview) {
    // The preview must never import, clear or migrate release credentials.
    store.bearerToken = await loadGatewayToken().catch(() => null) ?? ''
    tokenStored.value = Boolean(store.bearerToken)
    return
  }

  const legacy = await readLegacyToken()
  let stored: string | null
  try {
    stored = await loadGatewayToken()
  } catch {
    // 系统拒绝读取时不要覆盖已有凭据，也不要删除原文件。
    if (legacy) store.bearerToken = legacy
    tokenStored.value = false
    console.warn('[bongostock] 读取系统凭据失败，已保留原配置')
    return
  }

  if (stored) {
    store.bearerToken = stored
    tokenStored.value = true
  } else if (legacy) {
    store.bearerToken = legacy
    try {
      await saveGatewayToken(legacy)
      tokenStored.value = true
    } catch {
      tokenStored.value = false
      console.warn('[bongostock] 迁移 Token 失败，已保留原配置')
      return
    }
  } else {
    tokenStored.value = false
    return
  }

  if (legacy) {
    try {
      await removeLegacyToken()
    } catch {
      console.warn('[bongostock] Token 已存入系统凭据库，但旧配置字段清理失败')
    }
  }
}

export async function commitGatewayToken(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return
  await saveGatewayToken(trimmed)
  useMarketStore().bearerToken = trimmed
  tokenStored.value = true
  if (!preview) {
    await removeLegacyToken().catch(() => {})
  }
}

export async function forgetGatewayToken() {
  await clearGatewayToken()
  useMarketStore().bearerToken = ''
  tokenStored.value = false
  if (!preview) await removeLegacyToken().catch(() => {})
}
