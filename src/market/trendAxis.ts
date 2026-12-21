import type { IntradayPoint, StockKline, StockQuote, TrendSeries } from './marketService'

export function priceDigits(quote?: Pick<StockQuote, 'code' | 'name'>) {
  return quote && (/^(?:SH5\d{5}|SZ1[568]\d{4})$/.test(quote.code) || /ETF|LOF/i.test(quote.name)) ? 3 : 2
}

function validPrice(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0
}

// Daily bars can have compact dates. Use the last trading day strictly before
// the requested session, not a calendar offset or a fixed index from today.
function previousClose(bars: readonly StockKline[], date: string) {
  const session = date.replace(/-/g, '')
  let previous = ''
  let close: number | undefined
  for (const bar of bars) {
    const day = bar.date.replace(/-/g, '')
    if (/^\d{8}$/.test(day) && day < session && day > previous) {
      previous = day
      close = bar.close
    }
  }
  return validPrice(close) ? close : undefined
}

export function trendQuote(series: TrendSeries | undefined, bars: readonly StockKline[], quote?: StockQuote) {
  const latest = series?.points.at(-1)
  const price = validPrice(latest?.close) ? latest.close : quote?.now ?? 0
  const prior = validPrice(series?.preClose) ? series.preClose : latest && previousClose(bars, latest.date)
  const yesterday = prior ?? quote?.yesterday
  // A cached percentage is only valid for the price it came with.
  const percent = validPrice(yesterday) && price > 0
    ? price / yesterday - 1
    : quote?.now === price ? quote.percent : Number.NaN
  return { price, percent, yesterday }
}

export function trendAxis(points: readonly IntradayPoint[], bars: readonly StockKline[], yesterday: number | undefined, digits: number, code = '') {
  const first = points[0]
  if (!first) return
  // For indices the feed's "average" is not a traded average price.
  const showAverage = !/^(?:SH000|SZ399)\d{3}$/i.test(code)
  // Both feeds report *today's* previous close even on a multi-day response.
  const reference = first.date !== points.at(-1)?.date
    ? previousClose(bars, first.date)
    : validPrice(yesterday) ? yesterday : undefined

  let low = Infinity
  let high = -Infinity
  for (const p of points) {
    for (const value of [p.low, p.high, p.close, showAverage ? p.average : undefined]) {
      if (!validPrice(value)) continue
      low = Math.min(low, value)
      high = Math.max(high, value)
    }
  }
  if (!Number.isFinite(low)) return

  // Missing history: fit the data without labelling an invented previous close.
  const unit = 10 ** digits
  const center = Math.round((reference ?? (low + high) / 2) * unit)
  // Round outwards to whole ticks, ignoring floating point noise at tick edges.
  // Keep a flat open or a single tick from occupying the entire price plot.
  const distance = Math.max(high * unit - center, center - low * unit, center * 0.001, 2)
  const radius = Math.ceil(distance - 1e-8)
  const offsets = reference === undefined ? [radius, -radius] : [radius, 0, -radius]
  return {
    showAverage,
    min: (center - radius) / unit,
    max: (center + radius) / unit,
    reference: reference === undefined ? undefined : center / unit,
    ticks: offsets.map(offset => ({
      price: (center + offset) / unit,
      percent: reference === undefined ? undefined : offset / center,
    })),
    position: (price: number) => 0.5 + (center - price * unit) / (2 * radius),
  }
}
