<script setup lang="ts">
import { useNow } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'

import type { MonitorView } from '@/composables/useMonitor'
import type { Alert, MonitorFilter } from '@/market/monitor'

import { alertQuote, alertReasons, alertsByDay, exchangeStamp, groupAlerts, priceText, signedPercent } from '@/market/monitor'

import NewsFilterSelect from './NewsFilterSelect.vue'

const props = defineProps<{ monitor: MonitorView, active: boolean }>()
defineEmits<{ detail: [item: Alert] }>()
const zh = computed(() => props.monitor.zh)
const filter = ref<MonitorFilter>('all')
const filters = computed(() => [
  ['all', zh.value ? '全部' : 'All'],
  ['up', zh.value ? '上涨' : 'Up'],
  ['down', zh.value ? '下跌' : 'Down'],
  ['price', zh.value ? '到价' : 'Price'],
] as const)
const clock = useNow({ interval: 60_000 })
const today = computed(() => exchangeStamp(clock.value.getTime()).slice(0, 10))
const days = computed(() => alertsByDay(props.monitor.events))
// Keep the menu open across quote-only refreshes. Only offer dates we can actually show.
const dateKey = computed(() => [...new Set([today.value, ...days.value.keys()])].join(','))
const dates = computed(() => dateKey.value.split(',').map(day => [
  day,
  day === today.value ? (zh.value ? '今日' : 'Today') : day.slice(5),
] as const))
const latestDay = computed(() => days.value.keys().next().value ?? today.value)
const picked = ref('')
const day = computed({
  get: () => picked.value || latestDay.value,
  set: (value: string) => {
    picked.value = value
  },
})
watch(dates, (values) => {
  if (!values.some(([key]) => key === picked.value)) picked.value = ''
})
const groups = computed(() => groupAlerts(days.value.get(day.value) ?? [], filter.value)
  .map(({ latest, records }) => ({
    latest,
    records,
    quote: alertQuote(latest, props.monitor.byCode.get(latest.code)),
    reason: alertReasons(latest, zh.value)[0],
  })))

const cursor = ref<number>()
const expanded = ref('')
const feed = ref<HTMLElement>()
const batchSize = 30
const limit = ref(batchSize)
watch([filter, day], () => {
  expanded.value = ''
  if (feed.value) feed.value.scrollTop = 0
})
watch(() => props.active, () => {
  cursor.value = undefined
})
watch(() => [props.active, props.monitor.data?.seq, filter.value, day.value, latestDay.value] as const, ([active, seq, tab, date, newest], _, cleanup) => {
  if (!active || seq === undefined || !props.monitor.data) return
  cursor.value ??= props.monitor.data.read
  if (tab !== 'all' || date !== newest || !props.monitor.unread) return
  const timer = setTimeout(() => {
    void props.monitor.change({ action: 'read', through: seq })
  }, 1200)
  cleanup(() => clearTimeout(timer))
}, { immediate: true })

async function toggle(code: string) {
  expanded.value = expanded.value === code ? '' : code
  limit.value = batchSize
  if (!expanded.value) return
  await nextTick()
  const row = feed.value?.querySelector<HTMLElement>('.expanded')
  if (row && feed.value) row.scrollIntoView({ block: row.offsetHeight > feed.value.clientHeight ? 'start' : 'nearest' })
}
</script>

<template>
  <section class="monitor">
    <nav>
      <button
        v-for="[key, label] in filters"
        :key="key"
        :aria-pressed="key === filter"
        class="group-tab"
        :class="{ active: key === filter }"
        type="button"
        @click="filter = key"
      >
        {{ label }}
      </button>
      <NewsFilterSelect
        v-model="day"
        align-end
        class="dates"
        :disabled="dates.length === 1"
        :label="zh ? '日期' : 'Date'"
        :options="dates"
      />
    </nav>
    <div
      v-if="monitor.notice"
      class="notice"
      role="status"
    >
      {{ monitor.notice }}
    </div>
    <div
      v-if="groups.length"
      ref="feed"
      class="feed panel-scroll"
    >
      <article
        v-for="{ latest, records, quote, reason } in groups"
        :key="latest.code"
        :class="{ expanded: expanded === latest.code, fresh: records.some(r => r.id > (cursor ?? r.id)) }"
      >
        <div class="headline">
          <button
            class="name"
            type="button"
            @click="$emit('detail', latest)"
          >
            {{ latest.name }}
          </button>
          <button
            :aria-expanded="expanded === latest.code"
            :aria-label="zh ? `${latest.name}，${records.length} 次提醒` : `${latest.name}, ${records.length} alerts`"
            class="toggle"
            type="button"
            @click="toggle(latest.code)"
          >
            <span class="count">
              {{ zh ? `${records.length}次` : `×${records.length}` }}
              <svg
                aria-hidden="true"
                viewBox="0 0 12 12"
              ><path d="m2.5 4.5 3.5 3.5 3.5-3.5" /></svg>
            </span>
            <span class="price">{{ priceText(quote.price) }}</span>
            <span
              class="percent"
              :class="{ rise: quote.percent > 0, fall: quote.percent < 0 }"
            >{{ signedPercent(quote.percent) }}</span>
          </button>
        </div>
        <button
          v-if="expanded !== latest.code"
          class="summary"
          type="button"
          @click="toggle(latest.code)"
        >
          <time>{{ exchangeStamp(latest.at).slice(11) }}</time>
          <span
            class="reason"
            :class="[latest.direction > 0 ? 'rise' : 'fall', { target: latest.targets?.length }]"
          >{{ reason }}</span>
          <span
            v-if="latest.volumeRatio"
            class="volume"
          >{{ zh ? '量增' : 'Vol' }} {{ latest.volumeRatio }}×</span>
        </button>
        <div
          v-else
          class="timeline"
        >
          <button
            v-for="e in records.slice(0, limit)"
            :key="e.id"
            class="record"
            type="button"
            @click="$emit('detail', e)"
          >
            <time>{{ exchangeStamp(e.at, true).slice(11) }}</time>
            <span
              aria-hidden="true"
              class="node"
              :class="e.direction > 0 ? 'rise' : 'fall'"
            />
            <span class="reasons">
              <span
                v-for="(text, index) in alertReasons(e, zh)"
                :key="index"
                class="reason"
                :class="[e.direction > 0 ? 'rise' : 'fall', { target: !index && e.targets?.length }]"
              >{{ text }}</span>
            </span>
            <span class="volume">{{ e.volumeRatio ? `${(zh ? '量增 ' : 'Vol ') + e.volumeRatio}×` : '' }}</span>
            <span class="trigger-price">{{ priceText(e.price) }}</span>
          </button>
          <button
            v-if="records.length > limit"
            class="more"
            type="button"
            @click="limit += batchSize"
          >
            {{ zh ? '更多' : 'More' }}
          </button>
        </div>
      </article>
    </div>
    <div
      v-else-if="!monitor.notice"
      class="blank"
    >
      <span
        aria-hidden="true"
        class="i-lucide:activity"
      />
      {{ !monitor.data ? (zh ? '加载中…' : 'Loading…') : !monitor.stars.length && !monitor.events.length ? (zh ? '在行情详情中点亮星标开始盯盘' : 'Star a security in its chart to start alerts') : (zh ? '暂无提醒' : 'No alerts') }}
    </div>
  </section>
</template>

<style scoped>
.monitor {
  --line: var(--panel-divider, rgb(var(--panel-tint-rgb) / 9%));
  --hover: rgb(var(--panel-tint-rgb) / 5%);
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  line-height: 1.3;
}
nav {
  display: flex;
  align-items: center;
  min-height: 26px;
  gap: 2px;
  border-bottom: 1px solid var(--line);
}
.dates {
  margin-left: auto;
  font-size: 9.5px;
  color: var(--panel-muted);
}
.dates :deep(.filter-trigger) {
  background: none;
  border-color: transparent;
}
.dates :deep(.filter-trigger:disabled) {
  cursor: default;
  opacity: 1;
}
.dates :deep(.filter-trigger:disabled svg) {
  visibility: hidden;
}
.dates :deep(.filter-trigger:enabled:hover),
.dates :deep(.filter-trigger[aria-expanded='true']) {
  background: var(--hover);
}
.dates :deep(.filter-options) {
  width: 79px;
  scrollbar-color: auto;
  scrollbar-width: auto;
}
.feed {
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
article {
  position: relative;
  border-bottom: 1px solid var(--line);
  padding: 0 5px;
}
article:last-child {
  border: none;
}
article:not(.expanded):hover,
.record:hover,
.more:hover {
  background: var(--hover);
}
.fresh::before {
  content: '';
  position: absolute;
  left: 0;
  top: 11px;
  width: 3px;
  height: 3px;
  background: var(--panel-selected);
  border-radius: 50%;
}
.feed button {
  padding: 0;
  margin: 0;
  border: none;
  color: inherit;
  background: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.headline,
.toggle,
.count {
  display: flex;
  align-items: center;
  white-space: nowrap;
}
.headline {
  box-sizing: border-box;
  height: 22px;
  padding-top: 2px;
  gap: 6px;
  font-size: 11px;
}
.feed .name {
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 650;
  line-height: 16px;
}
.name:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}
.toggle {
  flex: 1 0 auto;
  height: 100%;
}
.count {
  gap: 2px;
  color: var(--panel-muted);
  font-size: 9px;
  padding-right: 5px;
}
.count svg {
  width: 9px;
  height: 9px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.expanded .count svg {
  transform: rotate(180deg);
}
.toggle:hover .count {
  color: var(--panel-ink);
}
.price,
.percent,
.trigger-price {
  text-align: right;
}
.price {
  margin-left: auto;
  font-weight: 580;
}
.percent {
  min-width: 47px;
  padding-left: 4px;
  font-size: 10.5px;
  font-weight: 520;
}
.feed .summary {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  height: 17px;
  padding-bottom: 3px;
}
.summary time {
  min-width: 26px;
}
.summary .reason:has(+ .volume) {
  min-width: 75px;
}
time,
.volume,
.trigger-price {
  color: var(--panel-muted);
  font-size: 9px;
  white-space: nowrap;
}
.reason {
  width: fit-content;
}
.summary .reason {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.target {
  border-radius: 4px;
  background: color-mix(in srgb, currentColor 9%, transparent);
  padding: 0 4px;
  font-weight: 550;
  line-height: 15px;
}
.summary .volume {
  font-size: 9.5px;
}
.timeline {
  padding-bottom: 4px;
}
.feed .record {
  display: grid;
  grid-template-columns: 41px 6px minmax(0, 1fr) 52px 43px;
  gap: 5px;
  align-items: center;
  width: 100%;
  min-height: 22px;
  padding: 3px 0;
  font-size: 9.5px;
  line-height: 15px;
  position: relative;
}
.record:not(:first-child)::before,
.record:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 48px;
  height: 50%;
  width: 1px;
  background: rgb(var(--panel-tint-rgb) / 15%);
}
.record::before {
  top: 0;
}
.record::after {
  bottom: 0;
}
.node {
  height: 5px;
  width: 5px;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 0 2px var(--panel-surface);
  z-index: 1;
}
.reasons {
  display: grid;
  gap: 2px;
  overflow-wrap: anywhere;
}
.record .volume {
  white-space: normal;
  overflow-wrap: anywhere;
}
.trigger-price {
  font-size: 9.5px;
  font-weight: 550;
}
.feed .more {
  width: 100%;
  height: 22px;
  text-align: center;
}
.rise {
  color: var(--panel-rise);
}
.fall {
  color: var(--panel-fall);
}
.notice {
  padding: 7px 4px;
  color: var(--panel-error);
}
.blank {
  color: var(--panel-muted);
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 7px;
  font-size: 11px;
}
.blank span {
  font-size: 21px;
}
</style>
