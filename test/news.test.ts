import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

import type { FeedStory, NewsEdition } from '../src/news/newsService'

import { decodeGatewayResponse, GatewayError } from '../src/market/gatewayTransport'
import { createFeedSession } from '../src/news/feedSession'
import { articleRuns, articleUrl, compactDispatch, createNewsTimeFormatter, groupReports, mentionsSecurity, newsImage, nextNewsDay, paragraphs, searchableStories, validArticle, validEdition } from '../src/news/newsService'
import { createNewsPaging } from '../src/news/scrollPaging'

const story: FeedStory = {
  id: '202601010000000001',
  title: '公司A 股东大会',
  source: '测试报',
  summary: '公布最新进展',
  publishedAt: '2026-01-01T09:30:00+08:00',
  codes: ['SZ301047'],
}
const edition: NewsEdition = {
  items: [story],
  checkedAt: '2026-01-01T01:31:00.000Z',
  status: 'ok',
  more: '2',
}

test('search normalizes full-width text and ticker case, deduplicates by day and orders by time', () => {
  const same = { ...story, id: '202601010000000002', title: '公司Ａ股东大会' }
  const next = { ...story, id: '202601020000000001', publishedAt: '2026-01-02T10:00:00+08:00' }
  const result = [next, story]
  for (const query of ['公司a', '公司 Ａ', '最新进展', '301047', 'sz 301047', '']) {
    assert.deepEqual(searchableStories([story], [story, same, next], query), result)
  }
  assert.deepEqual(searchableStories([story], [], '风电'), [])
})

test('reader locates the company or a qualified ticker, not another exchange, quantities or placeholders', () => {
  const stock = { code: 'SZ000001', name: '平安银行' }
  for (const mention of ['其中平安 银行、', '相关公司（sz000001）', '000001.SZ', 'ＳＺ０００００１']) {
    assert.equal(mentionsSecurity(mention, stock), true)
  }
  for (const mention of ['SH000001', '000001.SH', '000001', 'SZ0000013', 'xSZ000001', '000001XSZ']) {
    assert.equal(mentionsSecurity(mention, stock), false)
  }
  for (const name of ['', '---', '000001']) {
    assert.equal(mentionsSecurity('成交量 1000001 ---', { ...stock, name }), false)
  }
})

test('headline labels are optional, non-exclusive and limited to supported column keys', () => {
  const accepts = (topics: unknown) => validEdition({ ...edition, items: [{ ...story, topics } as FeedStory] })
  assert.ok(accepts(undefined))
  assert.ok(accepts(['sectors', 'companies', 'international']))
  for (const value of [null, 350, 'market', [351], ['companies', 'unknown']]) {
    assert.equal(accepts(value), false)
  }
})

test('different reports about one opening move fold under the newest and all originals remain accessible', () => {
  const update = { ...story, title: '涉重大事项，示例股份开盘跌停', publishedAt: '2026-01-01T09:40:00+08:00' }
  const other = { ...story, id: '202601010000000002', title: '另一家公司发布公告' }
  const first = { ...story, id: '202601010000000003', title: '示例股份开盘跌停' }
  const second = { ...story, id: '202601010000000004', title: '示例股份开盘一字跌停。' }
  assert.deepEqual(groupReports([update, other, first, second]), [
    { item: update, others: [first, second] },
    { item: other, others: [] },
  ])
  const move = { ...story, title: '示例股份涨超10%' }
  assert.equal(groupReports([move, { ...second, title: '示例股份涨逾１０％' }]).length, 1)
})

test('different codes, time windows, conflicting context and later moves stay separate', () => {
  const move = { ...story, title: '示例股份开盘跌停' }
  for (const variant of [
    { codes: [] },
    { codes: ['SH301047'] },
    { codes: ['SZ301047', 'SH600000'] },
    { publishedAt: '2026-01-01T09:40:01+08:00' },
    { publishedAt: '2026-01-02T09:30:00+08:00' },
    { title: '昨日，示例股份开盘跌停' },
    { title: '辟谣：示例股份开盘跌停' },
    { title: '示例股份开盘涨停' },
    { title: '示例股份跌超10%' },
    { title: '其他股份开盘跌停' },
  ]) {
    assert.equal(groupReports([{ ...move, ...variant }, move]).length, 2)
  }
  const rally = { ...story, title: '示例股份涨超10%' }
  for (const title of ['示例股份涨超11%', '示例股份涨停', '示例股份开盘涨停']) {
    assert.equal(groupReports([rally, { ...story, title }]).length, 2)
  }
})

test('compact dispatches render their full body, including highlights, or use the reader without truncation', () => {
  const paragraph = { kind: 'paragraph' as const, text: '二季度收入增长10.8%。' }
  const text = '完整第二段'
  const result = compactDispatch({ source: '', blocks: [paragraph, { kind: 'paragraph', text, emphasis: [[0, 2]] }] })
  assert.deepEqual(result?.map(p => p.map(i => i.text).join('')), [paragraph.text, text])
  assert.deepEqual(result?.[1]?.[0], { text: '完整', strong: true })
  const limit = { ...paragraph, text: '字'.repeat(175) }
  assert.equal(compactDispatch({ source: '', blocks: [limit] })?.[0]?.[0]?.text, limit.text)
  assert.equal(compactDispatch({ source: '', blocks: [limit, paragraph] }), undefined)
  assert.equal(compactDispatch({ source: '', blocks: [paragraph, paragraph, paragraph] }), undefined)
  assert.equal(compactDispatch({ source: '', blocks: [{ ...paragraph, text: '一\n二\n三\n四' }] }), undefined)
  assert.equal(compactDispatch({ source: '', blocks: [{ kind: 'heading', text }, paragraph] }), undefined)
  assert.equal(compactDispatch({ source: '', blocks: [paragraph, { kind: 'image', alt: '' }] }), undefined)
})

test('news lists show the time today and a calendar date for older items; reading retains the minute', () => {
  const format = createNewsTimeFormatter(Date.parse('2026-12-21T09:30:00Z'), 'zh-CN', '昨天')
  assert.equal(format('2026-12-21T06:49:40Z').label, '14:49')
  assert.equal(format('2026-12-20T16:00:00Z').narrow, '00:00')
  assert.equal(format('2026-12-20T23:59:00+08:00').label, '昨天')
  assert.equal(format('2026-12-20T23:59:00+08:00').detail, '12月20日 23:59')
  // The preceding trading session (Friday) is not yesterday (Sunday).
  const friday = format('2026-12-18T06:39:31+08:00')
  assert.equal(friday.label, '12月18日')
  assert.equal(friday.narrow, friday.label)
  assert.equal(friday.time, '06:39')
  assert.equal(friday.detail, '12月18日 06:39')
})

test('midnight in UTC+8 relabels retained stories, including New Year and leap days', () => {
  const at = Date.parse('2025-12-31T15:59:59.999Z')
  assert.equal(nextNewsDay(at), at + 1)
  assert.equal(nextNewsDay(at + 1), at + 1 + 86_400_000)
  const post = '2025-12-31T15:59:00Z'
  const format = (now: number) => createNewsTimeFormatter(now, 'zh-CN', '昨天')(post)
  assert.equal(format(at).label, '23:59')
  assert.equal(format(at + 1).narrow, '昨天')
  assert.equal(format(at + 1).detail, '2025年12月31日 23:59')
  const older = format(nextNewsDay(at + 1))
  assert.equal(older.label, '2025年12月31日')
  assert.equal(older.narrow, '2025\n12月31日')
  const en = createNewsTimeFormatter(Date.parse('2024-03-01T00:00:00+08:00'), 'en-US', 'Yesterday')
  assert.equal(en('2024-02-29T10:00:00Z').label, 'Yesterday')
  assert.equal(en('2024-02-28T11:00:00Z').label, 'Feb 28')
  assert.equal(en(post).narrow, '2025\nDec 31')
})

test('news search and related reports use the same UTC+8 day as the displayed dates', () => {
  const first = { ...story, title: '示例股份涨超3%', publishedAt: '2026-01-01T15:59:00Z' }
  const next = { ...first, id: '202601020000000002', publishedAt: '2026-01-01T16:01:00Z' }
  const duplicate = { ...next, id: '202601020000000003', publishedAt: '2026-01-02T00:01:00+08:00' }
  assert.deepEqual(searchableStories([first], [next, duplicate], ''), [next, first])
  assert.equal(groupReports([next, duplicate, first]).length, 2)
  const earlier = { ...duplicate, title: '另一事件', publishedAt: '2026-01-02T00:00:00+08:00' }
  assert.deepEqual(searchableStories([earlier], [next], ''), [next, earlier])
})

test('reader preserves paragraphs, numbers, closing quotes and the original emphasis', () => {
  const first = `${'小标题后的段落'.repeat(8)}同比增长0.43%。”`
  const second = `${'第二段'.repeat(18)}，完整数据见原文。`
  const text = first + second
  assert.deepEqual(paragraphs(text), [first, second])
  const runs = articleRuns(text, [[first.indexOf('0.43'), first.length + 3]])
  assert.deepEqual(runs.map(p => p.map(i => i.text).join('')), [first, second])
  assert.deepEqual(runs.flat().filter(i => i.strong).map(i => i.text), ['0.43%。”', '第二段'])
  assert.deepEqual(paragraphs('A股1.08元\n\n保留段落'), ['A股1.08元', '保留段落'])
  assert.equal(paragraphs('0123.45'.repeat(120)).length, 1)
})

test('reader never accepts arbitrary URLs, HTML blocks or a non-raster data URI', () => {
  assert.equal(articleUrl(story.id), `https://finance.eastmoney.com/a/${story.id}.html`)
  assert.equal(articleUrl('javascript:alert(1)'), '')
  assert.equal(newsImage({ mime: 'image/svg+xml', base64: 'AAAA' }), '')
  assert.equal(newsImage({ mime: 'image/png', base64: '<script>' }), '')
  assert.equal(newsImage({ mime: 'image/jpeg', base64: '/9j/2Q==' }), 'data:image/jpeg;base64,/9j/2Q==')
  assert.equal(validArticle({ source: '测试', blocks: [{ kind: 'paragraph', text: '可以阅读' }] }), true)
  assert.equal(validArticle({ source: '测试', blocks: [{ kind: 'html' } as never] }), false)
  assert.equal(validArticle({ source: '', blocks: [{ kind: 'paragraph', text: '内容', emphasis: [null as never] }] }), false)
  assert.equal(validArticle({ source: '', blocks: [{ kind: 'paragraph', text: '内容', emphasis: [[1, 4]] }] }), false)
  assert.equal(validArticle({ source: '', blocks: [{ kind: 'paragraph', text: '  ' }] }), false)
  assert.equal(validEdition({ ...edition, items: [{ ...story, publishedAt: 'bad' }] }), false)
  assert.equal(validEdition({ ...edition, items: [{ ...story, publishedAt: 2026 as never }] }), false)
  assert.equal(validEdition({ ...edition, items: [] }), false)
})

const articlePath = `/v1/news/article?id=${story.id}`
const article = { source: story.source, blocks: [{ kind: 'paragraph', text: '正文内容' }] }
const missing = () => decodeGatewayResponse({ status: 404, body: '{"error":"请先刷新资讯列表"}' })

test('a gateway restart refills only the originating feed and retries the story without replacing the visible page', async () => {
  for (const [section, path] of [
    ['headlines', '/v1/news/feed?section=headlines'],
    ['wire', '/v1/news/feed?section=wire'],
    ['security:SZ301047', '/v1/news/security?code=SZ301047'],
  ] as const) {
    const paths: string[] = []
    let ready = false
    const session = createFeedSession('user', async (url) => {
      paths.push(url)
      if (url === articlePath) return ready ? article : missing()
      ready = true
      return paths.length === 1 ? edition : { ...edition, more: '3' }
    }, () => Date.parse(edition.checkedAt))
    await session.update(section, 'auto')
    const visible = session.editions[section]
    ready = false
    assert.deepEqual(await session.readArticle(section, story.id, () => true), { article })
    assert.deepEqual(paths, [path, articlePath, path, articlePath])
    await session.update(section, 'auto')
    assert.equal(session.editions[section], visible)
    assert.equal(visible?.more, '2')
    assert.equal(session.errors[section], '')
    assert.deepEqual(await session.readArticle(section, story.id, () => true), { article })
    assert.deepEqual(paths.slice(4), [articlePath])
  }
})

test('a repeated miss stops after one retry and only a complete feed can confirm absence', async () => {
  const other = { ...story, id: '202601010000000002' }
  for (const status of ['ok', 'stale', 'partial'] as const) {
    const paths: string[] = []
    const session = createFeedSession('user', async (path) => {
      paths.push(path)
      if (path === articlePath) return missing()
      return { ...edition, status, items: [other] }
    })
    const result = await session.readArticle('headlines', story.id, () => true)
    assert.equal(result.issue, status === 'ok' ? 'notInFeed' : 'noArticle')
    assert.deepEqual(paths, [articlePath, '/v1/news/feed?section=headlines', articlePath])
    assert.equal(session.editions.headlines, undefined)
  }
})

test('unrelated errors and malformed bodies never trigger list refreshes', async () => {
  for (const [error, issue] of [
    [new GatewayError('正文不存在', 404), 'noArticle'],
    [new GatewayError('请先刷新资讯列表', 502), 'noArticle'],
    [new GatewayError('稍后再试', 429), 'slowDown'],
    [new GatewayError('未授权', 401), 'auth'],
    [new GatewayError('禁止访问', 403), 'auth'],
    [new GatewayError('方法不支持', 405), 'updateGateway'],
    ['外接行情连接失败：超时', 'articleNetwork'],
    [new Error('读取外接行情响应失败：连接已断开'), 'articleNetwork'],
    ['外接行情响应过大，已拒绝读取', 'noArticle'],
    [undefined, 'noArticle'],
  ] as const) {
    const paths: string[] = []
    const session = createFeedSession('user', async (path) => {
      paths.push(path)
      if (error) throw error
      return { ...article, blocks: [] }
    })
    assert.deepEqual(await session.readArticle('wire', story.id, () => true), { issue })
    assert.deepEqual(paths, [articlePath])
  }
})

test('failed recovery never retries the body with an invalid feed or updates the visible list error', async () => {
  for (const limited of [true, false]) {
    const paths: string[] = []
    const session = createFeedSession('user', async (path) => {
      paths.push(path)
      if (path === articlePath) return missing()
      if (limited) throw new GatewayError('操作频繁', 429)
      return edition // SZ301047, not the requested symbol
    })
    const result = await session.readArticle('security:SH600000', story.id, () => true)
    assert.equal(result.issue, limited ? 'slowDown' : 'noArticle')
    assert.deepEqual(paths, [articlePath, '/v1/news/security?code=SH600000'])
    assert.deepEqual(session.errors, {})
  }
})

test('closing the reader cancels follow-up requests at either recovery boundary', async () => {
  for (const stopAfter of [0, 1, 2]) {
    let calls = 0
    const session = createFeedSession('user', async (path) => {
      calls++
      return path === articlePath ? missing() : edition
    })
    await session.readArticle('wire', story.id, () => calls < stopAfter)
    assert.equal(calls, stopAfter)
  }
})

test('concurrent readers share only in-flight requests and do not bypass scope or route checks', async () => {
  const paths: string[] = []
  let ready = false
  const fetcher = async (path: string) => {
    paths.push(path)
    if (path.startsWith('/v1/news/article')) return ready ? article : missing()
    ready = true
    return edition
  }
  const session = createFeedSession('user', fetcher)
  await createFeedSession('', fetcher).readArticle('wire', story.id, () => true)
  await session.readArticle('wire', 'invalid', () => true)
  await session.readArticle('security:invalid', story.id, () => true)
  assert.deepEqual(paths, [])
  const ids = [story.id, story.id, '202601010000000002']
  const results = await Promise.all(ids.map(id => session.readArticle('wire', id, () => true)))
  assert.deepEqual(results, ids.map(() => ({ article })))
  assert.equal(paths.filter(path => path === '/v1/news/feed?section=wire').length, 1)
  assert.equal(paths.filter(path => path === articlePath).length, 2)
  assert.equal(paths.length, 5)
})

test('each channel coalesces requests, remembers its own TTL and never sends local filters', async () => {
  let now = Date.parse(edition.checkedAt)
  const paths: string[] = []
  const session = createFeedSession('one', async (path) => {
    paths.push(path)
    return edition
  }, () => now)
  await Promise.all([session.update('headlines', 'auto'), session.update('headlines', 'refresh')])
  assert.equal(session.pending.headlines, false)
  assert.deepEqual(paths, ['/v1/news/feed?section=headlines'])
  await session.update('wire', 'auto')
  now += 120_000
  await session.update('wire', 'auto')
  await session.update('headlines', 'auto')
  assert.equal(paths.length, 3)
  await session.update('headlines', 'more')
  assert.equal(paths[3], '/v1/news/feed?section=headlines&more=2')
  await session.update('headlines', 'refresh')
  assert.equal(paths[4], '/v1/news/feed?section=headlines')
  assert.equal(session.editions.headlines?.items[0].id, story.id)
})

test('security timelines request one code on demand, with a cursor and TTL independent of the market', async () => {
  const key = 'security:SZ301047'
  const paths: string[] = []
  let now = Date.parse(edition.checkedAt)
  const session = createFeedSession('one', async (path) => {
    paths.push(path)
    return path.endsWith('&more=2') ? { ...edition, more: '' } : edition
  }, () => now)
  await session.update('headlines', 'auto')
  await session.update(key, 'more')
  await Promise.all([session.update(key, 'auto'), session.update(key, 'auto')])
  await session.update(key, 'more')
  await session.update(key, 'more')
  now += 119_999
  await session.update(key, 'auto')
  now++
  await session.update(key, 'auto')
  await session.update('headlines', 'auto')
  assert.deepEqual(paths, [
    '/v1/news/feed?section=headlines',
    '/v1/news/security?code=SZ301047',
    '/v1/news/security?code=SZ301047&more=2',
    '/v1/news/security?code=SZ301047',
  ])
  assert.deepEqual(session.editions[key], edition)
})

test('a late response to a previous symbol stays on that symbol; empty is distinct from wrong data or an old gateway', async () => {
  let finish!: (value: NewsEdition) => void
  const empty = { ...edition, items: [], more: '' }
  const session = createFeedSession('one', (path) => {
    if (path.endsWith('SZ301047')) {
      return new Promise((resolve) => {
        finish = resolve
      })
    }
    if (path.endsWith('SH000001')) return Promise.resolve(empty)
    if (path.endsWith('SZ000001')) return Promise.resolve(edition)
    if (path.endsWith('SZ159593')) throw new GatewayError('test', 404)
    assert.fail('invalid code must not be sent')
  })
  const pending = session.update('security:SZ301047', 'auto')
  await session.update('security:SH000001', 'auto')
  await session.update('security:SZ000001', 'auto')
  await session.update('security:SZ159593', 'auto')
  await session.update('security:SH000001&more=2', 'auto')
  finish(edition)
  await pending
  assert.deepEqual(session.editions['security:SZ301047'], edition)
  assert.deepEqual(session.editions['security:SH000001'], empty)
  assert.equal(session.errors['security:SZ000001'], 'unavailable')
  assert.equal(session.errors['security:SZ159593'], 'updateGateway')
  assert.equal(session.errors['security:SH000001&more=2'], 'unsupported')
  assert.equal(validEdition({ ...empty, more: '2' }, 'SH000001'), false)
})

test('stock views have a bounded cache which does not evict market sections', async () => {
  const session = createFeedSession('one', async path => path.includes('section=') ? edition : { ...edition, items: [], more: '' })
  await session.update('wire', 'auto')
  for (let i = 0; i < 16; i++) await session.update(`security:SH${600000 + i}`, 'auto')
  await session.update('security:SH600000', 'auto')
  await session.update('security:SH600016', 'auto')
  assert.ok(session.editions['security:SH600000'])
  assert.ok(!session.editions['security:SH600001'])
  assert.deepEqual(session.editions.wire, edition)
  assert.equal(Object.keys(session.editions).length, 17)
})

test('a failed refresh preserves recent data, rejects a bad payload, and clears on loss of authorization', async () => {
  let status = 200
  const session = createFeedSession('one', async () => {
    if (status === 200) return edition
    if (status === 204) return { ...edition, items: [] }
    throw new GatewayError('test', status)
  }, () => Date.parse(edition.checkedAt))
  await session.update('wire', 'refresh')
  for (status of [204, 503, 429]) {
    await session.update('wire', 'refresh')
    assert.equal(session.errors.wire, status === 429 ? 'slowDown' : 'unavailable')
    assert.deepEqual(session.editions.wire, edition)
  }
  status = 401
  await session.update('wire', 'refresh')
  assert.equal(session.editions.wire, undefined)
  assert.equal(session.errors.wire, 'auth')
  status = 405
  await session.update('wire', 'refresh')
  assert.equal(session.errors.wire, 'updateGateway')
})

test('a late response to a previous profile cannot replace the current profile', async () => {
  let finish!: (value: NewsEdition) => void
  const old = createFeedSession('old', () => new Promise((resolve) => {
    finish = resolve
  }))
  const current = createFeedSession('new', async () => ({ ...edition, status: 'partial' }))
  const previous = old.update('wire', 'auto')
  await current.update('wire', 'auto')
  finish(edition)
  await previous
  assert.equal(old.editions.wire?.status, 'ok')
  assert.equal(current.editions.wire?.status, 'partial')
})

const wheel = { deltaX: 0, deltaY: 40, deltaMode: 0, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }

test('paging needs a downward gesture at the bottom, including on a list with no scrollbar', () => {
  let time = 0
  const viewport = { clientHeight: 160, scrollHeight: 160, scrollTop: 0 }
  const pages: AbortSignal[] = []
  const paging = createNewsPaging({ viewport: () => viewport, enabled: () => true, load: s => pages.push(s) }, () => time)
  paging.scroll()
  paging.wheel({ ...wheel, deltaX: 90 })
  paging.wheel({ ...wheel, ctrlKey: true })
  paging.wheel({ ...wheel, shiftKey: true })
  paging.wheel({ ...wheel, deltaY: 11 })
  time += 350
  paging.wheel({ ...wheel, deltaY: 19 })
  assert.equal(pages.length, 0)
  paging.wheel({ ...wheel, deltaY: 14 })
  for (let i = 0; i < 12; i++) {
    time += 50
    paging.wheel(wheel)
  }
  assert.equal(pages.length, 1)
  paging.wheel({ ...wheel, deltaY: -15 })
  assert.equal(pages[0].aborted, true)
  paging.wheel({ ...wheel, deltaMode: 1, deltaY: 3 })
  assert.equal(pages.length, 2)
  paging.reset()
  assert.equal(pages[1].aborted, true)
})

test('scroll restoration, hidden views and pending or exhausted feeds cannot advance the cursor', () => {
  let time = 0
  let enabled = true
  const el = { clientHeight: 160, scrollHeight: 600, scrollTop: 0 }
  const calls: AbortSignal[] = []
  const paging = createNewsPaging({ viewport: () => el, enabled: () => enabled, load: s => calls.push(s) }, () => time)
  paging.wheel(wheel)
  time += 350
  el.scrollTop = 440
  paging.scroll()
  assert.equal(calls.length, 0)
  el.scrollTop = 391
  paging.wheel(wheel)
  assert.equal(calls.length, 0)
  el.scrollTop += 40
  paging.scroll()
  assert.equal(calls.length, 1)
  el.scrollTop = 350
  paging.scroll()
  assert.equal(calls[0].aborted, true)
  el.scrollTop = 440
  enabled = false
  time += 350
  paging.wheel(wheel)
  enabled = true
  paging.wheel(wheel)
  paging.reset()
  el.clientHeight = 0
  paging.wheel(wheel)
  paging.reset()
  el.clientHeight = 160
  paging.scroll()
  assert.equal(calls.length, 1)
  paging.keydown({ ...wheel, key: 'PageDown', repeat: false })
  paging.keydown({ ...wheel, key: 'PageDown', repeat: true })
  assert.equal(calls.length, 2)
})

test('rapid paging waits out only the remaining time, coalesces input and does not hold the other feed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse(edition.checkedAt) })
  const calls: string[] = []
  const session = createFeedSession('one', async (path) => {
    calls.push(path)
    return { ...edition, more: path.includes('more=3') ? '' : path.includes('more=2') ? '3' : '2' }
  })
  await session.update('headlines', 'auto')
  await session.update('wire', 'auto')
  await session.update('headlines', 'more')
  t.mock.timers.tick(1059)
  const older = session.update('headlines', 'more')
  await session.update('headlines', 'more')
  await session.update('wire', 'more')
  t.mock.timers.tick(1940)
  assert.equal(session.pending.headlines, true)
  assert.equal(calls.length, 4)
  assert.equal(calls[3], '/v1/news/feed?section=wire&more=2')
  t.mock.timers.tick(1)
  await older
  await session.update('headlines', 'more')
  assert.equal(calls.length, 5)
  assert.equal(calls[4], '/v1/news/feed?section=headlines&more=3')
  assert.equal(session.errors.headlines, '')
  assert.equal(session.pending.headlines, false)
})

test('leaving the list cancels delayed paging without an error or a background request', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse(edition.checkedAt) })
  let calls = 0
  const session = createFeedSession('one', async () => {
    calls++
    return edition
  })
  await session.update('wire', 'auto')
  await session.update('wire', 'more')
  const controller = new AbortController()
  const page = session.update('wire', 'more', controller.signal)
  controller.abort()
  await page
  t.mock.timers.tick(3000)
  assert.equal(calls, 2)
  assert.equal(session.pending.wire, false)
  assert.equal(session.errors.wire, '')
  assert.deepEqual(session.editions.wire, edition)
})

test('a shared cursor cooldown retries once, unlike quota errors or a head refresh', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse(edition.checkedAt) })
  for (const message of ['请稍后再试', 'rate_limited']) {
    let pages = 0
    const session = createFeedSession('one', async (path) => {
      if (!path.includes('&more=')) return edition
      pages++
      throw new GatewayError(message, 429)
    })
    await session.update('wire', 'auto')
    const page = session.update('wire', 'more')
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(pages, 1)
    assert.equal(session.pending.wire, message === '请稍后再试')
    t.mock.timers.tick(3000)
    await page
    assert.equal(pages, message === '请稍后再试' ? 2 : 1)
    assert.equal(session.errors.wire, 'slowDown')
    assert.deepEqual(session.editions.wire, edition)
  }
})
