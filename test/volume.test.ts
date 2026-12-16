import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

import type { IntradayPoint, StockKline } from '../src/market/marketService'

import { barAt, dailyBars, detailVolume, intradayVolume, readTurnover, sessionMinuteOffset, tradingPoints, trendBars, VolumeBaselines, volumeSummary } from '../src/market/volume'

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

function sessions() {
  const past = ['09', '10', '11', '14'].flatMap((day, i) => tradingDay(`2026-12-${day}`)
    .map(p => ({ ...p, volume: [80, 90, 110, 5000][i]! })))
  const points = tradingDay('2026-12-15').map(p => ({ ...p, volume: 100, amount: 80000 }))
  const base = { code: 'SH600703', name: '测试', source: 'tencent' as const, preClose: 8 }
  return { current: { ...base, points }, history: { ...base, points: [...past, ...points] } }
}

test('cumulative volume and CNY include the opening print, not unfinished minutes or earlier days', () => {
  const { current, history } = sessions()
  current.points[30]!.volume = 850
  current.points[30]!.amount = 680000
  current.points[31]!.volume = 50000
  const now = Date.parse('2026-12-15T10:00:25+08:00')
  const view = intradayVolume(history, history, now)!
  assert.equal(view.lots, 3850)
  assert.equal(view.amount, 3080000)
  assert.equal(view.ratio, 3850 / 3100)
  assert.equal(view.reference.size, 31)
  assert.equal(view.reference.get(30), 100)
  assert.deepEqual(volumeSummary(view, true), [
    { label: '成交量', value: '3850手' },
    { label: '成交额', value: '308.00万' },
    { label: '同期', value: '1.24×' },
  ])
})

test('a shifted trade washes out once both days include it; the baseline is the median of daily totals', () => {
  const { current, history } = sessions()
  for (const p of history.points) p.volume = 100
  for (const [i, slot] of [30, 30, 45, 60, 60].entries()) history.points[i * 241 + slot]!.volume += 10000
  const view = intradayVolume(current, history, Date.parse('2026-12-15T10:30:15+08:00'))!
  assert.equal(view.lots, 16100)
  assert.equal(view.ratio, 1)
})

test('lunch does not add a minute or reset cumulative totals; partial and thin series are not shrinkage', () => {
  const { current, history } = sessions()
  const at = (time: string) => intradayVolume(current, history, Date.parse(`2026-12-15T${time}:00+08:00`))
  assert.equal(at('09:30')?.lots, 100)
  assert.equal(at('09:30')?.ratio, undefined)
  assert.equal(at('11:30')?.lots, 12100)
  assert.equal(at('13:00')?.lots, 12100)
  assert.equal(at('13:01')?.lots, 12200)
  assert.equal(at('13:01')?.ratio, 1)
  assert.equal(at('15:00')?.lots, 24100)
  assert.equal(intradayVolume(current, { ...history, points: history.points.slice(241) }, Infinity)?.ratio, 100 / 110)
  assert.equal(intradayVolume(current, { ...history, points: history.points.slice(482) }, Infinity)?.ratio, undefined)
  for (const p of history.points) {
    if (p.date < '2026-12-15') p.volume = 2
  }
  assert.equal(at('15:00')?.ratio, undefined)
})

test('amount, volume and comparison fail independently; missing values never become zeros', () => {
  const { current, history } = sessions()
  const view = intradayVolume(current, undefined, Infinity)!
  assert.deepEqual(volumeSummary(view, true).map(v => v.value), ['2.41万手', '1928.00万', '—'])
  const noAmount = { ...current, points: current.points.map(p => p.time === '09:45' ? { ...p, amount: null } : p) }
  assert.deepEqual(volumeSummary(intradayVolume(noAmount, history, Infinity), true).map(v => v.value), ['2.41万手', '—', '1.00×'])
  const noVolume = { ...current, points: current.points.map(p => p.time === '09:45' ? { ...p, volume: null } : p) }
  assert.deepEqual(volumeSummary(intradayVolume(noVolume, history, Infinity), true).map(v => v.value), ['—', '1928.00万', '—'])
  const zero = { ...current, points: current.points.map(p => ({ ...p, volume: 0, amount: 0 })) }
  assert.deepEqual(volumeSummary(intradayVolume(zero, history, Infinity), true).map(v => v.value), ['0手', '0', '0.00×'])
  const large = { ...view, lots: 392842230, amount: 632448778158.1, ratio: 0.82985 }
  assert.deepEqual(volumeSummary(large, true).map(v => v.value), ['3.93亿手', '6324.49亿', '0.83×'])
  assert.deepEqual(volumeSummary(large, false).map(v => v.value), ['392.84M lots', '¥632.45B', '0.83×'])
  assert.equal(volumeSummary({ ...large, amount: 1.2e12 }, true)[1]?.value, '1.20万亿')
  assert.deepEqual(volumeSummary(undefined, true), [])
})

test('corrections preserve provider totals only at their own timestamp and do not affect bar heights', () => {
  const { current, history } = sessions()
  const points = [
    point('09:30', 100),
    { ...point('09:31', 0), amount: null, sessionTotals: { volume: 100, amount: 79998.25 } },
  ]
  const data = { ...current, points }
  const partial = intradayVolume(data, history, Date.parse('2026-12-15T09:30:45+08:00'))
  assert.equal(partial?.amount, 80000)
  const end = intradayVolume(data, history, Infinity)!
  assert.equal(end.amount, 79998.25)
  assert.equal(end.lots, 100)
  assert.equal(end.ratio, 0.5)
  assert.equal(bars(points).at(-1)?.volume, 0)
  const legacy = tradingPoints([point('09:30', 100), { ...point('09:31', 100), amount: 79998.25 }], 'tencent')
  assert.equal(legacy.at(-1)?.amount, null)
  assert.equal(intradayVolume({ ...current, points: legacy }, history, Infinity)?.amount, 79998.25)
})

test('reopening a symbol reuses prior sessions, never yesterday’s ratio or a different feed', () => {
  const cache = new VolumeBaselines()
  const { current, history } = sessions()
  cache.remember(history)
  assert.equal(detailVolume(current, undefined, cache, Infinity)?.ratio, 1)
  const fresh = { ...current, points: current.points.map(p => ({ ...p, volume: 40 })) }
  const partial = { ...history, points: history.points.slice(482) }
  cache.remember(partial)
  assert.equal(detailVolume(fresh, partial, cache, Infinity)?.ratio, 0.4)
  assert.equal(detailVolume({ ...fresh, source: 'eastmoney' }, undefined, cache, Infinity)?.ratio, undefined)
  assert.equal(detailVolume({ ...fresh, code: 'SZ000001' }, undefined, cache, Infinity)?.ratio, undefined)
  assert.equal(detailVolume({ ...fresh, points: tradingDay('2026-12-16') }, undefined, cache, Infinity)?.ratio, undefined)
  cache.clear()
  assert.equal(detailVolume(fresh, undefined, cache, Infinity)?.ratio, undefined)
})

test('failover compares one aligned five-day series without mixing feed units, dates or symbols', () => {
  const { current, history } = sessions()
  const cache = new VolumeBaselines()
  const other = { ...current, source: 'eastmoney' as const, points: current.points.map(p => ({ ...p, volume: 9999 })) }
  const now = Date.parse('2026-12-15T10:00:32+08:00')
  const through = (time: string) => ({ ...history, points: history.points.filter(p => p.date < '2026-12-15' || p.time <= time) })
  const result = detailVolume(other, through('10:00'), cache, now)!
  assert.equal(result.reference.size, 0)
  assert.equal(result.ratio, 1)
  assert.equal(result.lots, 9999 * 31)
  assert.equal(detailVolume(other, through('09:59'), cache, now)?.ratio, undefined)
  assert.equal(detailVolume(other, { ...history, code: 'SZ000001' }, cache, now)?.ratio, undefined)
  assert.equal(detailVolume(other, { ...history, points: history.points.slice(0, 964) }, cache, now)?.ratio, undefined)
  const gap = { ...current, points: current.points.filter(p => p.time !== '09:59') }
  assert.equal(detailVolume(gap, through('10:00'), cache, now)?.lots, 3100)
  assert.equal(detailVolume(gap, through('09:59'), cache, now)?.ratio, undefined)
})

test('historical volumes remain available on bar hover without compressing the actual bars', () => {
  const points = [point('11:28', 100), point('11:29', null), point('11:30', 200), point('13:01', 20), point('13:02', 10)]
  const ref = new Map([118, 119, 120, 121, 122].map(i => [i, 2000]))
  const rows = trendBars(points, false, 8, [1, 2, 3, 4, 5], 1, ref)
  assert.equal(rows[0]?.typicalLots, 2000)
  assert.deepEqual(rows.map(bar => bar.height), bars(points).map(bar => bar.height))
  assert.equal(rows[1]?.height, 97)
})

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
