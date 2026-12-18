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
const cursor = ref<number>()
const expanded = ref('')
const feed = ref<HTMLElement>()
const batchSize = 30
const limit = ref(batchSize)
const groups = computed(() => groupAlerts(days.value.get(day.value) ?? [], filter.value)
  .map(({ latest, records }) => {
    const count = records.length
    const open = count > 1 && expanded.value === latest.code
    return {
      latest,
      count,
      open,
      toggleAttrs: count > 1
        ? {
            'type': 'button',
            'aria-expanded': open,
            'aria-label': zh.value ? `${latest.name}，${count} 次提醒` : `${latest.name}, ${count} alerts`,
            'onClick': () => toggle(latest.code),
          }
        : undefined,
      visible: records.slice(0, open ? limit.value : 1),
      fresh: records.some(r => r.id > (cursor.value ?? r.id)),
      quote: alertQuote(latest, props.monitor.byCode.get(latest.code)),
    }
  }))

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
  // Leave visible rows in place. Only scroll if the previous group collapsed
  // above this one, or the new history is completely below the viewport.
  const row = feed.value?.querySelector('.expanded')
  const older = row?.querySelector('.record + .record')
  if (!feed.value || !row || !older) return
  const viewport = feed.value.getBoundingClientRect()
  if (row.getBoundingClientRect().top < viewport.top) row.scrollIntoView({ block: 'start' })
  else if (older.getBoundingClientRect().top >= viewport.bottom) older.scrollIntoView({ block: 'nearest' })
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
        v-for="{ latest, count, open, toggleAttrs, visible, fresh, quote } in groups"
        :key="latest.code"
        :class="{ expanded: open, fresh }"
      >
        <div class="headline">
          <button
            class="name"
            type="button"
            @click="$emit('detail', latest)"
          >
            {{ latest.name }}
          </button>
          <component
            :is="toggleAttrs ? 'button' : 'div'"
            v-bind="toggleAttrs"
            class="headline-action"
          >
            <span
              v-if="toggleAttrs"
              class="count"
            >
              {{ zh ? `${count}次` : `×${count}` }}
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
          </component>
        </div>
        <div class="records">
          <button
            v-for="e in visible"
            :key="e.id"
            class="record"
            type="button"
            @click="$emit('detail', e)"
          >
            <time>{{ exchangeStamp(e.at, true).slice(11) }}</time>
            <span class="reasons">
              <span
                v-for="text in alertReasons(e, zh)"
                :key="text"
                class="reason"
                :class="e.direction > 0 ? 'rise' : 'fall'"
              >{{ text }}</span>
            </span>
            <span class="trigger-price">{{ zh ? '触发价' : 'Trigger' }} <b>{{ priceText(e.price) }}</b></span>
          </button>
          <button
            v-if="open && count > limit"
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
  box-sizing: border-box;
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
}
.feed {
  min-height: 0;
  overflow-x: hidden;
  /* WebKit does not reserve the custom scrollbar gutter with overflow: auto.
     Keep the 4px track inside the panel padding, even on a short list. */
  overflow-y: scroll;
  margin-inline-end: -4px;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
article {
  position: relative;
  border-bottom: 1px solid var(--line);
  padding: 0 5px 2px;
}
article:last-child {
  border: none;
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
.feed .record:hover,
.feed .more:hover {
  background: var(--hover);
}
.headline,
.headline-action,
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
.name:hover,
.name:focus-visible {
  text-decoration: underline;
  text-underline-offset: 2px;
}
.headline-action {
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
.headline-action:hover .count {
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
time,
.trigger-price {
  color: var(--panel-muted);
  font-size: 9px;
  white-space: nowrap;
}
.reason {
  width: fit-content;
  max-width: 100%;
  box-sizing: border-box;
}
.feed .record {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) auto;
  gap: 5px;
  align-items: baseline;
  width: 100%;
  min-height: 17px;
  padding: 1px 0;
  font-size: 9.5px;
  line-height: 15px;
}
.record + .record {
  margin-top: 2px;
}
.reasons {
  display: grid;
  gap: 2px;
  overflow-wrap: anywhere;
}
.trigger-price {
  font-size: 8.5px;
}
.trigger-price b {
  margin-inline-start: 2px;
  font-size: 9.5px;
  font-weight: 520;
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
