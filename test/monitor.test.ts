import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'

import { commitGatewayToken, forgetGatewayToken, syncGatewayToken, tokenStored } from '../src/market/gatewayToken'
import { alertLabel, exchangeStamp, priceText, shouldSignal, signedPercent } from '../src/market/monitor'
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
    volumeRatio: 3,
  }
  assert.equal(alertLabel(alert, true), '跌破 19.80 / 19.51 · 5分钟 -2.50% · 量增 3×')
  assert.equal(alertLabel(alert, false), 'Below 19.80 / 19.51 · 5m -2.50% · Vol 3×')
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
