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

export function exchangeStamp(at: number) {
  return new Date(at + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
}
export function signedPercent(n: number) {
  return `${(n > 0 ? '+' : '') + n.toFixed(2)}%`
}
export function priceText(price: number) {
  return price > 0 ? price.toFixed(3).replace(/0$/, '') : '—'
}
export function alertLabel(e: Alert, zh: boolean) {
  const items: string[] = []
  const up = e.direction > 0
  if (e.targets) {
    items.push((zh ? (up ? '突破 ' : '跌破 ') : (up ? 'Above ' : 'Below ')) + e.targets.map(priceText).join(' / '))
  }
  if (e.reversal) {
    items.push((zh ? (e.reversal.percent > 0 ? '反弹 ' : '回落 ') : (e.reversal.percent > 0 ? 'Rebound ' : 'Pullback ')) + signedPercent(e.reversal.percent))
  }
  if (e.rapid) items.push(e.rapid.minutes + (zh ? '分钟 ' : 'm ') + signedPercent(e.rapid.percent))
  if (e.daily) items.push(`${(zh ? '日内 ' : 'Day ') + (e.daily > 0 ? '+' : '') + e.daily}%`)
  if (e.volumeRatio) items.push(`${(zh ? '量增 ' : 'Vol ') + e.volumeRatio}×`)
  return items.join(' · ')
}

export function shouldSignal(prev: MonitorHead | undefined, current: MonitorHead, now: number) {
  return Boolean(prev && current.seq > prev.seq && current.seq > current.read && !current.quiet
    && current.latest >= now - 45_000 && current.latest <= now + 15_000)
}
