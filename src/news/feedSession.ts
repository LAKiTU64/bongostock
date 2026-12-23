import { reactive } from 'vue'

import type { ArticleIssue, ArticleResult, NewsEdition, NewsSection } from './newsService'

import { GatewayError } from '../market/gatewayTransport'
import { articleUrl, validArticle, validEdition } from './newsService'

export type UpdateMode = 'auto' | 'refresh' | 'more'

const pageInterval = 3000
const maxSecurities = 16

function feedRoute(section: NewsSection) {
  if (section === 'headlines' || section === 'wire') return { path: `/v1/news/feed?section=${section}` }
  const code = /^security:((?:SH|SZ)\d{6})$/.exec(section)?.[1]
  if (code) return { code, path: `/v1/news/security?code=${code}` }
}

function missingFromFeed(error: unknown) {
  return error instanceof GatewayError && error.status === 404 && error.message === '请先刷新资讯列表'
}

function articleIssue(error: unknown): ArticleIssue {
  if (!(error instanceof GatewayError)) {
    const message = error instanceof Error ? error.message : String(error)
    return /^(?:外接行情连接失败|读取外接行情响应失败)/.test(message) ? 'articleNetwork' : 'noArticle'
  }
  if (error.status === 401 || error.status === 403) return 'auth'
  if (error.status === 429) return 'slowDown'
  if (error.status === 405) return 'updateGateway'
  return 'noArticle'
}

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
export function createFeedSession(scope: string, request: (path: string) => Promise<unknown>, now = Date.now) {
  const editions = reactive<Partial<Record<NewsSection, NewsEdition>>>({})
  const pending = reactive<Partial<Record<NewsSection, boolean>>>({})
  const errors = reactive<Partial<Record<NewsSection, string>>>({})
  const nextCheck: Partial<Record<NewsSection, number>> = {}
  const nextPage: Partial<Record<NewsSection, number>> = {}
  const recent = new Set<NewsSection>()
  const reading = new Map<string, Promise<unknown>>()

  // Share concurrent reads within one account, but never cache their results here.
  function read(path: string) {
    const existing = reading.get(path)
    if (existing) return existing
    const next = request(path).finally(() => reading.delete(path))
    reading.set(path, next)
    return next
  }

  async function readArticle(section: NewsSection, id: string, current: () => boolean): Promise<ArticleResult> {
    const route = feedRoute(section)
    if (!scope || !route || !articleUrl(id) || !current()) return { issue: 'noArticle' }
    async function body(): Promise<ArticleResult> {
      const data = await read(`/v1/news/article?id=${id}`)
      return validArticle(data) ? { article: data } : { issue: 'noArticle' }
    }
    try {
      return await body()
    } catch (error) {
      if (!missingFromFeed(error) || !current()) return { issue: articleIssue(error) }
    }

    // A gateway restart can discard its article allowlist before our list expires.
    // Refill just the originating feed without replacing the visible edition,
    // its cursor or scroll position. Retry the same article at most once.
    let absent = false
    try {
      const fresh = await read(route.path)
      if (!current() || !validEdition(fresh, route.code)) return { issue: 'noArticle' }
      absent = fresh.status === 'ok' && !fresh.items.some(item => item.id === id)
      return await body()
    } catch (error) {
      return { issue: absent && missingFromFeed(error) ? 'notInFeed' : articleIssue(error) }
    }
  }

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
    const route = feedRoute(section)
    if (!route) {
      errors[section] = 'unsupported'
      return
    }
    if (route.code) touch(section)
    if (pending[section] || (mode === 'auto' && now() < (nextCheck[section] ?? 0))) return
    const cursor = editions[section]?.more
    if (mode === 'more' && !cursor) return
    pending[section] = true
    try {
      const data = mode === 'more' && cursor
        ? await olderPage(section, `${route.path}&more=${encodeURIComponent(cursor)}`, signal)
        : await read(route.path)
      if (!data && signal?.aborted) return
      if (!validEdition(data, route.code)) throw new Error('Invalid news response')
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

  return { scope, editions, errors, pending, update, readArticle }
}
