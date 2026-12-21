import { reactive } from 'vue'

import type { NewsEdition, NewsSection } from './newsService'

import { GatewayError } from '../market/gatewayTransport'
import { validEdition } from './newsService'

export type UpdateMode = 'auto' | 'refresh' | 'more'

const pageInterval = 3000
const maxSecurities = 16

function waitForPage(delay: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    function finish() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, delay)
    signal?.addEventListener('abort', finish, { once: true })
  })
}

/** Public feed data lives only in this webview, across tab changes. Never persist it with read IDs. */
export function createFeedSession(scope: string, request: (path: string) => Promise<NewsEdition>, now = Date.now) {
  const editions = reactive<Partial<Record<NewsSection, NewsEdition>>>({})
  const pending = reactive<Partial<Record<NewsSection, boolean>>>({})
  const errors = reactive<Partial<Record<NewsSection, string>>>({})
  const nextCheck: Partial<Record<NewsSection, number>> = {}
  const nextPage: Partial<Record<NewsSection, number>> = {}
  const recent = new Set<NewsSection>()
  function touch(section: NewsSection) {
    recent.delete(section)
    recent.add(section)
    for (const key of recent) {
      if (recent.size <= maxSecurities) break
      if (pending[key] || key === section) continue
      recent.delete(key)
      delete editions[key]
      delete pending[key]
      delete errors[key]
      delete nextCheck[key]
      delete nextPage[key]
    }
  }
  async function olderPage(section: NewsSection, path: string, signal?: AbortSignal) {
    // Another client may have just advanced the shared gateway cursor.
    // Retry that specific cooldown once, never the account-wide rate limit.
    for (let attempt = 0; attempt < 2; attempt++) {
      const delay = (nextPage[section] ?? 0) - now()
      if (delay > 0 && !signal?.aborted) await waitForPage(delay, signal)
      if (signal?.aborted) return
      try {
        const data = await request(path)
        nextPage[section] = now() + pageInterval
        return data
      } catch (error) {
        if (!(error instanceof GatewayError) || error.status !== 429 || error.message !== '请稍后再试') throw error
        nextPage[section] = now() + pageInterval
        if (attempt > 0) throw error
      }
    }
  }

  async function update(section: NewsSection, mode: UpdateMode, signal?: AbortSignal) {
    if (!scope) return
    const code = section === 'headlines' || section === 'wire' ? undefined : section.slice('security:'.length)
    if (code !== undefined) {
      if (!/^(?:SH|SZ)\d{6}$/.test(code)) {
        errors[section] = 'unsupported'
        return
      }
      touch(section)
    }
    if (pending[section] || (mode === 'auto' && now() < (nextCheck[section] ?? 0))) return
    const cursor = editions[section]?.more
    if (mode === 'more' && !cursor) return
    const suffix = mode === 'more' && cursor ? `&more=${encodeURIComponent(cursor)}` : ''
    const path = code ? `/v1/news/security?code=${code}${suffix}` : `/v1/news/feed?section=${section}${suffix}`
    pending[section] = true
    try {
      const data = mode === 'more' ? await olderPage(section, path, signal) : await request(path)
      if (!data && signal?.aborted) return
      if (!validEdition(data, code)) throw new Error('Invalid news response')
      editions[section] = data
      errors[section] = ''
      // Reading a cached page must not indefinitely postpone a head refresh.
      const interval = section === 'headlines' ? 600_000 : 120_000
      const age = Math.max(0, now() - Date.parse(data.checkedAt))
      nextCheck[section] = now() + (data.status === 'ok' ? Math.max(60_000, interval - age) : 60_000)
    } catch (error) {
      const status = error instanceof GatewayError ? error.status : 0
      const edition = editions[section]
      if (status === 401 || (edition && now() - Date.parse(edition.checkedAt) >= 86_400_000)) delete editions[section]
      if ([404, 405].includes(status)) errors[section] = 'updateGateway'
      else if (status === 401) errors[section] = 'auth'
      else if (status === 429) errors[section] = 'slowDown'
      else errors[section] = 'unavailable'
      nextCheck[section] = now() + 60_000
    } finally {
      pending[section] = false
    }
  }

  return { scope, editions, errors, pending, update }
}
