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
  daily?: number
  targets?: number[]
  volumeRatio?: number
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
  if (e.reversal) {
    items.push((zh ? (e.reversal.percent > 0 ? '反弹 ' : '回落 ') : (e.reversal.percent > 0 ? 'Rebound ' : 'Pullback ')) + signedPercent(e.reversal.percent))
  }
  if (e.rapid) items.push(e.rapid.minutes + (zh ? '分钟 ' : 'm ') + signedPercent(e.rapid.percent))
  if (e.daily) items.push(`${(zh ? '日内 ' : 'Day ') + (e.daily > 0 ? '+' : '') + e.daily}%`)
  return items
}

export function alertLabel(e: Alert, zh: boolean) {
  const items = alertReasons(e, zh)
  if (e.volumeRatio) items.push(`${(zh ? '量增 ' : 'Vol ') + e.volumeRatio}×`)
  return items.join(' · ')
}

export function shouldSignal(prev: MonitorHead | undefined, current: MonitorHead, now: number) {
  return Boolean(prev && current.seq > prev.seq && current.seq > current.read && !current.quiet
    && current.latest >= now - 45_000 && current.latest <= now + 15_000)
}
