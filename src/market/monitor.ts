export interface Target { id: string, direction: number, price: number }
export interface Star {
  code: string
  name: string
  price: number
  prev: number
  at: number
  targets: Target[]
}
export interface Alert {
  id: number
  code: string
  name: string
  at: number
  price: number
  percent: number
  direction: number
  rapid?: { minutes: number, percent: number }
  reversal?: { from: number, percent: number }
  breakout?: { from: number, percent: number }
  episode?: { kind: 'move' | 'range', start: number }
  silent?: true
  daily?: number
  targets?: number[]
}
export interface MonitorSettings {
  rapid: boolean
  reversal: boolean
  daily: boolean
  quiet: boolean
  sensitivity: 'low' | 'normal' | 'high'
}
export interface MonitorHead {
  seq: number
  read: number
  quiet: boolean
  count: number
  latest: number
  signal?: { id: number, at: number } | null
}
export interface MonitorSnapshot extends MonitorHead {
  stars: Star[]
  settings: MonitorSettings
  oldestDay?: string
  events: Alert[]
}

export function exchangeStamp(at: number, seconds = false) {
  return new Date(at + 8 * 3600000).toISOString().slice(0, seconds ? 19 : 16).replace('T', ' ')
}

export type MonitorFilter = 'all' | 'price' | 'up' | 'down'

export function alertsByDay(events: readonly Alert[]) {
  const days = new Map<string, Alert[]>()
  for (const event of events) {
    const day = exchangeStamp(event.at).slice(0, 10)
    const rows = days.get(day)
    if (rows) rows.push(event)
    else days.set(day, [event])
  }
  return days
}

// useMonitor supplies newest first, including the event ID tie-breaker.
// Filter before grouping so the time, count and ordering describe the same set.
export function groupAlerts(events: readonly Alert[], filter: MonitorFilter) {
  const groups = new Map<string, { latest: Alert, records: Alert[] }>()
  for (const event of events) {
    if (filter === 'price' && !event.targets?.length) continue
    if (filter === 'up' && event.direction <= 0) continue
    if (filter === 'down' && event.direction >= 0) continue
    const group = groups.get(event.code)
    if (group) group.records.push(event)
    else groups.set(event.code, { latest: event, records: [event] })
  }
  return [...groups.values()]
}

export interface AlertEpisode {
  kind: 'single' | 'move' | 'range'
  latest: Alert
  first: Alert
  records: Alert[]
}

const minute = 60_000
const independent = (e: Alert) => !!(e.daily || e.targets?.length)

// Older gateways / retained logs have no episode metadata. Reconstruct only
// the visible time groups; never infer a breakout or a pet cue from history.
function historicalEpisodes(records: readonly Alert[]) {
  const tags = new Map<number, NonNullable<Alert['episode']>>()
  const recent: Alert[] = []
  let previous: Alert | undefined
  let start = 0
  let ranging = false
  for (let i = records.length - 1; i >= 0; i--) {
    const e = records[i]!
    if (independent(e)) continue
    if (e.episode) break
    if (!previous || e.at - previous.at >= 5 * minute) {
      recent.length = 0
      ranging = false
    }
    if (!ranging) {
      if (!previous || previous.direction !== e.direction || e.at - start > minute) start = e.at
      while (recent.length && e.at - recent[0]!.at > 5 * minute) recent.shift()
      recent.push(e)
      let turns = 0
      for (let j = 1; j < recent.length; j++) {
        if (recent[j]!.direction !== recent[j - 1]!.direction) turns++
      }
      if (turns >= 2) {
        ranging = true
        start = tags.get(recent[0]!.id)!.start
      }
    }
    tags.set(e.id, { kind: ranging ? 'range' : 'move', start })
    previous = e
  }
  return tags
}

// A single stock/day, newest first. The last tick knows where a confirmed
// range began. Walking backwards preserves older records and their chart IDs.
// Directional filters deliberately expose raw hits, not invented one-sided ranges.
export function alertEpisodes(records: readonly Alert[], filter: MonitorFilter): AlertEpisode[] {
  const rows: AlertEpisode[] = []
  const history = filter === 'all' ? historicalEpisodes(records) : undefined
  let active: AlertEpisode | undefined
  let start = 0
  for (const e of records) {
    const tag = filter === 'all' && !independent(e) ? e.episode ?? history?.get(e.id) : undefined
    if (tag && active && e.at >= start) {
      active.first = e
      active.records.push(e)
      continue
    }
    const row: AlertEpisode = { kind: tag?.kind ?? 'single', first: e, latest: e, records: [e] }
    rows.push(row)
    if (tag) {
      active = row
      start = tag.start
    }
  }
  return rows
}

export function episodeTime(row: AlertEpisode) {
  if (row.records.length === 1) return exchangeStamp(row.latest.at, true).slice(11)
  const from = exchangeStamp(row.first.at).slice(11)
  const to = exchangeStamp(row.latest.at).slice(11)
  return from === to ? from : `${from}–${to}`
}

export function alertQuote(latest: Alert, star?: Star) {
  // Never mix the latest session's quote with a different day's movement.
  if (star && star.at >= latest.at && star.price > 0 && star.prev > 0
    && exchangeStamp(star.at).slice(0, 10) === exchangeStamp(latest.at).slice(0, 10)) {
    return { price: star.price, percent: (star.price / star.prev - 1) * 100 }
  }
  return { price: latest.price, percent: latest.percent }
}

export function signedPercent(n: number) {
  return `${(n > 0 ? '+' : '') + n.toFixed(2)}%`
}
export function priceText(price: number) {
  return price > 0 ? price.toFixed(3).replace(/0$/, '') : '—'
}
export function alertReasons(e: Alert, zh: boolean) {
  const items: string[] = []
  const up = e.direction > 0
  if (e.targets?.length) {
    items.push((zh ? (up ? '突破 ' : '跌破 ') : (up ? 'Above ' : 'Below ')) + e.targets.map(priceText).join(' / '))
  }
  if (e.breakout) {
    const label = e.breakout.percent > 0 ? (zh ? '突破上沿' : 'Above range') : (zh ? '跌破下沿' : 'Below range')
    items.push(`${label} ${signedPercent(e.breakout.percent)}`)
  }
  if (e.reversal) {
    items.push((zh ? (e.reversal.percent > 0 ? '反弹 ' : '回落 ') : (e.reversal.percent > 0 ? 'Rebound ' : 'Pullback ')) + signedPercent(e.reversal.percent))
  }
  if (e.rapid) items.push(e.rapid.minutes + (zh ? '分钟 ' : 'm ') + signedPercent(e.rapid.percent))
  if (e.daily) items.push(`${(zh ? '日内 ' : 'Day ') + (e.daily > 0 ? '+' : '') + e.daily}%`)
  return items
}

export function alertLabel(e: Alert, zh: boolean) {
  return alertReasons(e, zh).join(' · ')
}

function latestSignal(head: MonitorHead) {
  return head.signal === undefined ? { id: head.seq, at: head.latest } : head.signal
}

export function hasUnreadSignal(head: MonitorHead | undefined) {
  return !!head && !head.quiet && (latestSignal(head)?.id ?? 0) > head.read
}

export function shouldSignal(prev: MonitorHead | undefined, current: MonitorHead, now: number) {
  const signal = latestSignal(current)
  return Boolean(prev && signal && signal.id > prev.seq && hasUnreadSignal(current)
    && signal.at >= now - 45_000 && signal.at <= now + 15_000)
}
