<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

import type { MonitorView } from '@/composables/useMonitor'

import MonitorStar from '@/components/MonitorStar.vue'
import PriceTargets from '@/components/PriceTargets.vue'
import { exchangeStamp, priceText } from '@/market/monitor'

const props = defineProps<{ monitor: MonitorView, names: Record<string, string>, codes: string[] }>()
const zh = computed(() => props.monitor.zh)
const current = ref('')
const rows = computed(() => props.codes.flatMap(code => props.monitor.byCode.get(code) ?? []))
const alerts = computed(() => zh.value ? '到价提醒' : 'Price alerts')
watch(() => props.codes, (codes) => {
  if (!codes.includes(current.value)) current.value = ''
})

async function editTargets(code: string, event: MouseEvent) {
  const row = (event.currentTarget as HTMLElement).closest('li')
  current.value = current.value === code ? '' : code
  if (!current.value) return
  await nextTick()
  row?.querySelector('input')?.focus({ preventScroll: true })
  row?.scrollIntoView({ block: 'nearest' })
}
</script>

<template>
  <p
    v-if="!rows.length && !monitor.notice"
    class="empty"
  >
    {{ !monitor.data ? (zh ? '加载中…' : 'Loading…') : (zh ? '在自选列表或行情详情中点亮星标' : 'Star a security in your watchlist or chart') }}
  </p>
  <ul
    v-if="rows.length"
    class="securities"
  >
    <li class="columns heading">
      <span>{{ zh ? '证券名称' : 'Security' }}</span>
      <span class="quote">{{ zh ? '最新价' : 'Last' }}</span>
      <span class="alerts">{{ alerts }}</span>
    </li>
    <li
      v-for="star in rows"
      :key="star.code"
      class="security"
    >
      <div class="columns">
        <div class="name">
          {{ names[star.code] || star.name }}<small>{{ star.code }}</small>
        </div>
        <div class="quote">
          {{ priceText(star.price) }}<small v-if="star.at">{{ exchangeStamp(star.at).slice(5) }}</small>
        </div>
        <button
          :aria-expanded="current === star.code"
          :aria-label="`${names[star.code] || star.name} · ${alerts} ${star.targets.length}`"
          class="alerts"
          :class="{ armed: star.targets.length }"
          type="button"
          @click="editTargets(star.code, $event)"
        >
          <i class="i-lucide:bell" />
          <span v-if="star.targets.length">{{ star.targets.length }}</span>
        </button>
        <button
          :aria-label="`${zh ? '取消星标' : 'Unstar'} ${names[star.code] || star.name}`"
          class="unstar"
          :disabled="monitor.busy"
          type="button"
          @click="monitor.toggleStar(star.code)"
        >
          <MonitorStar />
        </button>
      </div>
      <PriceTargets
        v-if="current === star.code"
        class="editor"
        :code="star.code"
        :monitor="monitor"
      />
    </li>
  </ul>
</template>

<style scoped>
.securities {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  max-height: min(410px, 55vh);
  overflow-y: auto;
  scroll-padding-top: 27px;
}
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 88px 80px 27px;
  gap: 6px;
  align-items: center;
  padding: 8px 6px 8px 12px;
  line-height: 1.4;
}
.heading {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--settings-subtle);
  padding-block: 5px;
  font-size: 12px;
}
.heading,
small,
.empty {
  color: var(--settings-muted);
}
.empty {
  margin: 0;
  padding: 9px 12px 14px;
  font-size: 13px;
}
.security + .security {
  border-top: 1px solid var(--settings-line);
}
.name {
  overflow-wrap: anywhere;
}
.quote {
  text-align: right;
  white-space: nowrap;
}
small {
  display: block;
  font-size: 11px;
}
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  border-radius: 6px;
  background: none;
  border: none;
  color: var(--settings-accent);
  cursor: pointer;
}
.unstar {
  padding: 0;
  font-size: 16px;
}
.alerts {
  justify-self: center;
}
button.alerts {
  gap: 4px;
  padding: 0 7px;
  font-size: 12px;
  color: var(--settings-muted);
  border: 1px solid var(--settings-line);
}
.alerts i {
  font-size: 15px;
}
.alerts.armed,
.alerts:hover {
  background: var(--settings-selected);
  color: var(--settings-accent);
  border-color: transparent;
}
.alerts[aria-expanded='true'] {
  background: var(--settings-accent);
  color: var(--settings-surface);
  border-color: transparent;
}
.editor {
  padding: 0 12px 10px;
}
</style>
