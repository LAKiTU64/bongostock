<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import type { MonitorView } from '@/composables/useMonitor'
import type { Alert } from '@/market/monitor'

import { alertLabel, exchangeStamp, priceText, signedPercent } from '@/market/monitor'

const props = defineProps<{ monitor: MonitorView, active: boolean }>()
defineEmits<{ detail: [item: Alert] }>()
const zh = computed(() => props.monitor.zh)
const filter = ref('all')
const filters = computed(() => [
  ['all', zh.value ? '全部' : 'All'],
  ['up', zh.value ? '上涨' : 'Up'],
  ['down', zh.value ? '下跌' : 'Down'],
  ['price', zh.value ? '到价' : 'Price'],
] as const)
const events = computed(() => props.monitor.events.filter((e) => {
  if (filter.value === 'price') return e.targets?.length
  if (filter.value === 'up') return e.direction > 0
  if (filter.value === 'down') return e.direction < 0
  return true
}))
const cursor = ref<number>()
const count = ref(60)
watch(filter, () => {
  count.value = 60
})
watch(() => props.active, () => {
  cursor.value = undefined
})
watch(() => [props.active, props.monitor.data?.seq, filter.value] as const, ([active, seq, tab], _, cleanup) => {
  if (!active || seq === undefined || !props.monitor.data) return
  cursor.value ??= props.monitor.data.read
  if (tab !== 'all' || !props.monitor.unread) return
  const timer = setTimeout(() => {
    void props.monitor.change({ action: 'read', through: seq })
  }, 1200)
  cleanup(() => clearTimeout(timer))
}, { immediate: true })

function since(e: Alert) {
  const star = props.monitor.byCode.get(e.code)
  if (!star || star.at < e.at || !star.price) return ''
  return signedPercent((star.price / e.price - 1) * 100)
}
function time(at: number) {
  const text = exchangeStamp(at)
  return text.slice(0, 10) === exchangeStamp(Date.now()).slice(0, 10) ? text.slice(11) : text.slice(5)
}
</script>

<template>
  <section class="monitor">
    <nav>
      <button
        v-for="[key, label] in filters"
        :key="key"
        class="group-tab"
        :class="{ active: key === filter }"
        type="button"
        @click="filter = key"
      >
        {{ label }}
      </button>
      <small>{{ zh ? '星标' : 'Stars' }} {{ monitor.stars.length }}</small>
    </nav>
    <div
      v-if="monitor.notice"
      class="notice"
      role="status"
    >
      {{ monitor.notice }}
    </div>
    <div
      v-if="events.length"
      :key="filter"
      class="feed"
    >
      <button
        v-for="e in events.slice(0, count)"
        :key="e.id"
        class="event"
        :class="{ fresh: e.id > (cursor ?? e.id) }"
        type="button"
        @click="$emit('detail', e)"
      >
        <div class="first">
          <time>{{ time(e.at) }}</time>
          <strong>{{ e.name }}</strong>
          <span>{{ priceText(e.price) }}</span>
          <span :class="e.percent >= 0 ? 'rise' : 'fall'">{{ signedPercent(e.percent) }}</span>
        </div>
        <div class="second">
          <span :class="e.direction > 0 ? 'rise' : 'fall'">{{ alertLabel(e, zh) }}</span>
          <small v-if="since(e)">{{ zh ? '至今' : 'Since' }} {{ since(e) }}</small>
        </div>
      </button>
      <button
        v-if="count < events.length"
        class="more"
        type="button"
        @click="count += 60"
      >
        {{ zh ? '更多' : 'More' }}
      </button>
    </div>
    <div
      v-else-if="!monitor.notice"
      class="blank"
    >
      <span
        aria-hidden="true"
        class="i-lucide:activity"
      />
      {{ !monitor.data ? (zh ? '加载中…' : 'Loading…') : !monitor.stars.length ? (zh ? '在行情详情中点亮 ☆ 开始盯盘' : 'Star a security in its chart to start') : (zh ? '暂无提醒' : 'No alerts') }}
    </div>
  </section>
</template>

<style scoped>
.monitor {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
nav,
.first,
.second {
  display: flex;
  align-items: center;
  gap: 5px;
}
nav {
  min-height: 26px;
  gap: 2px;
  border-bottom: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 9%));
}
small,
time {
  color: var(--panel-caption);
  font-size: 9px;
  white-space: nowrap;
}
small {
  margin-left: auto;
  padding-right: 3px;
}
.feed {
  min-height: 0;
  overflow-y: auto;
  padding-bottom: 5px;
}
.event,
.more {
  display: block;
  width: 100%;
  border: 0;
  border-bottom: 1px solid rgb(var(--panel-tint-rgb) / 9%);
  padding: 6px 4px 6px 7px;
  position: relative;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.fresh::before {
  content: '';
  position: absolute;
  left: 0;
  top: 10px;
  width: 4px;
  height: 4px;
  background: var(--panel-selected);
  border-radius: 50%;
}
.event:hover,
.more:hover {
  background: rgb(var(--panel-tint-rgb) / 5%);
}
.first strong {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
  font-size: 11px;
}
.first span {
  font-weight: 550;
}
.second {
  margin-top: 2px;
  text-align: left;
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
