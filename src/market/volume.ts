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

  return rows.map((point, i) => {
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
}

export function trendBars(points: IntradayPoint[], fiveDay: boolean, preClose: number, pointXs: number[], minuteWidth: number) {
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
      bars.push({ date, time, close, reference, volume: total, x, priceX, width: slot * 0.84, slot })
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

export function barAt(bars: Bar[], x: number) {
  // Do not snap into a missing minute or the future part of today's chart.
  return bars.find(bar => x >= bar.x - bar.slot / 2 && x < bar.x + bar.slot / 2)
}
