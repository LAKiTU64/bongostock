import { invoke } from '@tauri-apps/api/core'
import { warn } from '@tauri-apps/plugin-log'
import { onScopeDispose } from 'vue'

import { useSkinStore } from '@/stores/skin'

interface PendingSkin {
  id: string
  body: string
}

export function useMcpSkinRequests() {
  const skins = useSkinStore()
  let timer: ReturnType<typeof setInterval> | undefined
  let processing = false
  let disposed = false
  onScopeDispose(() => {
    disposed = true
    clearInterval(timer)
  })

  async function processNext() {
    if (processing || disposed) return
    processing = true
    try {
      const pending = await invoke<PendingSkin | null>('next_skin_request')
      if (!pending || disposed) return
      let result: { skinId: string } | { error: string }
      try {
        const request = JSON.parse(pending.body)
        const { kind } = request
        if (kind !== 'cat' && kind !== 'keyboard') throw new Error('invalidSkin')
        if (request.action === 'install') {
          const raw = typeof request.raw === 'string' ? request.raw : JSON.stringify(request.skin)
          if (typeof raw !== 'string') throw new Error('invalidSkin')
          const skin = await skins.applySource(raw, kind)
          result = { skinId: skin.id }
        } else if (request.action === 'apply' && typeof request.skinId === 'string') {
          await skins.applyInstalled(kind, request.skinId)
          result = { skinId: request.skinId }
        } else {
          throw new Error('invalidSkin')
        }
      } catch (error) {
        result = { error: error instanceof Error ? error.message : 'importFailed' }
      }
      await invoke('finish_skin_request', { id: pending.id, ...result })
    } catch (error) {
      void warn(`[skin] MCP request queue: ${String(error)}`)
    } finally {
      processing = false
    }
  }

  return () => {
    if (timer || disposed) return
    void processNext()
    timer = setInterval(processNext, 700)
  }
}
