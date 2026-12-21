import type { IntradayPoint, StockKline, TrendSeries } from './marketService'

export const SESSION_MINUTES = 240
const BUCKET_MINUTES = 5

export function readTurnover(value: unknown) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

// Both plots use the same exchange clock. Lunch occupies no horizontal space.
export function sessionMinuteOffset(time: string) {
  if (!/^\d{2}:[0-5]\d(?::\d{2})?$/.test(time)) return -1
  const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
  if (minutes >= 570 && minutes <= 690) return minutes - 570
  if (minutes > 780 && minutes <= 900) return minutes - 780 + 120
  return -1
}

function difference(current: number | null, previous: number | null) {
  return current !== null && previous !== null && current >= previous ? current - previous : null
}

export function tradingPoints(points: IntradayPoint[], source: TrendSeries['source'], volumeMode?: string) {
  const unique = new Map<string, IntradayPoint>()
  for (const point of points) {
    if (sessionMinuteOffset(point.time) >= 0) unique.set(point.date + point.time.slice(0, 5), point)
  }
  const rows = [...unique.values()].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
  // Gateways predating volumeMode returned Tencent's running totals. Never
  // infer the mode from the shape of the data: minute volumes can rise too.
  if (source !== 'tencent' || volumeMode !== undefined) return rows

  const latest = rows.at(-1)
  const minutes = rows.map((point, i) => {
    const minute = sessionMinuteOffset(point.time)
    if (minute === 0) return point
    const prev = rows[i - 1]
    if (prev?.date !== point.date || sessionMinuteOffset(prev.time) !== minute - 1)
      return { ...point, volume: null, amount: null }
    const amount = difference(point.amount, prev.amount)
    return {
      ...point,
      volume: difference(point.volume, prev.volume),
      amount: amount === null ? null : Math.round(amount * 100) / 100,
    }
  })
  if (latest) {
    minutes[minutes.length - 1] = { ...minutes.at(-1)!, sessionTotals: { volume: latest.volume, amount: latest.amount } }
  }
  return minutes
}

function median(values: (number | undefined)[]) {
  const valid = values.filter((n): n is number => n !== undefined).sort((a, b) => a - b)
  if (valid.length < 3) return
  return (valid[Math.floor(valid.length / 2)]! + valid[Math.floor((valid.length - 1) / 2)]!) / 2
}

// Include the opening print. A missing minute is not a zero-volume minute.
function total(day: (number | undefined)[], end: number) {
  let sum = 0
  for (let i = 0; i <= end; i++) {
    if (day[i] === undefined) return
    sum += day[i]!
  }
  return sum
}

function pastVolumes(history: TrendSeries, date: string) {
  const days = new Map<string, (number | undefined)[]>()
  for (const point of history.points) {
    if (point.date >= date) continue
    const slot = sessionMinuteOffset(point.time)
    if (slot < 0) continue
    const day = days.get(point.date) ?? []
    day[slot] = readTurnover(point.volume) ?? undefined
    days.set(point.date, day)
  }
  if (days.size < 3) return
  return [...days.keys()].sort().slice(-4).map(key => days.get(key)!)
}

// Keep only prior sessions, never today's numbers or a previously displayed
// multiple. A partial refresh must not displace a complete baseline.
export class VolumeBaselines {
  private readonly entries = new Map<string, (number | undefined)[][]>()

  clear() {
    this.entries.clear()
  }

  remember(series: TrendSeries) {
    const date = series.points.at(-1)?.date
    if (!date) return
    const days = pastVolumes(series, date)
    if (!days || days.some(day => day.filter(n => n !== undefined).length !== SESSION_MINUTES + 1)) return
    const key = `${series.code}:${series.source}:${date}`
    if ((this.entries.get(key)?.length ?? 0) > days.length) return
    this.entries.delete(key)
    this.entries.set(key, days)
    if (this.entries.size > 24) this.entries.delete(this.entries.keys().next().value!)
  }

  get(series: TrendSeries, date: string) {
    return this.entries.get(`${series.code}:${series.source}:${date}`)
  }
}

export function intradayVolume(current?: TrendSeries, history?: TrendSeries, now = Date.now(), cache?: VolumeBaselines) {
  const date = current?.points.at(-1)?.date
  if (!current || !date) return
  const past = cache?.get(current, date)
    ?? (history?.code === current.code && history.source === current.source ? pastVolumes(history, date) : undefined)
  const volumes: (number | undefined)[] = []
  const amounts: (number | undefined)[] = []
  const reference = new Map<number, number>()
  const open = Date.parse(`${date}T09:30:00+08:00`)
  let end = -1
  let cutoff = 0
  let totals: IntradayPoint['sessionTotals']
  for (const point of current.points) {
    if (point.date !== date) continue
    const slot = sessionMinuteOffset(point.time)
    const at = open + (slot + (slot > 120 ? 90 : 0)) * 60000
    if (slot < 0 || !Number.isFinite(at) || at > now) continue
    if (slot > end) {
      end = slot
      cutoff = at
      totals = point.sessionTotals
    }
    volumes[slot] = readTurnover(point.volume) ?? undefined
    amounts[slot] = readTurnover(point.amount) ?? undefined
    if (past) {
      const typical = median(past.map(day => day[slot]))
      if (typical !== undefined) reference.set(slot, typical)
    }
  }
  if (end < 0) return
  // A corrected cumulative amount is valid even when its minute delta is
  // unknown. Never use a later point's totals for an earlier cutoff.
  const lots = totals?.volume ?? total(volumes, end)
  const amount = totals?.amount ?? total(amounts, end)
  // Compare cumulative volumes, not the sum of per-minute medians.
  const base = past && end > 0 ? median(past.map(day => total(day, end))) : undefined
  const ratio = lots !== undefined && base !== undefined && base >= 10 * end ? lots / base : undefined
  return { date, cutoff, lots, amount, ratio, reference }
}

export function detailVolume(current: TrendSeries | undefined, history: TrendSeries | undefined, cache: VolumeBaselines, now = Date.now()) {
  const direct = intradayVolume(current, history, now, cache)
  if (!direct || !current || !history || current === history || current.code !== history.code) return direct
  if (history.points.at(-1)?.date !== direct.date || (direct.ratio !== undefined && direct.amount !== undefined)) return direct

  // A five-day request may have switched providers. Compare both sides on
  // that feed at exactly the same minute, never projecting its medians onto
  // the other feed's individual bars.
  const fallback = intradayVolume(history, history, direct.cutoff, cache)
  if (!fallback || fallback.cutoff !== direct.cutoff) return direct
  return {
    ...direct,
    lots: direct.lots ?? fallback.lots,
    amount: direct.amount ?? fallback.amount,
    ratio: direct.ratio ?? fallback.ratio,
  }
}

function compact(value: number, zh: boolean) {
  const units = zh ? ['万', '亿', '万亿'] : ['K', 'M', 'B', 'T']
  const step = zh ? 10000 : 1000
  let unit = ''
  for (const suffix of units) {
    if (value < step) break
    value /= step
    unit = suffix
  }
  return unit ? value.toFixed(2) + unit : String(Math.round(value))
}

export function volumeSummary(data: ReturnType<typeof intradayVolume>, zh: boolean) {
  if (!data) return []
  const { lots, amount, ratio } = data
  return [
    { label: zh ? '成交量' : 'Vol', value: lots === undefined ? '—' : compact(lots, zh) + (zh ? '手' : ' lots') },
    { label: zh ? '成交额' : 'Value', value: amount === undefined ? '—' : (zh ? '' : '¥') + compact(amount, zh) },
    { label: zh ? '同期' : 'Rel', value: ratio === undefined ? '—' : ratio > 0 && ratio < 0.01 ? '<0.01×' : `${ratio.toFixed(2)}×` },
  ]
}

interface Bar {
  x: number
  priceX: number
  width: number
  slot: number
  date: string
  time: string
  volume: number
  close: number
  reference: number
  typicalLots?: number
}

export function trendBars(points: IntradayPoint[], fiveDay: boolean, preClose: number, pointXs: number[], minuteWidth: number, referenceVolume?: Map<number, number>) {
  const slot = minuteWidth * (fiveDay ? BUCKET_MINUTES : 1)
  const bars: Bar[] = []
  let first = 0
  let total: number | null = 0
  for (let i = 0; i < points.length; i++) {
    const { date, time, close, volume } = points[i]!
    const minute = sessionMinuteOffset(time)
    // 09:30 joins 09:31–09:35. The next 47 buckets each cover five
    // consecutive trading minutes, with no bar for the lunch break.
    const end = fiveDay ? Math.max(1, Math.ceil(minute / BUCKET_MINUTES)) * BUCKET_MINUTES : minute
    const start = fiveDay ? (end === BUCKET_MINUTES ? 0 : end - BUCKET_MINUTES + 1) : minute
    if (volume === null || minute !== start + i - first) total = null
    else if (total !== null) total += volume

    const next = points[i + 1]
    if (next?.date === date && sessionMinuteOffset(next.time) <= end) continue

    // A live, unfinished bar is valid; a gap inside a historical bar isn't.
    if (total !== null && (!next || minute === end)) {
      const open = points[first]!.open
      const reference = fiveDay && start === 0 ? open : points[first - 1]?.close ?? (preClose || open)
      const priceX = pointXs[i]!
      const x = fiveDay ? priceX + (end - minute - BUCKET_MINUTES / 2) * minuteWidth : priceX
      const typicalLots = fiveDay ? undefined : referenceVolume?.get(minute)
      bars.push({ date, time, close, reference, volume: total, x, priceX, width: slot * 0.84, slot, typicalLots })
    }
    first = i + 1
    total = 0
  }
  return scaleBars(bars)
}

export function dailyBars(rows: StockKline[], centers: number[], slot: number, width: number) {
  return scaleBars(rows.flatMap(({ date, close, open, volume }, i) => volume === null
    ? []
    : [{
        date,
        time: '',
        close,
        reference: open,
        volume,
        x: centers[i]!,
        priceX: centers[i]!,
        width,
        slot,
      }]))
}

function scaleBars(bars: Bar[]) {
  const peak = Math.max(0, ...bars.map(bar => bar.volume))
  return bars.map(bar => ({
    ...bar,
    direction: bar.close > bar.reference ? 'up' : bar.close < bar.reference ? 'down' : 'flat',
    height: bar.volume > 0 ? Math.max(1.6, 97 * bar.volume / peak) : 0,
  }))
}

export function barAt<T extends Bar>(bars: readonly T[], x: number) {
  // Do not snap into a missing minute or the future part of today's chart.
  return bars.find(bar => x >= bar.x - bar.slot / 2 && x < bar.x + bar.slot / 2)
}
