import { exchangeStamp } from '../market/monitor'

export interface NewsSecurityContext {
  code: string
  name: string
}

export type NewsSection = 'headlines' | 'wire' | `security:${string}`
export const headlineTopics = ['market', 'sectors', 'companies', 'domestic', 'international', 'industry'] as const
export type HeadlineTopic = typeof headlineTopics[number]
export interface FeedStory {
  id: string
  title: string
  summary: string
  source: string
  publishedAt: string
  codes: string[]
  topics?: HeadlineTopic[]
}

export interface NewsEdition {
  items: FeedStory[]
  checkedAt: string
  status: 'ok' | 'partial' | 'stale'
  more: string
}

export type ArticleBlock
  = | { kind: 'paragraph' | 'heading', text: string, emphasis?: [number, number][] }
    | { kind: 'image', alt: string }

export interface NewsArticle {
  source: string
  blocks: ArticleBlock[]
}

export type ArticleIssue = 'articleNetwork' | 'notInFeed' | 'noArticle' | 'slowDown' | 'auth' | 'updateGateway'
export type ArticleResult = { article: NewsArticle, issue?: never } | { article?: never, issue: ArticleIssue }
export type ArticleReader = (current: () => boolean) => Promise<ArticleResult>

export interface DispatchPreview {
  id: string
  pending: boolean
  source?: string
  paragraphs?: ReturnType<typeof articleRuns>
  issue?: ArticleIssue
}

export interface NewsImage {
  mime: string
  base64: string
}

const dayMs = 86_400_000

function newsDay(at: number) {
  return exchangeStamp(at).slice(0, 10)
}

export function nextNewsDay(now: number) {
  return Date.parse(`${newsDay(now)}T00:00:00+08:00`) + dayMs
}

// One formatter per panel and calendar day. Lists show recency, while the
// open story always retains the publication minute, including for older news.
export function createNewsTimeFormatter(now: number, locale: string, yesterdayLabel: string) {
  const today = newsDay(now)
  const yesterday = newsDay(now - dayMs)
  const options = { timeZone: 'Asia/Shanghai', month: 'short', day: 'numeric' } as const
  const monthDay = new Intl.DateTimeFormat(locale, options)
  const yearMonthDay = new Intl.DateTimeFormat(locale, { ...options, year: 'numeric' })

  return (iso: string) => {
    const at = Date.parse(iso)
    const stamp = exchangeStamp(at)
    const day = stamp.slice(0, 10)
    const time = stamp.slice(11)
    if (day === today) return { label: time, narrow: time, detail: time, time }

    const date = monthDay.format(at)
    const year = day.slice(0, 4)
    const crossYear = year !== today.slice(0, 4)
    const fullDate = crossYear ? yearMonthDay.format(at) : date
    const label = day === yesterday ? yesterdayLabel : fullDate
    const narrow = crossYear && day !== yesterday ? `${year}\n${date}` : label
    return { label, narrow, detail: `${fullDate} ${time}`, time }
  }
}

export type NewsTimeFormatter = ReturnType<typeof createNewsTimeFormatter>

export function searchableStories(headlines: FeedStory[], wire: FeedStory[], term: string) {
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
  const match = normalize(term)
  const seen = new Set<string>()
  return [...headlines, ...wire].filter((item) => {
    const title = newsDay(Date.parse(item.publishedAt)) + normalize(item.title)
    if (seen.has(item.id) || seen.has(title)) return false
    if (match && ![item.title, item.summary, ...item.codes].some(s => normalize(s).includes(match))) return false
    seen.add(item.id)
    seen.add(title)
    return true
  }).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
}

// A bare six-digit number may be a price, quantity or a ticker on another exchange.
export function mentionsSecurity(text: string, security: NewsSecurityContext) {
  const normalize = (value: string) => value.normalize('NFKC').toUpperCase().replace(/\s+/g, '')
  const name = normalize(security.name)
  const code = security.code.toUpperCase()
  if (name.length >= 2 && name !== '---' && name !== code && name !== code.slice(2) && normalize(text).includes(name)) return true
  if (!/^(?:SH|SZ)\d{6}$/.test(code)) return false
  const qualified = new RegExp(`(?:^|[^A-Z0-9])(?:${code}|${code.slice(2)}\\.${code.slice(0, 2)})(?![A-Z0-9])`, 'i')
  return qualified.test(text.normalize('NFKC'))
}

// Group only a narrow, explicit price event. Similar names, related sectors
// and later moves (e.g. 10% vs limit up) are not interchangeable.
function moveKey(item: FeedStory) {
  if (item.codes.length !== 1) return ''
  const title = item.title.normalize('NFKC').trim().replace(/[。!]$/, '')
  const match = /^(?:([^,;:!?]{1,24})[,:]\s*)?([\u3400-\u9FFFA-Z0-9*·-]{2,15})(开盘(?:一字)?[涨跌]停|[涨跌][逾超]\d+(?:\.\d+)?%)$/i.exec(title)
  if (!match || /[涨跌停%0-9]|辟谣|澄清|否认|更正|传闻|昨日|有望|预计/.test(match[1] ?? '')) return ''
  const move = match[3]!.replace('开盘一字', '开盘').replace('逾', '超')
  return [newsDay(Date.parse(item.publishedAt)), item.codes[0], match[2], move].join(':')
}

export function groupReports(items: FeedStory[]) {
  const rows: { item: FeedStory, others: FeedStory[] }[] = []
  const latest = new Map<string, typeof rows[number]>()
  for (const item of items) {
    const key = moveKey(item)
    const row = key ? latest.get(key) : undefined
    if (row && Math.abs(Date.parse(row.item.publishedAt) - Date.parse(item.publishedAt)) <= 600_000) {
      row.others.push(item)
      continue
    }
    const next = { item, others: [] }
    rows.push(next)
    if (key) latest.set(key, next)
  }
  return rows
}

// A short dispatch fits in the list. Longer pieces, images and sections
// benefit from a separate reader. Decide on the actual body, not its summary.
export function compactDispatch(article: NewsArticle) {
  if (article.blocks.length > 2) return
  let length = 0
  const runs: ReturnType<typeof articleRuns> = []
  for (const block of article.blocks) {
    if (block.kind !== 'paragraph') return
    length += block.text.length
    if (length > 175) return
    runs.push(...articleRuns(block.text, block.emphasis))
  }
  return runs.length && runs.length <= 3 ? runs : undefined
}

// Keep legal text and figures intact. Split only long blocks, at sentence boundaries.
export function paragraphs(text: string) {
  const output: string[] = []
  for (const part of text.split(/\n+/)) {
    let rest = part.trim()
    while (rest.length > 105) {
      const match = /[。！？][”」』】）]?/.exec(rest.slice(55))
      if (!match) break
      const end = 55 + match.index + match[0].length
      if (rest.length - end < 20) break
      output.push(rest.slice(0, end))
      rest = rest.slice(end).trim()
    }
    if (rest) output.push(rest)
  }
  return output
}

export function articleRuns(text: string, emphasis: [number, number][] = []) {
  let offset = 0
  return paragraphs(text).map((part) => {
    const start = text.indexOf(part, offset)
    offset = start + part.length
    const runs: { text: string, strong: boolean }[] = []
    let from = start
    for (const [a, b] of emphasis) {
      const end = Math.min(offset, b)
      const begin = Math.max(from, a)
      if (begin >= end) continue
      if (begin > from) runs.push({ text: text.slice(from, begin), strong: false })
      runs.push({ text: text.slice(begin, end), strong: true })
      from = end
    }
    if (from < offset) runs.push({ text: text.slice(from, offset), strong: false })
    return runs
  })
}

export function articleUrl(id: string) {
  return typeof id === 'string' && /^\d{18}$/.test(id) ? `https://finance.eastmoney.com/a/${id}.html` : ''
}

export function newsImage(data: NewsImage): string {
  if (!data || !['image/jpeg', 'image/png', 'image/webp'].includes(data.mime)
    || typeof data.base64 !== 'string' || !/^[\w+/]+={0,2}$/.test(data.base64)) {
    return ''
  }
  return `data:${data.mime};base64,${data.base64}`
}

export function validArticle(raw: unknown): raw is NewsArticle {
  const data = raw as NewsArticle | undefined
  return !!data && typeof data.source === 'string' && Array.isArray(data.blocks) && data.blocks.length > 0
    && data.blocks.every((block) => {
      if (!block) return false
      if (block.kind === 'image') return typeof block.alt === 'string'
      if ((block.kind !== 'heading' && block.kind !== 'paragraph') || typeof block.text !== 'string' || !block.text.trim()) return false
      return block.emphasis === undefined || (Array.isArray(block.emphasis)
        && block.emphasis.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isInteger)
          && pair[0] >= 0 && pair[0] < pair[1] && pair[1] <= block.text.length))
    })
}

export function validEdition(raw: unknown, securityCode?: string): raw is NewsEdition {
  const value = raw as NewsEdition | undefined
  return !!value && Array.isArray(value.items) && value.items.length <= 400
    && (value.items.length > 0 || (!!securityCode && !value.more))
    && typeof value.checkedAt === 'string' && Number.isFinite(Date.parse(value.checkedAt)) && typeof value.more === 'string'
    && ['ok', 'partial', 'stale'].includes(value.status)
    && value.items.every(item => item && !!articleUrl(item.id)
      && typeof item.title === 'string' && !!item.title && typeof item.source === 'string'
      && typeof item.summary === 'string' && Array.isArray(item.codes)
      && (!securityCode || (item.codes.length === 1 && item.codes[0] === securityCode))
      && (item.topics === undefined || (Array.isArray(item.topics) && item.topics.every(key => headlineTopics.includes(key))))
      && item.codes.every(code => typeof code === 'string' && /^(?:SZ|SH)\d{6}$/.test(code))
      && typeof item.publishedAt === 'string' && Number.isFinite(Date.parse(item.publishedAt)))
}
