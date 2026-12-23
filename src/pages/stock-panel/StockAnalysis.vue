<script setup lang="ts">
import { openUrl } from '@tauri-apps/plugin-opener'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { AnalysisKind, AnalysisView } from '@/market/stockAnalysis'

import { captureGatewayConnection, requestGateway } from '@/market/gatewayRequest'
import { analysisMarkdown, analysisSource, createAnalysisSession, evidenceSources, evidenceTables, metricText, reportOutdated, reportTime } from '@/market/stockAnalysis'

const props = defineProps<{
  code: string
  kind: AnalysisKind
  active: boolean
  refreshToken: number
}>()

const emit = defineEmits<{ activity: [] }>()

const VueMarkdown = defineAsyncComponent(() => import('vue-markdown-render'))

const { locale, t } = useI18n()
const zh = computed(() => locale.value.startsWith('zh'))
const view = shallowRef<AnalysisView>({ busy: false })
const details = ref(false)
const linkError = ref(false)
const scroll = ref<HTMLElement>()
const session = createAnalysisSession(props.code, props.kind, (next) => {
  view.value = next
})
const busy = computed(() => view.value.busy)
const facts = computed(() => view.value.facts)
const review = computed(() => view.value.review)
const trend = computed(() => props.kind === 'trend')
const now = ref(Date.now())
const generated = computed(() => reportTime(review.value?.generatedAt))
const intraday = computed(() => reportTime(review.value?.marketAt))
const outdated = computed(() => reportOutdated(props.kind, review.value, now.value))
const stamp = computed(() => {
  const date = facts.value?.asOf
  if (!date) return ''
  if (intraday.value) return t('panelText.analysis.intraday', { time: intraday.value })
  if (trend.value) return `${date.slice(5).replace('-', '/')} ${t('panelText.analysis.close')}`
  const q = Number(date.slice(5, 7)) / 3 - 1
  return `${date.slice(0, 4)} ${t(`panelText.analysis.periods[${q}]`)}`
})
const timing = computed(() => {
  const article = review.value
  const lines = []
  if (article?.marketAt) lines.push(t('panelText.analysis.intraday', { time: reportTime(article.marketAt, true) }))
  if (article?.analysisAt) lines.push(t('panelText.analysis.collected', { time: reportTime(article.analysisAt, true) }))
  if (article?.generatedAt) lines.push(t('panelText.analysis.generated', { time: reportTime(article.generatedAt, true) }))
  return lines.join('\n')
})
const shortTiming = computed(() => {
  const at = reportTime(review.value?.analysisAt)
  return [
    at && t('panelText.analysis.collected', { time: at }),
    generated.value && t('panelText.analysis.generated', { time: generated.value }),
    'UTC+8',
  ].filter(Boolean).join(' · ')
})
function referenceTime(date: string, at?: string) {
  const published = reportTime(at)
  if (!published) return date
  // The date on a PDF and its actual publication time can be a day apart.
  const label = t('panelText.analysis.published', { time: published })
  if (reportTime(at, true).slice(0, 10) === date) return label
  return `${t('panelText.analysis.dated', { date })} · ${label}`
}
const metrics = computed(() => facts.value?.metrics.map((v, i) => {
  const neutral = v === null || !v || (trend.value ? i === 2 : i > 0)
  const text = metricText(v, !trend.value && i > 0, zh.value)
  return {
    label: intraday.value ? t(`panelText.analysis.closeMetrics[${i}]`) : t(`panelText.analysis.${props.kind}Metrics[${i}]`),
    value: text,
    tone: neutral ? '' : v > 0 ? 'up' : 'down',
    small: text.length >= 10,
  }
}))
const references = computed(() => evidenceSources(view.value))
const tables = computed(() => evidenceTables(view.value))
const paragraphs = computed(() => review.value?.findings
  ?? (review.value?.paragraphs ?? [facts.value?.overview]).map(text => ({ heading: '', text })))
const retryable = computed(() => view.value.issue && !['disabled', 'unauthorized', 'balance', 'upgrade', 'auth', 'connection'].includes(view.value.issue))
const status = computed(() => {
  if (busy.value) return t(view.value.thinking ? 'panelText.analysis.working' : 'panelText.analysis.fetching')
  if (view.value.issue) return t(`panelText.analysis.${view.value.issue}`)
  return t('panelText.analysis.ai')
})

function run(mode: 'load' | 'analyze') {
  if (!props.active || busy.value) return
  let connection
  try {
    connection = captureGatewayConnection()
  } catch {
    view.value = { ...view.value, busy: false, canStart: false, issue: 'connection' }
    return
  }
  const target = { ...connection, timeoutMs: 30_000 }
  void session[mode](body => requestGateway('/v1/analysis', 'POST', body, target), () => props.active)
}

function load() {
  run('load')
}

function analyze(event: MouseEvent) {
  // A quick second click on a just-replaced Refresh/Retry is not a new intent.
  if (event.detail > 1 || !view.value.canStart) return
  run('analyze')
}

// Only the age label ticks. No periodic requests or automatic generation.
watch([() => props.active, generated], ([active, time], _, onCleanup) => {
  now.value = Date.now()
  if (!active || !time) return
  const timer = window.setInterval(() => {
    now.value = Date.now()
  }, 30_000)
  onCleanup(() => window.clearInterval(timer))
})
watch(() => review.value?.reportId, (next, previous) => {
  if (next && next !== previous && scroll.value) scroll.value.scrollTop = 0
})

onMounted(load)
watch(() => props.refreshToken, load)
watch(() => props.active, (active) => {
  if (active) return load()
  session.cancel()
  view.value = { ...view.value, busy: false, thinking: false, canStart: false }
})
onBeforeUnmount(session.cancel)

async function visit(value: string) {
  const url = analysisSource(value)
  if (!url) return
  emit('activity')
  linkError.value = false
  try {
    await openUrl(url)
  } catch {
    linkError.value = true
  }
}

function showEvidence(show: boolean) {
  details.value = show
  linkError.value = false
  emit('activity')
  void nextTick(() => {
    if (scroll.value) scroll.value.scrollTop = 0
  })
}
function back() {
  if (!details.value) return false
  showEvidence(false)
  return true
}
defineExpose({ busy, stamp, back })
</script>

<template>
  <section
    :aria-busy="busy"
    class="analysis"
    @pointerdown="emit('activity')"
  >
    <div
      v-if="!facts"
      class="message"
      role="status"
    >
      {{ status }}
      <button
        v-if="retryable && !busy"
        class="retry"
        type="button"
        @click.stop="load"
      >
        {{ t('panelText.common.retry') }}
      </button>
    </div>
    <template v-else-if="!details">
      <div
        ref="scroll"
        class="summary panel-scroll"
        tabindex="0"
      >
        <dl
          class="metrics"
          :title="intraday ? `${facts.asOf} ${t('panelText.analysis.close')}` : undefined"
        >
          <div
            v-for="item in metrics"
            :key="item.label"
          >
            <dt>{{ item.label }}</dt>
            <dd :class="[item.tone, { small: item.small }]">
              {{ item.value }}
            </dd>
          </div>
        </dl>
        <article aria-live="polite">
          <VueMarkdown
            v-if="review?.markdown"
            v-bind="analysisMarkdown"
            class="markdown"
            :source="review.markdown"
          />
          <template v-else>
            <h3>{{ review?.title ?? t('panelText.analysis.numbers') }}</h3>
            <p
              v-for="(paragraph, i) in paragraphs"
              :key="i"
            >
              <strong v-if="paragraph.heading">{{ paragraph.heading }}：</strong>{{ paragraph.text }}
            </p>
          </template>
        </article>
      </div>
      <footer>
        <button
          v-if="view.canStart"
          class="analyze"
          :class="{ replace: review && !outdated && !view.issue }"
          type="button"
          @click.stop="analyze"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
          >
            <path d="M7 2Q8 8 13 9Q8 10 7 15Q6 10 1 9Q6 8 7 2ZM13 1V5M11 3H15" />
          </svg>
          {{ t(view.issue || review ? 'panelText.analysis.reanalyze' : 'panelText.analysis.analyze') }}
        </button>
        <span
          v-if="generated && !busy && !view.issue"
          class="report-time"
          role="status"
          :title="timing"
        >
          <time
            :aria-label="t('panelText.analysis.generated', { time: generated })"
            :datetime="review?.generatedAt"
          >{{ outdated && !zh ? generated : t('panelText.analysis.generated', { time: generated }) }}</time>
          <strong v-if="outdated">{{ t('panelText.analysis.outdated') }}</strong>
        </span>
        <span
          v-else-if="!view.canStart || view.issue"
          role="status"
          :title="timing || undefined"
        >
          <svg
            v-if="view.thinking || (review && !view.issue)"
            aria-hidden="true"
            viewBox="0 0 16 16"
          >
            <path d="M7 2Q8 8 13 9Q8 10 7 15Q6 10 1 9Q6 8 7 2ZM13 1V5M11 3H15" />
          </svg>
          {{ status }}
          <small v-if="generated && !busy && view.issue && !review?.partial">{{ t('panelText.analysis.retained') }}</small>
        </span>
        <button
          v-if="retryable && !busy && !view.canStart"
          class="retry"
          type="button"
          @click.stop="load"
        >
          {{ t('panelText.analysis.refresh') }}
        </button>
        <button
          class="proof"
          type="button"
          @click.stop="showEvidence(true)"
        >
          {{ t('panelText.analysis.evidence') }}
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
          ><path d="m6 3 5 5-5 5" /></svg>
        </button>
      </footer>
    </template>
    <template v-else>
      <div class="basis-heading">
        <b v-if="intraday">{{ t('panelText.analysis.liveOrigin') }}</b>
        <b v-else>{{ t(trend ? 'panelText.analysis.trendOrigin' : 'panelText.analysis.financeOrigin') }}</b>
        <span v-if="intraday">{{ facts.asOf }} {{ t('panelText.analysis.close') }}</span>
        <span v-else-if="facts.published">{{ t('panelText.analysis.disclosure', { date: facts.published }) }}</span>
      </div>
      <div
        ref="scroll"
        class="evidence panel-scroll"
        tabindex="0"
      >
        <p
          v-if="generated"
          class="timing"
          :title="timing"
        >
          {{ shortTiming }}
        </p>
        <template
          v-for="(table, i) in tables"
          :key="table.title"
        >
          <table>
            <caption>{{ table.title }}</caption>
            <thead>
              <tr>
                <th
                  v-for="(column, x) in table.columns"
                  :key="x"
                  scope="col"
                >
                  {{ column }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(row, y) in table.rows"
                :key="y"
              >
                <td
                  v-for="(cell, x) in row"
                  :key="x"
                  :class="{ up: cell.startsWith('+') && cell.endsWith('%'), down: cell.startsWith('-') && cell.endsWith('%') }"
                >
                  {{ cell }}
                </td>
              </tr>
            </tbody>
          </table>
          <template v-if="i === 0">
            <p v-if="facts.business">
              {{ facts.business }}
            </p>
            <div
              v-for="item in references"
              :key="item.url"
              class="reference"
            >
              <button
                :disabled="!analysisSource(item.url)"
                type="button"
                @click.stop="visit(item.url)"
              >
                <span>{{ item.title }}</span>
                <svg
                  v-if="analysisSource(item.url)"
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                ><path d="M4 12 12 4M5 4h7v7" /></svg>
              </button>
              <span :title="reportTime(item.publishedAt, true) || undefined">
                {{ referenceTime(item.date, item.publishedAt) }}
              </span>
              <details v-if="item.excerpt.length > 90">
                <summary>
                  {{ t('panelText.analysis.excerpt') }}
                  <span v-if="item.headings.length"> · {{ item.headings.join(' / ') }}</span>
                </summary>
                <p>{{ item.excerpt }}</p>
              </details>
              <p v-else-if="item.excerpt">
                {{ item.excerpt }}
              </p>
            </div>
            <p
              v-if="linkError"
              role="status"
            >
              {{ t('panelText.analysis.openFailed') }}
            </p>
          </template>
        </template>
        <p class="note">
          {{ t(trend ? 'panelText.analysis.trendNote' : 'panelText.analysis.financeNote') }}
        </p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.analysis {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.summary,
.evidence {
  flex: 1;
  min-height: 0;
  overflow: hidden auto;
  overscroll-behavior: contain;
  padding-inline: 5px;
  outline-offset: -1px;
}
.message {
  display: flex;
  flex: 1;
  justify-content: center;
  align-items: center;
  gap: 6px;
  color: var(--panel-muted);
}
.metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0;
  padding: 5px 0;
  border-bottom: var(--news-rule);
  white-space: nowrap;
  line-height: 1.25;
}
.metrics > div:nth-child(2) {
  text-align: center;
}
.metrics > div:last-child {
  text-align: right;
}
dt {
  color: var(--panel-muted);
  font-size: 9px;
}
dd {
  margin: 1px 0 0;
  font-size: 12px;
  font-weight: 650;
  letter-spacing: -0.12px;
}
dd.small {
  font-size: 11px;
}
.up {
  color: var(--panel-rise);
}
.down {
  color: var(--panel-fall);
}
article {
  padding: 7px 0 3px;
  overflow-wrap: anywhere;
  text-wrap: pretty;
}
article h3,
.markdown :deep(:is(h1, h2, h3, h4, h5, h6)) {
  margin: 0;
  color: inherit;
  font-size: 11.5px;
  line-height: 1.4;
  font-weight: 650;
}
p {
  margin: 4px 0 0;
  line-height: 1.5;
}
article p + p {
  margin-top: 6px;
}
article strong,
.markdown :deep(strong) {
  font-weight: 650;
}
.markdown {
  line-height: 1.55;
}
.markdown :deep(:is(p, ul, ol, blockquote, pre, table)) {
  margin: 0;
}
.markdown :deep(* + :is(p, ul, ol, blockquote, pre, table)) {
  margin-top: 5px;
}
.markdown :deep(:is(h1, h2, h3, h4, h5, h6):not(:first-child)) {
  margin-top: 9px;
  font-size: 10.5px;
}
.markdown :deep(:is(ul, ol)) {
  padding-left: 1.5em;
}
.markdown :deep(ul) {
  list-style: disc;
}
.markdown :deep(ol) {
  list-style: decimal;
}
.markdown :deep(li + li) {
  margin-top: 3px;
}
.markdown :deep(li::marker) {
  color: var(--panel-muted);
}
.markdown :deep(blockquote) {
  padding-left: 7px;
  border-left: 2px solid var(--panel-muted);
}
.markdown :deep(pre) {
  white-space: pre-wrap;
}
.markdown :deep(code) {
  font: inherit;
}
.markdown :deep(table) {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
}
.markdown :deep(:is(th, td)) {
  padding: 2px;
  border-bottom: var(--news-rule);
}
.markdown :deep(hr) {
  border: 0;
  border-top: var(--news-rule);
  margin: 7px 0;
}
footer,
.basis-heading,
footer span,
.analyze,
.proof,
.reference button {
  display: flex;
  align-items: center;
  gap: 3px;
}
footer,
.basis-heading {
  flex: none;
  min-height: 21px;
  padding: 1px 4px 0;
  color: var(--panel-muted);
  font-size: 9px;
}
.basis-heading {
  padding-inline: 5px;
  border-bottom: var(--news-rule);
}
.basis-heading b {
  color: var(--panel-ink);
}
.basis-heading span,
.proof {
  margin-left: auto;
}
button {
  font: inherit;
  color: var(--panel-ink);
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
footer {
  min-height: 23px;
  gap: 6px;
}
footer span {
  min-width: 0;
  line-height: 1.2;
}
footer button {
  flex: none;
}
button.analyze {
  height: 20px;
  padding: 0 8px;
  background: var(--panel-selected);
  color: var(--panel-on-selected);
  border-radius: 6px;
  font-size: 10px;
  line-height: 1;
  font-weight: 600;
}
button.analyze.replace {
  color: var(--panel-ink);
  background: rgb(var(--panel-tint-rgb) / 9%);
  font-weight: 550;
}
footer .report-time {
  flex-wrap: wrap;
  gap: 1px 5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.report-time strong {
  font-weight: 600;
  color: var(--panel-ink);
}
footer small {
  font-size: inherit;
}
.timing {
  color: var(--panel-muted);
  white-space: pre-line;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}
button.analyze:hover {
  text-decoration: none;
  opacity: 0.9;
}
button.proof {
  font-weight: 550;
  min-height: 19px;
  gap: 2px;
}
button.retry,
button:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}
button:focus-visible {
  outline: 1px solid var(--panel-muted);
}
svg {
  width: 11px;
  height: 11px;
  flex: none;
  fill: none;
  stroke: currentcolor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.5;
}
.evidence {
  padding-top: 5px;
  font-size: 9.5px;
  overflow-wrap: anywhere;
}
.evidence p {
  margin: 0 0 6px;
}
.reference {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 1px 4px;
  line-height: 1.5;
  margin-bottom: 5px;
}
.reference button {
  text-align: left;
  font-weight: 550;
  max-width: 100%;
}
.reference > span,
.reference summary,
.note {
  color: var(--panel-muted);
  font-size: 9px;
}
.reference > span {
  margin-left: auto;
}
.reference details,
.reference p {
  width: 100%;
  white-space: pre-line;
}
.reference summary {
  cursor: pointer;
  line-height: 1.7;
  white-space: normal;
}
.reference summary:hover {
  color: var(--panel-ink);
}
table {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 9px;
  font-size: 9px;
}
caption {
  margin: 2px 0 4px;
  font-weight: 600;
  font-size: 10px;
  text-align: left;
}
th,
td {
  text-align: right;
  border-bottom: var(--news-rule);
  padding: 3px 0 3px 2px;
  line-height: 1.4;
}
th {
  font-weight: 400;
  color: var(--panel-muted);
}
td:first-child,
th:first-child {
  text-align: left;
  padding-left: 0;
}
</style>
