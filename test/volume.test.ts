import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

import type { IntradayPoint, StockKline } from '../src/market/marketService'

import { barAt, dailyBars, readTurnover, sessionMinuteOffset, tradingPoints, trendBars } from '../src/market/volume'

function point(time: string, volume: number | null, date = '2026-12-15', close = 8): IntradayPoint {
  return {
    date,
    time,
    timestamp: `${date} ${time}`,
    volume,
    amount: volume === null ? null : volume * 800,
    open: 8,
    close,
    high: close,
    low: close,
    average: 8,
  }
}

function tradingDay(date: string) {
  return Array.from({ length: 241 }, (_, i) => {
    const time = new Date(Date.UTC(2026, 11, 15, 9, 30 + i + (i > 120 ? 90 : 0))).toISOString().slice(11, 16)
    return point(time, i, date)
  })
}

function bars(points: IntradayPoint[], fiveDay = false) {
  const dates = [...new Set(points.map(p => p.date))]
  const xs = points.map(p => 4 + (dates.indexOf(p.date) * 240 + sessionMinuteOffset(p.time)) / dates.length)
  return trendBars(points, fiveDay, 7.99, xs, 1 / dates.length)
}

test('new gateway minutes and Eastmoney are not differenced; only legacy Tencent is cumulative', () => {
  const samples = [point('09:30', 2160), point('09:31', 13902), point('09:32', 19567)]
  const minutes = tradingPoints(samples, 'tencent')
  assert.deepEqual(minutes.map(p => p.volume), [2160, 11742, 5665])
  assert.deepEqual(tradingPoints(minutes, 'tencent', 'minute'), minutes)
  assert.deepEqual(tradingPoints(minutes, 'eastmoney'), minutes)
  assert.deepEqual(minutes.map(p => p.average), [8, 8, 8])
})

test('legacy intraday totals respect lunch, day boundaries, missing minutes and corrections', () => {
  const samples = [
    point('09:30', 1, '2026-12-16'),
    point('13:00', 100),
    point('11:30', 100),
    point('13:01', 104),
    point('13:01', 105),
    point('13:03', 222),
    point('13:04', 223),
    point('13:05', 3),
    point('15:06', 9999),
    point('09:29', 1),
  ]
  const points = tradingPoints(samples, 'tencent')
  assert.deepEqual(points.map(p => p.volume), [null, 5, null, 1, null, 1])
  assert.deepEqual(points.map(p => sessionMinuteOffset(p.time)), [120, 121, 123, 124, 125, 0])
})

test('intraday aligns with the session clock, and distinguishes an empty slot from a zero', () => {
  assert.deepEqual([0, '0', '1.5', '', ' ', null, -1, undefined, '—', Number.NaN, Infinity].map(readTurnover), [0, 0, 1.5, null, null, null, null, null, null, null, null])
  const rows = bars([point('09:30', 10), point('09:31', 0), point('09:32', null), point('13:01', 7, undefined, 7.9)])
  assert.deepEqual(rows.map(r => r.x), [4, 5, 125])
  assert.deepEqual(rows.map(r => r.direction), ['up', 'flat', 'down'])
  assert.equal(rows[0]?.height, 97)
  assert.equal(barAt(rows, 5)?.volume, 0)
  assert.equal(barAt(rows, 6), undefined)
  assert.equal(barAt(rows, 243), undefined)
  assert.equal(barAt(rows, 125.1)?.time, '13:01')
  assert.equal(bars([point('09:30', 0)])[0]?.height, 0)
})

test('five days have 240 aligned bars without lost or double-counted volume', () => {
  const points = ['09', '10', '11', '14', '15'].flatMap(day => tradingDay(`2026-12-${day}`))
  const rows = bars(points, true)
  assert.equal(rows.length, 240)
  for (let i = 0; i < 5; i++) {
    const group = rows.slice(i * 48, (i + 1) * 48)
    assert.equal(group[0]?.volume, 15)
    assert.equal(group[0]?.x, 4.5 + i * 48)
    assert.equal(group[23]?.time, '11:30')
    assert.equal(group[24]?.time, '13:05')
    assert.equal(group[24]?.volume, 121 + 122 + 123 + 124 + 125)
    assert.equal(group[47]?.time, '15:00')
    assert.equal(group.reduce((sum, row) => sum + row.volume, 0), 241 * 120)
  }
})

test('a broken five-minute bucket leaves a hole and a live bucket stays in its slot', () => {
  const points = tradingDay('2026-12-15').slice(0, 13)
  points[2]!.volume = null
  const result = bars(points, true)
  assert.deepEqual(result.map(r => [r.x, r.time, r.volume]), [[11.5, '09:40', 40], [16.5, '09:42', 23]])
  assert.equal(barAt(result, 6), undefined)
  assert.deepEqual(bars(points.filter((_, i) => i !== 2), true), result)
  assert.deepEqual(bars(points.slice(0, 9).concat(tradingDay('2026-12-16').slice(0, 2)), true).map(r => r.volume), [1])
})

test('daily bars line up with candles even if a row has no volume', () => {
  const rows: StockKline[] = [point('', 118, '2026-12-11', 8.01), point('', null, '2026-12-14'), point('', 89, '2026-12-15', 7.99)]
  const daily = dailyBars(rows, [44, 124, 204], 80, 7)
  assert.deepEqual(daily.map(r => [r.x, r.volume, r.direction]), [[44, 118, 'up'], [204, 89, 'down']])
  assert.equal(barAt(daily, 108), undefined)
})
