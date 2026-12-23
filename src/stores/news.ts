import { defineStore } from 'pinia'
import { ref } from 'vue'

import { requestGateway } from '@/market/gatewayRequest'
import { createFeedSession } from '@/news/feedSession'

const MAX_LOCAL_IDS = 500

export const useNewsStore = defineStore('news', () => {
  const readIds = ref<string[]>([])
  let session: ReturnType<typeof createFeedSession> | undefined

  function getFeed(scope: string) {
    if (!session || session.scope !== scope) session = createFeedSession(scope, requestGateway)
    return session
  }

  function init() {
    readIds.value = [...new Set(readIds.value.filter(id => typeof id === 'string'))].slice(-MAX_LOCAL_IDS)
  }

  function markRead(scope: string, id: string) {
    const key = `${scope}:${id}`
    readIds.value = [...readIds.value.filter(item => item !== key), key].slice(-MAX_LOCAL_IDS)
  }

  return { readIds, init, markRead, getFeed }
})
