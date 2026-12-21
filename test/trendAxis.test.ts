import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

import type { IntradayPoint, StockKline, TrendSeries } from '../src/market/marketService'

import { priceDigits, trendAxis, trendQuote } from '../src/market/trendAxis'

function point(close: number, date = '2026-12-16'): IntradayPoint {
  return {
    date,
    time: '09:30',
    timestamp: `${date} 09:30`,
    open: close,
    close,
    low: close,
    high: close,
    average: close,
    volume: 1,
    amount: null,
  }
}

const history: StockKline[] = [point(1.209, '20261209'), point(1.216, '2026-12-10'), point(1.218, '2026-12-15')]
const series: TrendSeries = {
  code: 'SZ159593',
  name: 'A50ETF平安',
  preClose: 1.218,
  source: 'tencent',
  points: [point(1.216), point(1.204), point(1.215)],
}

test('intraday keeps an entirely falling session below previous close', () => {
  const axis = trendAxis(series.points, [], series.preClose, 3)!
  assert.deepEqual([axis.max, axis.reference, axis.min], [1.232, 1.218, 1.204])
  assert.deepEqual(axis.ticks.map(tick => tick.price), [1.232, 1.218, 1.204])
  assert.deepEqual(axis.ticks.map(tick => (tick.percent! * 100).toFixed(2)), ['1.15', '0.00', '-1.15'])
  assert.equal(axis.position(1.218), 0.5)
  assert.equal(axis.position(1.204), 1)
  assert.ok(series.points.every(p => axis.position(p.close) > 0.5))
})

test('five-day axis uses the prior session, not the opening print or today’s previous close', () => {
  const points = [point(1.214, '2026-12-10'), point(1.225, '2026-12-11'), point(1.198, '2026-12-14'), ...series.points]
  const axis = trendAxis(points, [...history].reverse(), series.preClose, 3)!
  assert.deepEqual([axis.max, axis.reference, axis.min], [1.225, 1.209, 1.193])
  assert.deepEqual(axis.ticks.map(tick => (tick.percent! * 100).toFixed(2)), ['1.32', '0.00', '-1.32'])
  assert.equal(axis.position(1.225), 0)
  assert.ok(axis.position(1.215) < 0.5)
  assert.equal(trendAxis(points.slice(1), history, series.preClose, 3)?.reference, 1.216)
})

test('a missing prior session never turns the latest close or the first print into a five-day baseline', () => {
  const points = [point(1.21, '2026-12-10'), ...series.points]
  const axis = trendAxis(points, history.slice(1), series.preClose, 3)!
  assert.equal(axis.reference, undefined)
  assert.equal(axis.ticks.length, 2)
  assert.ok(axis.ticks.every(tick => tick.percent === undefined))
  assert.ok(axis.min <= 1.204 && axis.max >= 1.216)
  assert.equal(trendAxis([], [], undefined, 2), undefined)
})

test('a one-sided rally includes minute extremes and averages without rounding them out of view', () => {
  const axis = trendAxis([{ ...point(10.08), high: 10.16, average: 10.034 }], [], 10, 2)!
  assert.deepEqual([axis.min, axis.max], [9.84, 10.16])
  assert.ok(axis.position(10.08) < 0.5)
  const avg = trendAxis([{ ...point(10), average: 10.081 }], [], 10, 2)!
  assert.equal(avg.max, 10.09)
  assert.ok(avg.position(10.081) > 0)
})

test('index trends omit the feed average from both the plot and its scale', () => {
  const points = [
    { ...point(3613.73), average: 3694.951 },
    { ...point(3626.33), high: 3635.61, average: 3685.21 },
  ]
  for (const code of ['SH000001', 'SH000300', 'SH000688', 'SZ399001', 'SZ399006']) {
    const axis = trendAxis(points, [], 3619.74, 2, code)!
    assert.equal(axis.showAverage, false)
    assert.deepEqual([axis.min, axis.reference, axis.max], [3603.87, 3619.74, 3635.61])
    assert.equal(axis.position(3619.74), 0.5)
  }
})

test('multi-day index trends ignore low averages even without a prior close', () => {
  const points = [{ ...point(3010, '2026-12-10'), average: 2900 }, point(3020)]
  const axis = trendAxis(points, [point(3000, '20261209')], 3010, 2, 'SZ399006')!
  assert.equal(axis.showAverage, false)
  assert.deepEqual([axis.min, axis.reference, axis.max], [2980, 3000, 3020])
  const fallback = trendAxis(points, [], 3010, 2, 'SZ399006')!
  assert.deepEqual([fallback.min, fallback.reference, fallback.max], [3010, undefined, 3020])
})

test('stocks and ETFs still include the average, even when their digits match an index', () => {
  for (const code of ['SZ000001', 'SH600000', 'SZ159593', 'SH510300']) {
    const axis = trendAxis([{ ...point(10), average: 10.2 }], [], 10, 2, code)!
    assert.equal(axis.showAverage, true)
    assert.equal(axis.max, 10.2)
  }
})

test('a flat opening and a single tick keep a finite, symmetric minimum range', () => {
  const flat = trendAxis([point(1.21)], [], 1.21, 3)!
  assert.deepEqual([flat.min, flat.max, flat.position(1.21)], [1.208, 1.212, 0.5])
  assert.equal(trendAxis([point(1.211)], [], 1.21, 3)?.position(1.211), 0.25)
  assert.equal(trendAxis([point(3000)], [], 3000, 2)?.max, 3003)
})

test('the headline uses the latest chart price and its daily change, including when a different view was opened first', () => {
  const quote = { code: series.code, name: series.name, now: 1.216, yesterday: 1.218, percent: -0.0016, high: 1.216, low: 1.204 }
  const latest = trendQuote(series, [], quote)
  assert.equal(latest.price, 1.215)
  assert.equal((latest.percent * 100).toFixed(2), '-0.25')
  assert.deepEqual(trendQuote({ ...series, preClose: 0 }, history), latest)
  assert.deepEqual(trendQuote({ ...series, preClose: 0 }, [], quote), latest)
  assert.equal(trendQuote(undefined, [], quote).price, quote.now)
})

test('fund prices use three decimals without giving inexpensive stocks an extra digit', () => {
  assert.equal(priceDigits(series), 3)
  assert.equal(priceDigits({ code: 'SH510300', name: '沪深300' }), 3)
  assert.equal(priceDigits({ code: 'SH600703', name: '三安光电' }), 2)
  assert.equal(priceDigits({ code: 'SH000001', name: '上证指数' }), 2)
})

test('a missing previous close neither invents a centre line nor reuses a different price’s change', () => {
  const quote = { code: series.code, name: series.name, now: 1.216, yesterday: 0, percent: -0.0016, high: 1.216, low: 1.204 }
  const latest = trendQuote({ ...series, preClose: 0 }, [], quote)
  assert.ok(Number.isNaN(latest.percent))
  assert.equal(trendAxis(series.points, [], latest.yesterday, 3)?.reference, undefined)
  assert.equal(trendQuote(undefined, [], quote).percent, quote.percent)
})
