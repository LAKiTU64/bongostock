// eslint-disable-next-line test/no-import-node-test
import type { TestContext } from 'node:test'

import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { createPlugin } from '@tauri-store/pinia'
import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { createSSRApp, nextTick, watch } from 'vue'

import { localWatchlistKey } from '../src/market/watchlistProfile'
import { pushPending, pushWatchlistToCloud, WatchlistGatewayUpgradeError, watchlistSyncError } from '../src/market/watchlistSync'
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

interface TestRequest {
  path: string
  bearerToken: string
  body: { groups: unknown[] }
}

function createDevice(t: TestContext, files = new Map<string, Record<string, unknown>>(), request?: (request: TestRequest) => unknown) {
  Object.assign(globalThis, { window: { crypto: globalThis.crypto } })
  t.after(() => {
    clearMocks()
    Reflect.deleteProperty(globalThis, 'window')
  })
  mockWindows('main')
  mockIPC((cmd, args) => {
    if (cmd === 'market_request' && request) return request((args as { request: TestRequest }).request)
    const { id, state } = args as { id: string, state: Record<string, unknown> }
    if (cmd === 'plugin:pinia|load') return structuredClone(files.get(id) ?? {})
    if (cmd === 'plugin:pinia|patch') {
      files.set(id, { ...files.get(id), ...JSON.parse(JSON.stringify(state)) })
    }
  }, { shouldMockEvents: true })

  return function open(token: string) {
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
}

test('the starred tab defaults on for existing installs and stays local to panel settings', async (t) => {
  const files = new Map<string, Record<string, unknown>>([['watchlist', {
    panel: { fadeDelaySeconds: 9 },
    groups: [{ id: 'main', name: 'Main', codes: ['SZ000001'] }],
  }]])
  const open = createDevice(t, files)
  const { list } = open('token-a')
  await list.start()
  assert.equal(list.panel.showStarredTab, true)
  assert.equal(list.panel.fadeDelaySeconds, 9)
  list.updatePanelSettings({ showStarredTab: false })
  list.updatePanelSettings({ dimmedOpacity: 40 })
  await nextTick()
  assert.equal(list.dirty, false)
  assert.deepEqual(list.groups.map(group => group.id), ['main'])
  const reopened = open('token-a').list
  await reopened.start()
  assert.equal(reopened.panel.showStarredTab, false)
  assert.equal(reopened.panel.dimmedOpacity, 40)
  reopened.updatePanelSettings({ showStarredTab: true })
  assert.equal(reopened.panel.showStarredTab, true)
  assert.deepEqual(reopened.codes, ['SZ000001'])
})

test('the starred row is movable from either side and persists per connection without dirtying cloud groups', async (t) => {
  const files = new Map<string, Record<string, unknown>>()
  const open = createDevice(t, files)
  const { list } = open('owner')
  await list.start()
  const groups = ['a', 'b', 'c'].map(id => ({ id, name: id, codes: ['SZ000001'] }))
  list.setGroups(groups, false)
  const order = () => list.groupsWithStarred('★', []).map(group => group.name).join('')
  assert.equal(order(), '★abc')
  list.moveGroup(0, 2, true)
  assert.equal(order(), 'ab★c')
  list.moveGroup(2, 0, true)
  list.moveGroup(1, 0, true)
  assert.equal(order(), 'a★bc')
  assert.equal(list.dirty, false)
  assert.deepEqual(list.groups, groups)
  assert.deepEqual(list.codes, ['SZ000001'])
  await nextTick()
  const reopened = open('owner').list
  await reopened.start()
  const other = open('guest').list
  await other.start()
  other.setGroups(groups, false)
  assert.equal(reopened.groupsWithStarred('★', [])[0]?.id, 'a')
  assert.equal(other.groupsWithStarred('★', [])[0]?.id, other.starredGroupId)
  assert.equal(reopened.removeGroup('a'), '')
  assert.equal(reopened.groupsWithStarred('★', [])[0]?.id, reopened.starredGroupId)
})

test('dragging across stars changes only real groups in the sync payload, even at the group limit', async (t) => {
  const open = createDevice(t, undefined, ({ body }) => {
    assert.equal(body.groups.length, 50)
    assert.deepEqual(body.groups, expected)
    return { status: 200, body: JSON.stringify({ groups: body.groups, updatedAt: 100 }) }
  })
  const { list } = open('owner')
  await list.start()
  const expected = Array.from({ length: 50 }, (_, i) => ({ id: String(i), name: String(i), codes: ['SZ000001'] }))
  list.setGroups(expected, false)
  list.moveGroup(0, 1, true)
  list.moveGroup(50, 0, true)
  expected.unshift(expected.pop()!)
  const displayed = list.groupsWithStarred('★', ['SZ000001'])
  assert.deepEqual(displayed.slice(0, 4).map(g => g.name), ['49', '0', '★', '1'])
  assert.equal(list.dirty, true)
  assert.equal(await pushPending(), true)
  assert.equal(list.dirty, false)
  list.moveGroup(2, 50, true)
  assert.equal(list.dirty, false)
  list.setGroups([{ id: '__monitor-stars', name: '★', codes: [] }], false)
  const pulled = list.groupsWithStarred('★', ['SZ000001'])
  assert.notEqual(pulled[0]?.id, pulled[1]?.id)
  assert.equal(pulled[1]?.id, list.starredGroupId)
  assert.deepEqual(list.codes, [])
})

test('switching token or gateway preserves each local list, pending edits and sync version', async (t) => {
  const files = new Map<string, Record<string, unknown>>([['watchlist', {
    groups: [{ id: 'legacy', name: 'Owner only', codes: ['SZ000001'] }],
    dirty: true,
    lastSyncedAt: 543,
  }]])
  const open = createDevice(t, files)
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

test('the fiftieth group can be saved, reordered, synced and reopened while the fifty-first is refused', async (t) => {
  let cloud: unknown[] = []
  const open = createDevice(t, undefined, (request) => {
    assert.equal(request.path, '/v1/watchlist/replace-all')
    cloud = JSON.parse(JSON.stringify(request.body.groups))
    return { status: 200, body: JSON.stringify({ groups: cloud, updatedAt: 123 }) }
  })
  const { list } = open('test-token')
  await list.start()
  for (let i = list.groups.length + 1; i <= 50; i++) assert.equal(list.addGroup(`第${i}组`), '')
  const lastId = list.groups.at(-1)!.id
  assert.equal(list.addCode('SZ000001', lastId), '')
  assert.equal(list.renameGroup(lastId, '移到首位'), '')
  list.moveGroup(49, 0)
  assert.equal(await pushPending(), true)
  assert.equal(list.dirty, false)
  const expected = JSON.parse(JSON.stringify(list.groups))
  assert.equal(expected.length, 50)
  assert.deepEqual(expected[0], { id: lastId, name: '移到首位', codes: ['SZ000001'] })
  assert.deepEqual(cloud, expected)

  await nextTick()
  const reopened = open('test-token').list
  await reopened.start()
  assert.deepEqual(reopened.groups, expected)
  assert.equal(reopened.lastSyncedAt, 123)
  assert.match(reopened.addGroup('第51组'), /50/)
  assert.deepEqual(reopened.groups, expected)
  assert.equal(reopened.dirty, false)
  assert.equal(reopened.removeGroup(lastId), '')
  assert.equal(reopened.addGroup('新分组'), '')
  assert.equal(reopened.groups.length, 50)
})

test('upgrading a legacy gateway can sync pending groups without truncating local or cloud data', async (t) => {
  const requests: string[] = []
  let upgraded = false
  const { list } = createDevice(t, undefined, ({ path }) => {
    requests.push(path)
    return upgraded ? { status: 200, body: '{"updatedAt":123}' } : { status: 404, body: '{}' }
  })('owner')
  await list.start()
  for (let i = list.groups.length + 1; i <= 9; i++) list.addGroup(String(i))
  await assert.rejects(pushPending(), WatchlistGatewayUpgradeError)
  assert.deepEqual(requests, ['/v1/watchlist/replace-all'])
  assert.equal(list.dirty, true)
  assert.equal(list.groups.length, 9)
  assert.equal(watchlistSyncError.value, 'upgradeGateway')
  upgraded = true
  assert.equal(await pushPending(), true)
  assert.deepEqual(requests, ['/v1/watchlist/replace-all', '/v1/watchlist/replace-all'])
  assert.equal(watchlistSyncError.value, '')
  assert.equal(list.groups.length, 9)
})

test('legacy fallback retries only a missing route and uses the original connection', async (t) => {
  const requests: string[] = []
  const { market } = createDevice(t, undefined, ({ path, bearerToken }) => {
    requests.push(`${path} ${bearerToken}`)
    if (path.endsWith('replace-all')) {
      market.bearerToken = 'second'
      return { status: bearerToken === 'first' ? 404 : 503, body: '{}' }
    }
    return { status: 200, body: '{"updatedAt":77}' }
  })('first')
  const groups = Array.from({ length: 8 }, (_, i) => ({ id: String(i), name: String(i), codes: [] }))
  assert.equal(await pushWatchlistToCloud(groups), 77)
  await assert.rejects(pushWatchlistToCloud(groups), /503/)
  assert.deepEqual(requests, ['/v1/watchlist/replace-all first', '/v1/watchlist/replace first', '/v1/watchlist/replace-all second'])
})

test('an oversized watchlist stays local until the user reduces it and syncs successfully', async (t) => {
  let reject = true
  const paths: string[] = []
  const { list } = createDevice(t, undefined, ({ path }) => {
    paths.push(path)
    return reject ? { status: 413, body: '{}' } : { status: 200, body: '{"updatedAt":80}' }
  })('owner')
  await list.start()
  list.addGroup('临时分组')
  await assert.rejects(pushPending(), /413/)
  assert.equal(list.dirty, true)
  assert.equal(list.groups.at(-1)?.name, '临时分组')
  assert.equal(watchlistSyncError.value, 'watchlistTooLarge')
  reject = false
  list.removeGroup(list.groups.at(-1)!.id)
  assert.equal(await pushPending(), true)
  assert.equal(watchlistSyncError.value, '')
  assert.equal(list.dirty, false)
  assert.deepEqual(paths, ['/v1/watchlist/replace-all', '/v1/watchlist/replace-all'])
})

test('existing groups above the creation limit survive restart, a rejected sync and gradual reduction', async (t) => {
  const groups = Array.from({ length: 53 }, (_, i) => ({ id: String(i), name: `组${i}`, codes: [`SH${i.toString().padStart(6, '0')}`] }))
  const files = new Map<string, Record<string, unknown>>([['watchlist', { groups }]])
  const open = createDevice(t, files, ({ body }) => body.groups.length > 50
    ? { status: 422, body: '{"code":"watchlist_group_limit","error":"最多支持 50 个分组"}' }
    : { status: 200, body: '{"updatedAt":142}' })
  const list = open('owner').list
  await list.start()
  assert.deepEqual(list.groups, groups)
  assert.match(list.addGroup('满额后新建'), /50/)
  assert.equal(list.renameGroup('52', '完整保留'), '')
  list.moveGroup(52, 0)
  assert.equal(list.removeGroup('1'), '')
  await nextTick()
  const reopened = open('owner').list
  await reopened.start()
  assert.equal(reopened.groups.length, 52)
  assert.deepEqual(reopened.groups[0], { ...groups[52], name: '完整保留' })
  assert.match(reopened.addGroup('依然满额'), /50/)
  await assert.rejects(pushPending(), /50/)
  assert.equal(watchlistSyncError.value, 'syncGroupLimit')
  assert.equal(reopened.groups.length, 52)
  assert.equal(reopened.dirty, true)
  reopened.removeGroup('3')
  reopened.removeGroup('4')
  assert.equal(await pushPending(), true)
  assert.equal(watchlistSyncError.value, '')
  assert.equal(reopened.lastSyncedAt, 142)
})
