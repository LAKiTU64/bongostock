import { GatewayError } from './gatewayTransport'

export type AnalysisKind = 'trend' | 'finance'
export interface EvidenceTable {
  title: string
  columns: string[]
  rows: string[][]
}
interface Reference {
  title: string
  date: string
  publishedAt?: string
  url: string
  excerpt: string
}
interface Facts {
  code: string
  kind: AnalysisKind
  asOf: string
  published?: string
  business?: string
  metrics: (number | null)[]
  overview: string
  tables: EvidenceTable[]
  references: Reference[]
}
interface Review {
  reportId?: string
  analysisAt?: string
  generatedAt?: string
  marketAt?: string
  outdated?: boolean
  markdown?: string
  partial?: boolean
  title?: string
  paragraphs?: string[]
  findings?: { heading: string, text: string, sources: number[] }[]
  tables?: EvidenceTable[]
  comparison?: EvidenceTable
  references: Reference[]
}
type Issue = 'disabled' | 'unauthorized' | 'balance' | 'unavailable' | 'invalid' | 'busy'
  | 'empty' | 'limit' | 'filtered' | 'interrupted' | 'timeout' | 'partial'
  | 'upgrade' | 'stale' | 'data' | 'auth' | 'connection' | 'insufficient' | 'waiting'
export interface AnalysisView {
  busy: boolean
  thinking?: boolean
  canStart?: boolean
  facts?: Facts
  review?: Review
  issue?: Issue
}
export type AnalysisPost = (request: { code: string, kind: AnalysisKind } & (
  | { action: 'facts' }
  | { action: 'analyze' | 'status', revision: string }
  | { action: 'reanalyze', revision: string, reportId: string }
)) => Promise<unknown>

export function canAnalyze(code: string) {
  return /^(?:SH(?:60[0135]|688)|SZ(?:00[0-3]|30[01]))\d{3}$/.test(code)
}

const minute = 60000
const day = 1440 * minute
const offset = 8 * 60 * minute

function timestamp(value?: string) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    ? Date.parse(value)
    : Number.NaN
}

export function reportTime(value?: string, full = false) {
  const at = timestamp(value)
  if (!Number.isFinite(at)) return ''
  const local = new Date(at + offset).toISOString().replace('T', ' ')
  return full ? `${local.slice(0, 19)} UTC+8` : local.slice(5, 16).replace('-', '/')
}

// This is a local reading hint, not a TTL or a reason to issue a request.
// An intraday snapshot ages while the exchange is open, not over lunch.
// The one-day backstop also covers non-trading days and late announcements.
export function reportOutdated(kind: AnalysisKind, review: Review | undefined, now: number) {
  if (review?.outdated === true) return true
  const generated = timestamp(review?.generatedAt)
  if (!Number.isFinite(generated) || now < generated) return false
  if (kind === 'finance') return now - generated >= 7 * day
  const market = timestamp(review?.marketAt)
  const observed = Number.isFinite(market) ? market : timestamp(review?.analysisAt)
  const basis = Number.isFinite(observed) ? Math.min(observed, generated) : generated
  if (now - basis >= day) return true
  let elapsed = 0
  const midnight = Math.floor((basis + offset) / day) * day - offset
  for (let date = midnight; date <= now; date += day) {
    const weekday = new Date(date + offset).getUTCDay()
    if (weekday === 0 || weekday === 6) continue
    if (basis < date + 905 * minute && now >= date + 905 * minute) return true
    for (const [start, end] of [[570, 690], [780, 900]]) {
      elapsed += Math.max(0, Math.min(now, date + end * minute) - Math.max(basis, date + start * minute))
    }
  }
  return elapsed >= 30 * minute
}

const publishers = ['stcn.com', 'cnstock.com', 'cs.com.cn', 'zqrb.cn', 'cls.cn', 'yicai.com', '21jingji.com', 'eastmoney.com', '10jqka.com.cn', 'finance.sina.com.cn', 'caixin.com', 'sse.com.cn', 'szse.cn', 'cninfo.com.cn', 'sfccn.com', 'nbd.com.cn', 'xinhuanet.com', 'news.cn', 'people.com.cn', 'gov.cn']

export function analysisSource(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.port && !url.username && !url.password
      && !/(?:^|\.)(?:guba|caifuhao|blog|talk|tousu)\./.test(url.hostname)
      && publishers.some(d => url.hostname === d || url.hostname.endsWith(`.${d}`))) {
      return url.href
    }
  } catch { /* Keep textual evidence if an external link is invalid. */ }
}

function validTable(t: EvidenceTable) {
  return t && typeof t.title === 'string' && Array.isArray(t.columns) && t.columns.every(s => typeof s === 'string')
    && Array.isArray(t.rows) && t.rows.every(row => Array.isArray(row)
      && row.length === t.columns.length && row.every(s => typeof s === 'string'))
}
function validRef(r: Reference) {
  return r && [r.title, r.date, r.excerpt, r.url].every(s => typeof s === 'string')
}
function validRefs(rows: Reference[]) {
  return Array.isArray(rows) && rows.every(validRef)
}

// Only the gateway's evidence panel may open sources. Render link captions
// as text, never create a link, fetch an image, or interpret embedded HTML.
export const analysisMarkdown = {
  options: { html: false, linkify: false, breaks: true },
  plugins: [(md: { renderer: { rules: Record<string, unknown> } }) => {
    const skip = () => ''
    Object.assign(md.renderer.rules, { link_open: skip, link_close: skip, image: skip })
  }],
}

// The report in the free response can also be a cited source, this time
// with an excerpt. Preserve the latter and its link to the relevant findings.
export function evidenceSources(view: AnalysisView) {
  const { facts, review } = view
  const refs = [...review?.references ?? [], ...facts?.references ?? []]
  return refs.flatMap((item, index) => {
    if (refs.findIndex(r => r.url === item.url) !== index) return []
    const headings = review?.findings?.filter(f => f.sources.includes(index)).map(f => f.heading).filter(Boolean) ?? []
    return [{ ...item, headings: [...new Set(headings)] }]
  })
}

export function evidenceTables(view: AnalysisView) {
  const { facts, review } = view
  const [first, ...rest] = facts?.tables ?? []
  const extra = review?.tables ?? []
  const live = review?.marketAt ? extra.slice(0, 2) : []
  return [
    ...live,
    ...(first ? [first] : []),
    ...(review?.comparison ? [review.comparison] : []),
    ...extra.slice(live.length),
    ...rest.filter(t => t.rows.length < 20),
    ...rest.filter(t => t.rows.length >= 20),
  ]
}

function validLegacyReview(r?: Review) {
  if (!r || typeof r.title !== 'string' || !Array.isArray(r.paragraphs) || !r.paragraphs.length
    || !r.paragraphs.every(s => typeof s === 'string' && s.trim()) || !validRefs(r.references)
    || (r.tables !== undefined && (!Array.isArray(r.tables) || !r.tables.every(validTable)))
    || (r.comparison && !validTable(r.comparison))) {
    return false
  }
  if (r.findings === undefined) return true
  return Array.isArray(r.findings) && r.findings.length === r.paragraphs.length
    && r.findings.every(f => f && typeof f.heading === 'string' && typeof f.text === 'string' && f.text.trim()
      && Array.isArray(f.sources) && f.sources.every(i => Number.isInteger(i) && i >= 0 && i < r.references.length))
}

function parseResult(raw: unknown, code: string, kind: AnalysisKind, revision?: string) {
  const p = raw as { facts: Facts, revision: string, state: string, manual?: boolean, review?: Review, reason?: string }
  const f = p?.facts
  if (f?.code !== code || f.kind !== kind || typeof p.revision !== 'string' || !/^[a-f0-9]{64}$/.test(p.revision)
    || (revision && revision !== p.revision) || !/^\d{4}-\d\d-\d\d$/.test(f.asOf)
    || !Array.isArray(f.metrics) || f.metrics.length !== 3 || !f.metrics.every(v => v === null || Number.isFinite(v))
    || typeof f.overview !== 'string' || !Array.isArray(f.tables) || !f.tables.every(validTable)
    || !validRefs(f.references) || !['available', 'disabled', 'pending', 'ready', 'failed'].includes(p.state)) {
    throw new Error('Invalid analysis')
  }
  if (p.state === 'ready' || (p.state === 'pending' && p.review)) {
    const r = p.review
    if (typeof r?.markdown === 'string' && r.markdown.trim()) {
      // Extras must never veto a readable answer or introduce model links.
      const review: Review = {
        markdown: r.markdown,
        partial: r.partial === true,
        outdated: r.outdated === true,
        reportId: typeof r.reportId === 'string' && /^[a-f0-9]{32}$/.test(r.reportId) ? r.reportId : undefined,
        generatedAt: reportTime(r.generatedAt) ? r.generatedAt : undefined,
        analysisAt: reportTime(r.analysisAt) ? r.analysisAt : undefined,
        marketAt: kind === 'trend' && reportTime(r.marketAt) ? r.marketAt : undefined,
        references: Array.isArray(r.references) ? r.references.filter(validRef) : [],
        tables: Array.isArray(r.tables) ? r.tables.filter(validTable) : [],
        comparison: r.comparison && validTable(r.comparison) ? r.comparison : undefined,
      }
      return { ...p, review }
    }
    if (!validLegacyReview(r)) throw new Error('Invalid interpretation')
    if (r && (r.markdown !== undefined || r.partial !== undefined)) {
      return { ...p, review: { ...r, markdown: undefined, partial: undefined } }
    }
  }
  return p
}

function generationIssue(reason: string | undefined): Issue {
  switch (reason) {
    case 'unauthorized':
    case 'balance':
    case 'busy':
    case 'invalid':
    case 'empty':
    case 'limit':
    case 'filtered':
    case 'interrupted':
    case 'timeout': return reason
    default: return 'unavailable'
  }
}

function errorIssue(error: unknown, hasFacts: boolean): Issue {
  if (error instanceof GatewayError) {
    switch (error.status) {
      case 404:
      case 405: return 'upgrade'
      case 401:
      case 403: return 'auth'
      case 409: return 'stale'
      case 422: return 'insufficient'
      case 429: return 'busy'
    }
  }
  return hasFacts ? 'unavailable' : 'data'
}

// Loading and polling are read-only. The sole way to start a paid job is the
// separate analyze method with a version returned by a manual-capable server.
export function createAnalysisSession(
  code: string,
  kind: AnalysisKind,
  publish: (view: AnalysisView) => void,
) {
  let generation = 0
  let revision = ''
  let current: AnalysisView = { busy: false }

  function set(view: AnalysisView) {
    current = view
    publish(view)
  }

  async function request(action: 'facts' | 'analyze', post: AnalysisPost, active: () => boolean) {
    if (current.busy || !active() || !canAnalyze(code)) return
    if (action === 'analyze' && (!current.canStart || !revision)) return
    const id = ++generation
    const previous = current
    const version = action === 'facts' ? undefined : revision
    set({ ...previous, busy: true, thinking: action === 'analyze', canStart: false, issue: undefined })
    try {
      const reportId = previous.review?.reportId
      const result = await post(action === 'facts'
        ? { action, code, kind }
        : reportId
          ? { action: 'reanalyze', code, kind, revision, reportId }
          : { action, code, kind, revision })
      if (id !== generation) return
      let response = parseResult(result, code, kind, version)
      revision = response.revision
      // A job outlives its tab. Reopening attaches to it via facts/status, not
      // another analyze. Each status read can wait up to 12s at the gateway.
      let reattached = false
      for (let reads = 0; response.state === 'pending'; reads++) {
        // Allow the full four-minute thinking budget plus evidence retrieval.
        const review = response.review ?? (version ? previous.review : undefined)
        if (!active() || reads >= 22) return set({ busy: false, facts: response.facts, review, issue: 'waiting' })
        if (!current.thinking || current.facts !== response.facts) {
          set({ busy: true, thinking: true, facts: response.facts, review })
        }
        try {
          const next = await post({ action: 'status', code, kind, revision })
          if (id !== generation) return
          response = parseResult(next, code, kind, revision)
        } catch (error) {
          // Another reader may have refreshed the daily data after the job
          // finished. Reattach once via a read, never replay the paid click.
          if (id !== generation || !active() || reattached || !(error instanceof GatewayError) || error.status !== 409) throw error
          reattached = true
          const latest = await post({ action: 'facts', code, kind })
          if (id !== generation) return
          response = parseResult(latest, code, kind)
          revision = response.revision
        }
      }
      const { facts, state, reason } = response
      if (state === 'ready') {
        const { review } = response
        // Only a server-issued report ID authorizes replacement of a
        // complete result. Older gateways keep their original read-only UI.
        const replaceable = review?.markdown && review.reportId
        if (!review?.partial && !replaceable) return set({ busy: false, facts, review })
        const issue = reason ? generationIssue(reason) : review?.partial ? 'partial' : undefined
        return set({ busy: false, facts, review, issue, canStart: response.manual === true && issue !== 'balance' && issue !== 'unauthorized' })
      }
      if (state === 'disabled') return set({ busy: false, facts, issue: 'disabled' })
      if (response.manual !== true) return set({ busy: false, facts, issue: 'upgrade' })
      if (state === 'available') return set({ busy: false, facts, canStart: true })
      const issue = generationIssue(reason)
      set({ busy: false, facts, issue, canStart: issue !== 'balance' && issue !== 'unauthorized' })
    } catch (error) {
      if (id !== generation) return
      // An ambiguous transport failure is not permission to resubmit.
      const { facts, review } = current
      set({ busy: false, facts, review, issue: errorIssue(error, !!facts) })
    }
  }

  return {
    load: (post: AnalysisPost, active: () => boolean) => request('facts', post, active),
    analyze: (post: AnalysisPost, active: () => boolean) => request('analyze', post, active),
    cancel() {
      generation++
      revision = ''
      current = { busy: false }
    },
  }
}

export function metricText(value: number | null, isAmount: boolean, zh: boolean) {
  if (value === null) return '—'
  if (!isAmount) return `${(value > 0 ? '+' : '') + value.toFixed(2)}%`
  // The server sends CNY 10,000. Preserve small values and keep big ones
  // within the same third of the compact panel.
  const large = Math.abs(value) >= 10000
  const n = zh ? (large ? value / 10000 : value) : (large ? value / 100000 : value / 100)
  const unit = zh ? (large ? ' 亿' : ' 万') : (large ? 'B' : 'M')
  const digits = Math.abs(n) < 1 && n !== 0 ? 2 : large && Math.abs(n) < 1000 ? 2 : 0
  return n.toLocaleString(zh ? 'zh-CN' : 'en-US', { maximumFractionDigits: digits }) + unit
}
