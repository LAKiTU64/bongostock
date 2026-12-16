import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'

import { commitGatewayToken, forgetGatewayToken, syncGatewayToken, tokenStored } from '../src/market/gatewayToken'
import { alertLabel, alertQuote, alertReasons, alertsByDay, exchangeStamp, groupAlerts, priceText, shouldSignal, signedPercent } from '../src/market/monitor'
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
