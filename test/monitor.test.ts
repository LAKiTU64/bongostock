import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'

import { commitGatewayToken, forgetGatewayToken, syncGatewayToken, tokenStored } from '../src/market/gatewayToken'
import { alertEpisodes, alertLabel, alertQuote, alertReasons, alertsByDay, episodeTime, exchangeStamp, groupAlerts, hasUnreadSignal, priceText, shouldSignal, signedPercent } from '../src/market/monitor'
import { useMarketStore } from '../src/stores/market'

test('the pet only signals a fresh unread event, never an initial sync, replay, future tick or muted account', () => {
  const now = Date.parse('2026-12-15T10:15:00+08:00')
  const prev = { seq: 4, read: 3, count: 1, latest: now - 120_000, quiet: false }
  const fresh = { ...prev, seq: 5, latest: now }
  assert.equal(shouldSignal(prev, fresh, now), true)
  assert.equal(shouldSignal(undefined, fresh, now), false)
  assert.equal(shouldSignal(fresh, fresh, now), false)
  assert.equal(shouldSignal(prev, { ...fresh, quiet: true }, now), false)
  assert.equal(shouldSignal(prev, { ...fresh, read: 5 }, now), false)
  assert.equal(shouldSignal(prev, fresh, now + 60_000), false)
  assert.equal(shouldSignal(prev, fresh, now - 60_000), false)
})

test('silent updates advance the log without waking the pet or restoring a cleared dot', () => {
  const now = Date.parse('2026-12-15T10:15:00+08:00')
  const prev = { seq: 3, read: 3, latest: now - 10_000, count: 2, quiet: false }
  const silent = { ...prev, seq: 4, latest: now, signal: { id: 3, at: prev.latest } }
  assert.equal(shouldSignal(prev, silent, now), false)
  assert.equal(hasUnreadSignal(silent), false)
  assert.equal(hasUnreadSignal({ ...silent, read: 2 }), true)
  assert.equal(hasUnreadSignal({ ...silent, signal: null }), false)
  // A newer quiet tick from another stock in the same poll must not hide a target.
  const batch = { ...silent, seq: 6, signal: { id: 5, at: now - 5000 } }
  assert.equal(shouldSignal(silent, batch, now), true)
  assert.equal(shouldSignal(batch, { ...batch, seq: 7 }, now), false)
  assert.equal(shouldSignal(silent, { ...batch, read: 5 }, now), false)
  assert.equal(shouldSignal(silent, { ...batch, signal: { id: 5, at: now - 60_000 } }, now), false)
  assert.equal(hasUnreadSignal({ ...batch, quiet: true }), false)
})

const at = Date.parse('2026-12-15T10:15:00+08:00')
function movement(id: number, seconds: number, direction = 1) {
  return {
    id,
    at: at + seconds * 1000,
    name: '测试',
    code: 'SH600703',
    price: 20 + 0.1 * id,
    direction,
    percent: direction,
    rapid: { minutes: 1, percent: direction },
  }
}

test('confirmation regroups previous moves, retaining exact hits, independent orders and daily levels', () => {
  const first = { ...movement(1, 0), episode: { kind: 'move' as const, start: at } }
  const exit = { ...movement(7, 200), episode: { kind: 'move' as const, start: at + 200_000 }, breakout: { from: 20.5, percent: 0.98 } }
  const range = { kind: 'range' as const, start: at }
  const events = [
    exit,
    { ...movement(6, 160), episode: range },
    { ...movement(5, 130), daily: 3 },
    { ...movement(4, 100, -1), targets: [20.4] },
    { ...movement(3, 90), episode: range },
    { ...movement(2, 40, -1), episode: { kind: 'move' as const, start: at + 40_000 } },
    first,
  ]
  const rows = alertEpisodes(events, 'all')
  assert.deepEqual(rows.map(r => r.records.map(e => e.id)), [[7], [6, 3, 2, 1], [5], [4]])
  assert.equal(rows[1]!.kind, 'range')
  assert.equal(rows[1]!.first, first)
  assert.equal(rows[1]!.latest, events[1])
  assert.equal(episodeTime(rows[1]!), '10:15–10:17')
  assert.equal(alertReasons(exit, true)[0], '突破上沿 +0.98%')
  assert.equal(alertReasons({ ...exit, breakout: { from: 20.5, percent: -0.91 } }, false)[0], 'Below range -0.91%')
  for (const filter of ['up', 'down', 'price'] as const) {
    const matching = groupAlerts(events, filter)[0]!.records
    const filtered = alertEpisodes(matching, filter)
    assert.ok(filtered.every(r => r.records.length === 1))
    assert.deepEqual(filtered.map(r => r.latest), matching)
  }
})

test('historical records work without gateway metadata; one 60s merge never extends indefinitely', () => {
  const rows = alertEpisodes([movement(4, 61), movement(3, 60), movement(2, 30), movement(1, 0)], 'all')
  assert.deepEqual(rows.map(r => r.records.length), [1, 3])
  assert.equal(episodeTime(rows[1]!), '10:15–10:16')
  assert.equal(rows[1]!.latest.price, 20.3)
  const old = [movement(1, 0), movement(2, 20, -1), movement(3, 30), movement(4, 55, -1)]
  const top = movement(5, 90)
  const history = alertEpisodes([{ ...top, episode: { kind: 'move', start: top.at } }, ...old.reverse()], 'all')
  assert.deepEqual(history.map(r => r.records.length), [1, 4])
  assert.equal(episodeTime(history[1]!), '10:15')
  assert.deepEqual(alertEpisodes([movement(3, 301), movement(2, 200, -1), movement(1, 0)], 'all').map(r => r.records.length), [1, 1, 1])
})

test('a volatile session presents two time ranges and a separate daily marker, without dropping raw details', () => {
  const times = [0, 30, 51, 90, 99, 141, 159, 171, 198, 237, 279, 351, 420, 480, 609, 630, 759, 789, 801, 861, 1020, 1122, 1980, 2100, 2172, 2250]
  const signs = '+--++--++-+-+---+++-+-+-+-'
  const records = times.map((s, i) => i === 0 ? { ...movement(1, s), daily: 3 } : movement(i + 1, s, signs[i] === '+' ? 1 : -1)).reverse()
  const rows = alertEpisodes(records, 'all')
  assert.deepEqual(rows.map(r => r.records.length), [4, 21, 1])
  assert.deepEqual(rows.map(r => r.kind), ['range', 'range', 'single'])
  assert.deepEqual(rows.flatMap(r => r.records), records)
})

test('chart markers use exchange time rather than device time; rapid and price hits share one row', () => {
  const at = Date.parse('2026-12-15T02:15:59Z')
  assert.equal(exchangeStamp(at), '2026-12-15 10:15')
  assert.equal(signedPercent(2.371), '+2.37%')
  assert.equal(priceText(3.5), '3.50')
  assert.equal(priceText(1.231), '1.231')
  const alert = {
    id: 3,
    name: '测试',
    code: 'SH600703',
    at,
    direction: -1,
    price: 19.5,
    percent: 1,
    targets: [19.8, 19.51],
    rapid: { minutes: 5, percent: -2.5 },
    volumeComparison: { minutes: 5 as const, lots: 1500, typicalLots: 500, sessions: 4 },
  }
  assert.equal(alertLabel(alert, true), '跌破 19.80 / 19.51 · 5分钟 -2.50%')
  assert.equal(alertLabel(alert, false), 'Below 19.80 / 19.51 · 5m -2.50%')
  const legacy = { ...alert, volumeComparison: undefined, volumeRatio: 3 }
  assert.equal(alertLabel(legacy, true), '跌破 19.80 / 19.51 · 5分钟 -2.50%')
  assert.equal(alertLabel(legacy, false), 'Below 19.80 / 19.51 · 5m -2.50%')
  assert.deepEqual(alertReasons(alert, true), ['跌破 19.80 / 19.51', '5分钟 -2.50%'])
})

test('monitor groups by code within the exchange date and filter, not the security name or minute', () => {
  const at = Date.parse('2026-12-15T05:11:39Z')
  const a = { id: 4, at, name: '测试', code: 'SZ000066', price: 13.62, percent: -3.06, direction: 1 }
  const b = { ...a, id: 3, code: 'SH600703', direction: -1, targets: [14, 13.7] }
  const first = { ...a, id: 2, at: at - 30000, direction: -1 }
  const days = alertsByDay([a, b, first, { ...a, id: 1, at: at - 86400000 }])
  assert.deepEqual([...days.keys()], ['2026-12-15', '2026-12-14'])
  const rows = days.get('2026-12-15')!
  const all = groupAlerts(rows, 'all')
  assert.deepEqual(all.map(g => g.latest.code), [a.code, b.code])
  assert.deepEqual(all[0]!.records.map(r => exchangeStamp(r.at, true).slice(11)), ['13:11:39', '13:11:09'])
  assert.deepEqual(groupAlerts(rows, 'up').map(g => g.latest), [a])
  assert.deepEqual(groupAlerts(rows, 'down').map(g => g.latest), [b, first])
  assert.deepEqual(groupAlerts(rows, 'price').map(g => g.records.length), [1])
  assert.deepEqual(groupAlerts([], 'all'), [])
})

test('quote uses the latest same-session tick, never a stale tick or another day', () => {
  const at = Date.parse('2026-12-15T06:30:48Z')
  const event = { id: 4, at, name: '测试', code: 'SZ000066', price: 13.44, percent: -4.34, direction: 1 }
  const star = { ...event, at: at + 10000, price: 13.4, prev: 14.05, targets: [] }
  assert.equal(signedPercent(alertQuote(event, star).percent), '-4.63%')
  for (const value of [undefined, { ...star, at: at - 1000 }, { ...star, prev: 0 }, { ...star, at: at + 86400000 }]) {
    assert.deepEqual(alertQuote(event, value), { price: 13.44, percent: -4.34 })
  }
})

test('native build selects a separate preview profile; preview read, save and clear never touch release files', async (t) => {
  Object.assign(globalThis, { window: { crypto: globalThis.crypto } })
  t.after(() => {
    clearMocks()
    Reflect.deleteProperty(globalThis, 'window')
  })
  mockWindows('main')
  let preview = true
  const calls: string[] = []
  mockIPC((cmd) => {
    calls.push(cmd)
    if (cmd === 'preview_credentials') return preview
    if (cmd === 'load_gateway_token') return preview ? 'local-only' : 'release-only'
    if (cmd.startsWith('plugin:path')) return '/test/market.json'
    if (cmd.startsWith('plugin:fs')) return new TextEncoder().encode('{}')
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  await syncGatewayToken(pinia)
  const store = useMarketStore()
  assert.equal(store.$id, 'market-preview')
  assert.equal(store.bearerToken, 'local-only')
  store.external.baseUrl = 'http://127.0.0.1:10001'
  await commitGatewayToken('replacement')
  assert.ok(tokenStored.value)
  assert.equal(store.bearerToken, 'replacement')
  await forgetGatewayToken()
  assert.equal(tokenStored.value, false)
  assert.equal(store.bearerToken, '')
  assert.deepEqual(calls, ['preview_credentials', 'load_gateway_token', 'save_gateway_token', 'clear_gateway_token'])
  preview = false
  await syncGatewayToken(pinia)
  assert.equal(useMarketStore().$id, 'market')
  assert.equal(useMarketStore().bearerToken, 'release-only')
  assert.notEqual(useMarketStore().external.baseUrl, store.external.baseUrl)
})

test('an unavailable release keychain never falls back to the preview token or clears credentials', async (t) => {
  Object.assign(globalThis, { window: { crypto: globalThis.crypto } })
  t.after(() => {
    clearMocks()
    Reflect.deleteProperty(globalThis, 'window')
  })
  mockWindows('main')
  let preview = true
  const calls: string[] = []
  mockIPC((cmd) => {
    calls.push(cmd)
    if (cmd === 'preview_credentials') return preview
    if (cmd.startsWith('plugin:path')) return '/test/market.json'
    if (cmd.startsWith('plugin:fs')) return new TextEncoder().encode('{}')
    if (cmd === 'load_gateway_token') {
      if (preview) return 'preview-only'
      throw new Error('Keychain denied')
    }
  })
  const pinia = createPinia()
  setActivePinia(pinia)
  await syncGatewayToken(pinia)
  const local = useMarketStore()
  assert.equal(local.bearerToken, 'preview-only')
  preview = false
  await syncGatewayToken(pinia)
  assert.equal(useMarketStore().$id, 'market')
  assert.equal(useMarketStore().bearerToken, '')
  assert.equal(tokenStored.value, false)
  assert.equal(local.bearerToken, 'preview-only')
  assert.equal(calls.filter(cmd => cmd === 'load_gateway_token').length, 2)
  assert.ok(!calls.some(cmd => /save_gateway_token|clear_gateway_token|write_text_file/.test(cmd)))
})
