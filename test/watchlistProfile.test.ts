import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { createPlugin } from '@tauri-store/pinia'
import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { createSSRApp, nextTick, watch } from 'vue'

import { localWatchlistKey } from '../src/market/watchlistProfile'
import { useMarketStore } from '../src/stores/market'
import { useWatchlistStore } from '../src/stores/watchlist'

test('device scopes normalize the address and distinguish both token and gateway', async () => {
  const token = 'synthetic-owner-token'
  const key = await localWatchlistKey('https://example.test/', token)
  assert.match(key, /^[a-f0-9]{64}$/)
  assert.equal(await localWatchlistKey('https://example.test:443', ` ${token} `), key)
  assert.notEqual(await localWatchlistKey('https://elsewhere.test', token), key)
  assert.notEqual(await localWatchlistKey('https://example.test', 'another-token'), key)
  assert.equal(await localWatchlistKey('https://example.test', ' '), 'device')
})

test('switching token or gateway preserves each local list, pending edits and sync version', async (t) => {
  const files = new Map<string, Record<string, unknown>>([['watchlist', {
    groups: [{ id: 'legacy', name: 'Owner only', codes: ['SZ000001'] }],
    dirty: true,
    lastSyncedAt: 543,
  }]])
  Object.assign(globalThis, { window: { crypto: globalThis.crypto } })
  t.after(() => {
    clearMocks()
    Reflect.deleteProperty(globalThis, 'window')
  })
  mockWindows('main')
  mockIPC((cmd, args) => {
    const { id, state } = args as { id: string, state: Record<string, unknown> }
    if (cmd === 'plugin:pinia|load') return structuredClone(files.get(id) ?? {})
    if (cmd === 'plugin:pinia|patch') {
      files.set(id, { ...files.get(id), ...JSON.parse(JSON.stringify(state)) })
    }
  }, { shouldMockEvents: true })

  function open(token: string) {
    const pinia = createPinia().use(createPlugin({ saveOnChange: true, hooks: {
      error: (error) => {
        throw error
      },
    } }))
    createSSRApp({}).use(pinia)
    setActivePinia(pinia)
    const market = useMarketStore()
    market.external.baseUrl = 'https://example.test'
    market.bearerToken = token
    const list = useWatchlistStore()
    return { list, market }
  }
  const { list, market } = open('token-a')
  await list.start()
  const ownerKey = list.scope
  assert.equal(list.dirty, true)
  assert.equal(list.lastSyncedAt, 543)
  assert.equal(list.groups[0]?.id, 'legacy')

  function switched(change: () => void) {
    const ready = new Promise<void>((resolve) => {
      const stop = watch(() => list.scope, (scope) => {
        if (scope) {
          stop()
          resolve()
        }
      }, { flush: 'sync' })
    })
    change()
    assert.deepEqual(list.groups, [])
    return ready
  }
  await switched(() => market.bearerToken = 'token-b')
  assert.notEqual(list.scope, ownerKey)
  assert.deepEqual(list.groups, [])
  assert.deepEqual(list.codes, [])
  assert.equal(list.lastSyncedAt, 0)
  assert.equal(list.dirty, false)
  list.addGroup('Second user')
  list.markSynced(678)

  await switched(() => market.external.baseUrl = 'https://other.test')
  assert.equal(list.groups.some(group => group.name === 'Second user'), false)
  await switched(() => market.external.baseUrl = 'https://example.test')
  assert.equal(list.groups.at(-1)?.name, 'Second user')
  assert.equal(list.lastSyncedAt, 678)
  await switched(() => market.bearerToken = 'token-a')
  assert.equal(list.groups[0]?.id, 'legacy')
  assert.equal(list.dirty, true)
  assert.equal(list.lastSyncedAt, 543)
  await nextTick()
  const restarted = open('token-b')
  await restarted.list.start()
  assert.equal(restarted.list.groups.at(-1)?.name, 'Second user')
  assert.equal(restarted.list.lastSyncedAt, 678)
  assert.doesNotMatch(JSON.stringify([...files]), /token-[ab]/)
})
