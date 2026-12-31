import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { createSSRApp, h } from 'vue'
import VueMarkdown from 'vue-markdown-render'
import { renderToString } from 'vue/server-renderer'

import type { AnalysisKind, AnalysisPost, AnalysisView } from '../src/market/stockAnalysis'

import { GatewayError } from '../src/market/gatewayTransport'
import { analysisMarkdown, analysisSource, canAnalyze, createAnalysisSession, evidenceSources, evidenceTables, metricText, reportOutdated, reportTime } from '../src/market/stockAnalysis'

const code = 'SZ002086'
const revision = 'a'.repeat(64)
const facts = { code, kind: 'trend', asOf: '2026-12-21', metrics: [-3, 11, null], overview: '数据', tables: [], references: [] }
const review = { title: '示例', paragraphs: ['第一段', '第二段'], references: [] }
const available = { revision, facts, state: 'available', manual: true }
const pending = { ...available, state: 'pending' }
const ready = { ...available, state: 'ready', review }

function harness(kind: AnalysisKind = 'trend', ticker = code) {
  const views: AnalysisView[] = []
  const session = createAnalysisSession(ticker, kind, v => views.push(v))
  let visible = true
  return {
    views,
    get last() {
      return views[views.length - 1]
    },
    run: (post: AnalysisPost) => session.load(post, () => visible),
    analyze: (post: AnalysisPost) => session.analyze(post, () => visible),
    cancel: session.cancel,
    hide: () => {
      visible = false
    },
  }
}

test('only user-selected mainland companies have an analysis session', async () => {
  for (const s of [code, 'SZ001001', 'SZ301001', 'SH605001', 'SH688001']) assert.ok(canAnalyze(s))
  for (const s of ['', 'SH000001', 'SZ399001', 'SZ159593', 'SH510050', 'HK00700', 'SZ002086/']) {
    const view = harness('trend', s)
    await view.run(async () => assert.fail('should not request'))
    assert.equal(view.views.length, 0)
  }
  const inactive = harness()
  inactive.hide()
  await inactive.run(async () => assert.fail('no request while hidden'))
  assert.equal(inactive.views.length, 0)
})

test('opening and refreshing never start a job, explicit Analyze coalesces double clicks and only polls status', async () => {
  const view = harness()
  const requests: unknown[] = []
  const post: AnalysisPost = async (body) => {
    requests.push(body)
    if (body.action === 'facts') return available
    return body.action === 'analyze' ? pending : ready
  }
  await view.analyze(post)
  assert.deepEqual(requests, [])
  await Promise.all([view.run(post), view.run(post)])
  await view.run(post)
  const read = { code, kind: 'trend', action: 'facts' }
  assert.deepEqual(requests, [read, read])
  assert.deepEqual(view.last, { busy: false, facts, canStart: true })
  await Promise.all([view.analyze(post), view.analyze(post), view.run(post)])
  await view.analyze(post)
  assert.deepEqual(requests, [read, read, { ...read, action: 'analyze', revision }, { ...read, action: 'status', revision }])
  assert.ok(view.views.some(v => v.thinking && v.facts === facts))
  assert.deepEqual(view.last, { busy: false, facts, review })
})

test('cached, disabled and legacy gateways cannot start a job, including on financial reports', async () => {
  for (const state of ['ready', 'disabled', 'available']) {
    const session = harness('finance')
    const steps: string[] = []
    const post: AnalysisPost = async (body) => {
      steps.push(body.action)
      return { ...ready, state, manual: state === 'available' ? undefined : true, facts: { ...facts, kind: 'finance' } }
    }
    await session.run(post)
    await session.analyze(post)
    assert.deepEqual(steps, ['facts'])
    assert.equal(!!session.last.review, state === 'ready')
    if (state === 'available') assert.equal(session.last.issue, 'upgrade')
    assert.equal(session.last.facts?.kind, 'finance')
  }
})

test('reopening during analysis only reads the existing job and stops polling if the gateway stalls', async () => {
  const view = harness()
  const steps: string[] = []
  await view.run(async (body) => {
    steps.push(body.action)
    return steps.length < 3 ? pending : ready
  })
  assert.deepEqual(steps, ['facts', 'status', 'status'])
  assert.equal(view.last.review, review)
  let polls = 0
  await view.run(async (body) => {
    assert.notEqual(body.action, 'analyze')
    polls++
    return pending
  })
  assert.equal(view.last.issue, 'waiting')
  assert.equal(polls, 23)
  await view.analyze(async () => assert.fail('unknown state must not be retried as Analyze'))
})

test('tab, account and visibility changes suppress late work; discarded replies never replace another report', async () => {
  const leaving = harness()
  const hidden = harness()
  const second = harness()
  await leaving.run(async () => {
    leaving.cancel()
    return available
  })
  assert.equal(leaving.views.length, 1)
  await hidden.run(async (body) => {
    assert.equal(body.action, 'facts')
    hidden.hide()
    return pending
  })
  assert.equal(hidden.last.issue, 'waiting')
  assert.equal(hidden.last.facts, facts)
  await hidden.analyze(async () => assert.fail('nothing while hidden'))
  await second.run(async () => available)
  await second.analyze(async (body) => {
    assert.equal(body.action, 'analyze')
    second.cancel()
    return ready
  })
  await second.analyze(async () => assert.fail('cannot reuse a canceled version'))
  assert.ok(!second.last.review)
})

test('after a transport failure, refresh checks the result without resubmitting', async () => {
  const view = harness()
  await view.run(async () => available)
  await view.analyze(async () => {
    throw new Error('lost response')
  })
  assert.equal(view.last.issue, 'unavailable')
  await view.analyze(async () => assert.fail('only offer free refresh'))
  await view.run(async (body) => {
    assert.equal(body.action, 'facts')
    return ready
  })
  assert.equal(view.last.review, review)
})

test('malformed, stale and cross-security responses cannot display an interpretation or trigger a paid request', async () => {
  for (const data of [
    { ...available, revision: '' },
    { ...available, facts: { ...facts, code: 'SH600036' } },
    { ...available, facts: { ...facts, kind: 'finance' } },
    { ...available, facts: { ...facts, metrics: [null, null, '12'] } },
    { ...ready, review: { ...review, comparison: {} } },
    { ...ready, review: { ...review, tables: [{ title: '标题', columns: ['日期'], rows: [['不', '匹配']] }] } },
    { ...ready, review: { ...review, findings: [] } },
    { ...ready, review: { ...review, paragraphs: ['正文'], findings: [{ text: '正文', heading: '业务', sources: [0] }] } },
  ]) {
    const view = harness()
    await view.run(async (body) => {
      assert.equal(body.action, 'facts')
      return data
    })
    assert.equal(view.last.issue, 'data')
    assert.equal(view.last.review, undefined)
  }
  const view = harness()
  await view.run(async () => available)
  await view.analyze(async () => ({ ...ready, revision: 'b'.repeat(64) }))
  assert.equal(view.last.issue, 'unavailable')
  assert.equal(view.last.facts, facts)
})

test('old gateway, disabled provider and upstream errors retain the numbers without exposing raw errors', async () => {
  const view = harness()
  await view.run(async () => {
    throw new GatewayError('not_found', 404)
  })
  assert.equal(view.last.issue, 'upgrade')
  await view.run(async () => available)
  await view.analyze(async () => {
    throw new GatewayError('internal details', 409)
  })
  assert.equal(view.last.issue, 'stale')
  assert.equal(view.last.facts, facts)
  for (const reason of ['invalid', 'busy', 'balance', 'unauthorized', 'empty', 'limit', 'interrupted', 'filtered', 'timeout']) {
    await view.run(async () => available)
    await view.analyze(async () => ({ ...available, state: 'failed', reason }))
    assert.equal(view.last.canStart, reason !== 'balance' && reason !== 'unauthorized')
    assert.equal(view.last.issue, reason)
    assert.equal(view.last.facts, facts)
  }
  await view.run(async () => ready)
  await view.run(async () => {
    throw new Error('internal details')
  })
  assert.equal(view.last.review, review)
  assert.doesNotMatch(JSON.stringify(view.last), /internal details/)
})

test('sections keep their sources, merge duplicate filings and put daily detail below the shorter evidence', async () => {
  const view = harness('finance')
  const source = { title: '一季报', url: 'https://data.eastmoney.com/notices/detail/002086/AN202610281831106191.html', excerpt: '查看原文', date: '2026-04-28' }
  const main = { title: '概览', columns: ['科目'], rows: [['利润']] }
  const history = { title: '明细', columns: ['科目'], rows: Array.from({ length: 61 }, () => ['日线']) }
  const supplement = { title: '构成', columns: ['科目'], rows: [['主营']] }
  const findings = [{ heading: '利润来源', text: '判断', sources: [0] }, { heading: '现金流', text: '依据', sources: [0] }]
  await view.run(async (body) => {
    assert.equal(body.action, 'facts')
    return {
      ...ready,
      facts: { ...facts, kind: 'finance', tables: [main, history, { ...main, title: '短表' }], references: [source] },
      review: { ...review, references: [{ ...source, excerpt: '公司披露原因' }], tables: [supplement], findings },
    }
  })
  assert.deepEqual(view.last.review?.findings, findings)
  assert.deepEqual(evidenceTables(view.last).map(t => t.title), ['概览', '构成', '短表', '明细'])
  assert.deepEqual(evidenceSources(view.last), [{ ...source, excerpt: '公司披露原因', headings: ['利润来源', '现金流'] }])
  assert.equal(view.last.canStart, undefined)
})

test('numbers keep meaningful precision; only approved secure sources are clickable', () => {
  assert.equal(metricText(null, false, true), '—')
  assert.equal(metricText(-6793.11, true, true), '-6,793 万')
  assert.equal(metricText(11647600, true, true), '1,165 亿')
  assert.equal(metricText(-1.78, false, true), '-1.78%')
  assert.equal(metricText(0.37, false, true), '+0.37%')
  assert.ok(analysisSource('https://data.eastmoney.com/notices/detail/002086/AN202610281831106191.html'))
  assert.equal(analysisSource('https://guba.eastmoney.com/'), undefined)
  for (const url of ['file:///tmp/local', 'javascript:alert(1)', 'https://example.com', 'https://eastmoney.com.invalid', 'https://user:token@finance.eastmoney.com/', 'http://finance.eastmoney.com/', 'https://finance.eastmoney.com:8080/']) {
    assert.equal(analysisSource(url), undefined)
  }
})

test('a long job only reads status and accepts Markdown without a separate title or evidence schema', async () => {
  const session = harness()
  const markdown = '# 判断\n\n**关键**：需要对比。\n\n- 先看变化\n- 再看业务'
  const source = { title: '公司公告', date: '2026-12-18', excerpt: '原始材料', url: 'https://www.cninfo.com.cn/' }
  const table = { title: '数据', columns: ['科目'], rows: [['营收']] }
  let polls = 0
  await session.run(async ({ action }) => {
    if (action === 'facts') return pending
    assert.equal(action, 'status')
    if (++polls < 13) return pending
    return { ...ready, review: { markdown, references: [source, null], comparison: {}, tables: [{}, table], findings: ['not required'] } }
  })
  assert.equal(polls, 13)
  assert.equal(session.last.review?.markdown, markdown)
  assert.deepEqual(evidenceTables(session.last), [table])
  assert.deepEqual(evidenceSources(session.last), [{ ...source, headings: [] }])
  assert.equal(session.last.canStart, undefined)
  await session.run(async () => ({ ...ready, review: { markdown } }))
  assert.equal(session.last.review?.markdown, markdown)
  assert.deepEqual(evidenceSources(session.last), [])
  await session.run(async () => ({ ...ready, review: { ...review, markdown: '   ', partial: true } }))
  assert.equal(session.last.review?.markdown, undefined)
  assert.equal(session.last.review?.paragraphs, review.paragraphs)
  await session.analyze(async () => assert.fail('valid legacy answer must not regenerate'))
})

test('partial Markdown survives reopen and retry failure and cannot silently trigger a new job', async () => {
  const session = harness()
  const steps: string[] = []
  const markdown = '先保留已经返回的内容。'
  const partial = { ...ready, review: { markdown, partial: true } }
  const post: AnalysisPost = async ({ action }) => {
    steps.push(action)
    if (action === 'analyze') return pending
    if (action === 'status') return { ...partial, reason: 'timeout' }
    return partial
  }
  await session.run(post)
  assert.equal(session.last.review?.markdown, markdown)
  assert.equal(session.last.canStart, true)
  assert.equal(session.last.issue, 'partial')
  await session.run(post)
  assert.deepEqual(steps, ['facts', 'facts'])
  await Promise.all([session.analyze(post), session.analyze(post)])
  assert.deepEqual(steps, ['facts', 'facts', 'analyze', 'status'])
  assert.equal(session.last.review?.markdown, markdown)
  assert.equal(session.last.issue, 'timeout')
  assert.equal(session.last.canStart, true)
  await session.run(async () => ({ ...partial, manual: undefined }))
  assert.equal(session.last.review?.markdown, markdown)
  assert.equal(session.last.canStart, false)
  await session.analyze(async () => assert.fail('do not spend on a read-only connection'))
})

test('Markdown renders emphasis and lists without executable HTML, navigation or image requests', async () => {
  const source = [
    '## 关注现金流',
    '',
    '**证据**：第一段。',
    '下一行。',
    '',
    '- [材料](https://untrusted.invalid/news)',
    '- 另一项',
    '',
    '1. 单季',
    '2. 同比',
    '',
    '<script>alert(1)</script>',
    '<img src="https://untrusted.invalid/x">',
    '![图片](https://untrusted.invalid/a.png)',
    '<https://untrusted.invalid/abc>',
    '[链接](javascript:alert(1))',
  ].join('\n')
  const html = await renderToString(createSSRApp({ render: () => h(VueMarkdown, { ...analysisMarkdown, source }) }))
  assert.match(html, /<h2>关注现金流<\/h2>/)
  assert.match(html, /<strong>证据<\/strong>：第一段。<br>/)
  assert.match(html, /<ul>\s*<li>材料<\/li>/)
  assert.match(html, /<ol>\s*<li>单季<\/li>/)
  assert.doesNotMatch(html, /<(?:a|script|img|iframe)\b|href=|a\.png/i)
})

const reportId = 'f'.repeat(32)
const previousReport = {
  markdown: '此前生成的报告',
  reportId,
  generatedAt: '2026-12-23T02:01:23.000Z',
  analysisAt: '2026-12-23T02:00:58.000Z',
  marketAt: '2026-12-23T10:00:00+08:00',
  references: [],
}

test('report age uses the evidence clock, counts no lunch break, and never depends on the computer time zone', () => {
  const at = (time: string) => Date.parse(`2026-12-23T${time}+08:00`)
  assert.equal(reportTime(previousReport.generatedAt), '12/23 10:01')
  assert.equal(reportTime(previousReport.marketAt, true), '2026-12-23 10:00:00 UTC+8')
  assert.equal(reportTime('2026-12-31T16:02:09Z'), '01/01 00:02')
  assert.equal(reportTime('2026-12-23 14:43:01'), '')
  assert.equal(reportOutdated('trend', previousReport, at('10:29:59')), false)
  assert.equal(reportOutdated('trend', previousReport, at('10:30:00')), true)
  const nearLunch = { ...previousReport, marketAt: '2026-12-23T11:20:00+08:00', generatedAt: '2026-12-23T11:21:00+08:00' }
  assert.equal(reportOutdated('trend', nearLunch, at('12:55:00')), false)
  assert.equal(reportOutdated('trend', nearLunch, at('13:19:59')), false)
  assert.equal(reportOutdated('trend', nearLunch, at('13:20:00')), true)
  const late = { ...previousReport, marketAt: '2026-12-23T14:52:00+08:00', generatedAt: '2026-12-23T14:53:00+08:00' }
  assert.equal(reportOutdated('trend', late, at('15:04:59')), false)
  assert.equal(reportOutdated('trend', late, at('15:05:00')), true)
  const acrossClose = { ...review, analysisAt: '2026-12-23T15:04:59+08:00', generatedAt: '2026-12-23T15:05:20+08:00' }
  assert.equal(reportOutdated('trend', acrossClose, at('15:05:21')), true)
  const after = { ...review, generatedAt: '2026-12-23T16:05:00+08:00' }
  assert.equal(reportOutdated('trend', after, at('23:30:00')), false)
  assert.equal(reportOutdated('trend', after, Date.parse('2026-12-24T09:59:59+08:00')), false)
  assert.equal(reportOutdated('trend', after, Date.parse('2026-12-24T10:00:00+08:00')), true)
  const friday = { ...review, generatedAt: '2026-12-25T16:05:00+08:00' }
  assert.equal(reportOutdated('trend', friday, Date.parse('2026-12-26T14:00:00+08:00')), false)
  assert.equal(reportOutdated('trend', friday, Date.parse('2026-12-26T16:05:00+08:00')), true)
  assert.equal(reportOutdated('trend', { ...review, generatedAt: 'bad' }, Date.now()), false)
  const generated = Date.parse(previousReport.generatedAt)
  assert.equal(reportOutdated('finance', previousReport, generated + 604799999), false)
  assert.equal(reportOutdated('finance', previousReport, generated + 604800000), true)
})

test('a changed data revision keeps the report, its evidence and the latest token for manual replacement', async () => {
  for (const kind of ['trend', 'finance'] as const) {
    const session = harness(kind)
    const original = { ...facts, kind, tables: [{ title: '原始依据', columns: ['指标'], rows: [['原值']] }] }
    const current = { ...original, tables: [{ title: '更新依据', columns: ['指标'], rows: [['新值']] }] }
    const packet = { ...ready, facts: original, latestFacts: current, review: { ...previousReport, outdated: true } }
    const now = Date.parse(previousReport.generatedAt)
    await session.run(async (body) => {
      assert.equal(body.action, 'facts')
      return packet
    })
    assert.equal(session.last.review?.markdown, previousReport.markdown)
    assert.equal(session.last.review?.generatedAt, previousReport.generatedAt)
    assert.equal(reportOutdated(kind, session.last.review, now), true)
    assert.deepEqual(evidenceTables(session.last), original.tables)
    await session.analyze(async (body) => {
      assert.deepEqual(body, { action: 'reanalyze', code, kind, revision, reportId })
      return { ...ready, facts: current, review: { ...previousReport, reportId: '9'.repeat(32) } }
    })
    assert.deepEqual(evidenceTables(session.last), current.tables)
    assert.equal(reportOutdated(kind, session.last.review, now), false)
  }
})

test('a status conflict after the close reattaches once using facts without another paid request', async () => {
  const session = harness()
  await session.run(async () => available)
  const actions: string[] = []
  const newer = 'b'.repeat(64)
  await session.analyze(async (body) => {
    actions.push(body.action)
    if (body.action === 'analyze') return pending
    if (body.action === 'status') throw new GatewayError('changed', 409)
    return { ...ready, revision: newer, review: { ...previousReport, outdated: true } }
  })
  assert.deepEqual(actions, ['analyze', 'status', 'facts'])
  assert.equal(session.last.review?.reportId, reportId)
  assert.equal(session.last.canStart, true)
  actions.length = 0
  await session.analyze(async (body) => {
    actions.push(body.action)
    if (body.action !== 'facts') assert.equal(body.revision, newer)
    if (body.action === 'status') throw new GatewayError('changed', 409)
    return { ...pending, revision: newer, review: previousReport }
  })
  assert.deepEqual(actions, ['reanalyze', 'status', 'facts', 'status'])
  assert.equal(session.last.issue, 'stale')
  assert.equal(session.last.review?.reportId, reportId)
  assert.ok(!session.last.canStart)
})

test('complete reports require a deliberate reanalyze with the exact report ID; reads and double clicks are free', async () => {
  for (const kind of ['trend', 'finance'] as const) {
    const session = harness(kind)
    const calls: unknown[] = []
    const packet = { ...ready, facts: { ...facts, kind }, review: previousReport }
    const post: AnalysisPost = async (body) => {
      calls.push(body)
      if (body.action === 'facts') return packet
      if (body.action === 'reanalyze') return { ...packet, state: 'pending' }
      if (body.action !== 'status') throw new Error('unexpected request')
      assert.equal(session.last.thinking, true)
      assert.equal(session.last.review?.markdown, previousReport.markdown)
      assert.equal(session.last.review?.generatedAt, previousReport.generatedAt)
      return { ...packet, review: { ...previousReport, reportId: '1'.repeat(32), markdown: '更新后的报告', generatedAt: '2026-12-23T03:02:57Z' } }
    }
    await session.run(post)
    assert.equal(session.last.review?.marketAt, kind === 'trend' ? previousReport.marketAt : undefined)
    assert.equal(session.last.canStart, true)
    await session.run(post)
    await Promise.all([session.analyze(post), session.analyze(post), session.run(post)])
    assert.deepEqual(calls, [{ code, kind, action: 'facts' }, { code, kind, action: 'facts' }, { code, kind, action: 'reanalyze', reportId, revision }, { code, kind, action: 'status', revision }])
    assert.equal(session.last.review?.markdown, '更新后的报告')
    assert.equal(session.last.canStart, true)
    assert.equal(reportTime(session.last.review?.generatedAt), '12/23 11:02')
  }
})

test('reopening a replacement job or losing its response never discards an earlier report or resubmits', async () => {
  const session = harness()
  const actions: string[] = []
  const post: AnalysisPost = async ({ action }) => {
    actions.push(action)
    if (action === 'facts') return { ...pending, review: previousReport }
    assert.equal(session.last.review?.reportId, reportId)
    return { ...ready, review: previousReport, reason: 'interrupted' }
  }
  await session.run(post)
  assert.deepEqual(actions, ['facts', 'status'])
  assert.equal(session.last.issue, 'interrupted')
  assert.equal(session.last.review?.markdown, previousReport.markdown)
  assert.equal(session.last.canStart, true)
  await session.analyze(async ({ action }) => {
    assert.equal(action, 'reanalyze')
    throw new Error('lost response')
  })
  assert.equal(session.last.review?.markdown, previousReport.markdown)
  assert.ok(!session.last.canStart)
  await session.analyze(async () => assert.fail('do not resubmit'))
  await session.run(async () => ({ ...pending, review: previousReport }))
  assert.equal(session.last.review?.markdown, previousReport.markdown)
  assert.equal(session.last.issue, 'waiting')
})

test('unknown report metadata never hides valid Markdown or authorizes paid regeneration', async () => {
  const session = harness()
  await session.run(async () => ({ ...ready, review: { ...previousReport, generatedAt: 'invalid', marketAt: [], reportId: 123 } }))
  assert.equal(session.last.review?.markdown, previousReport.markdown)
  assert.ok(!session.last.canStart)
  assert.ok(!session.last.review?.marketAt)
  assert.ok(!session.last.review?.generatedAt)
  await session.run(async () => ({ ...ready, manual: false, review: previousReport }))
  assert.ok(!session.last.canStart)
  await session.analyze(async () => assert.fail('manual capability required'))
})
