<script setup lang="ts">
import { emit, emitTo } from '@tauri-apps/api/event'
import { Switch } from 'antdv-next'
import { computed, ref } from 'vue'

import type { MonitorView } from '@/composables/useMonitor'

import MonitorStar from '@/components/MonitorStar.vue'
import PriceTargets from '@/components/PriceTargets.vue'
import ProListItem from '@/components/pro-list-item/index.vue'
import ProList from '@/components/pro-list/index.vue'
import { LISTEN_KEY, WINDOW_LABEL } from '@/constants'
import { exchangeStamp, priceText } from '@/market/monitor'
import { useCatStore } from '@/stores/cat'
import { useWatchlistStore } from '@/stores/watchlist'

import SettingsSelect from '../SettingsSelect.vue'

const props = defineProps<{ monitor: MonitorView, names: Record<string, string> }>()
const cat = useCatStore()
const watchlist = useWatchlistStore()
const current = ref('')
const zh = computed(() => props.monitor.zh)
const starredTabLabel = computed(() => zh.value ? '显示星标分组' : 'Show starred tab')
const settings = computed(() => props.monitor.data?.settings)
const levels = computed(() => [
  { value: 'low', label: zh.value ? '低' : 'Low' },
  { value: 'normal', label: zh.value ? '标准' : 'Standard' },
  { value: 'high', label: zh.value ? '高' : 'High' },
] as const)
const limits = computed(() => ({
  low: [1.2, 2.25, 3],
  normal: [0.8, 1.5, 2],
  high: [0.5, 1, 1.3],
}[settings.value?.sensitivity ?? 'normal']))
const rules = computed(() => [
  { key: 'rapid', label: zh.value ? '快速涨跌' : 'Rapid move', hint: zh.value ? `1 分钟 ±${limits.value[0]}% 或 5 分钟 ±${limits.value[1]}%` : `1m ±${limits.value[0]}% or 5m ±${limits.value[1]}%` },
  { key: 'reversal', label: zh.value ? '冲高回落 / 触底反弹' : 'Pullback / rebound', hint: zh.value ? `反向波动 ${limits.value[2]}%` : `Reversal of ${limits.value[2]}%` },
  { key: 'daily', label: zh.value ? '当日涨跌幅' : 'Daily change', hint: zh.value ? '每 3% 一档，当日每档一次' : 'Once per 3% level per day' },
  { key: 'quiet', label: zh.value ? '仅记录' : 'Log only', hint: zh.value ? '不提示桌宠' : 'No pet cues' },
] as const)
function update(key: string, value: unknown) {
  void props.monitor.change({ action: 'settings', key, value })
}
function setStarredTab(visible: boolean) {
  watchlist.updatePanelSettings({ showStarredTab: visible })
  void emit(LISTEN_KEY.STOCK_PANEL_SETTINGS_CHANGED, { ...watchlist.panel })
}
</script>

<template>
  <ProList>
    <ProListItem :title="starredTabLabel">
      <Switch
        :aria-label="starredTabLabel"
        :checked="watchlist.panel.showStarredTab"
        @change="setStarredTab($event === true)"
      />
    </ProListItem>
    <ProListItem :title="zh ? '桌宠提醒' : 'Pet alert'">
      <button
        class="settings-button"
        :disabled="!cat.window.visible"
        type="button"
        @click="emitTo(WINDOW_LABEL.MAIN, LISTEN_KEY.PREVIEW_MONITOR_ALERT)"
      >
        <i class="i-lucide:play" />{{ zh ? '预览' : 'Preview' }}
      </button>
    </ProListItem>
    <template v-if="settings">
      <ProListItem :title="zh ? '异动灵敏度' : 'Sensitivity'">
        <SettingsSelect
          :label="zh ? '异动灵敏度' : 'Sensitivity'"
          :model-value="settings.sensitivity"
          :options="levels"
          @update:model-value="update('sensitivity', $event)"
        />
      </ProListItem>
      <div
        v-for="rule in rules"
        :key="rule.key"
        class="settings-row"
      >
        <div class="rule">
          <span>{{ rule.label }}</span><small>{{ rule.hint }}</small>
        </div>
        <Switch
          :aria-label="rule.label"
          :checked="settings[rule.key]"
          :disabled="monitor.busy"
          @change="update(rule.key, $event)"
        />
      </div>
    </template>
  </ProList>
  <template v-if="settings">
    <ProList :title="`${zh ? '星标盯盘' : 'Starred'} · ${monitor.stars.length}`">
      <div
        v-if="!monitor.stars.length"
        class="settings-row"
      >
        <small>{{ zh ? '在自选列表或行情详情中点亮星标' : 'Star a security in your watchlist or chart' }}</small>
      </div>
      <div
        v-for="star in monitor.stars"
        :key="star.code"
        class="settings-row settings-row-vertical"
      >
        <div class="security">
          <button
            :aria-label="zh ? '取消星标' : 'Unstar'"
            class="unstar"
            :disabled="monitor.busy"
            type="button"
            @click="monitor.toggleStar(star.code)"
          >
            <MonitorStar />
          </button>
          <span>{{ names[star.code] || star.name }}</span>
          <small>{{ star.code }}</small>
          <span class="last">{{ priceText(star.price) }}</span>
          <small v-if="star.at">{{ exchangeStamp(star.at).slice(5) }}</small>
          <button
            :aria-expanded="current === star.code"
            class="settings-button"
            type="button"
            @click="current = current === star.code ? '' : star.code"
          >
            <i class="i-lucide:bell" />{{ zh ? '到价提醒' : 'Price alerts' }}{{ star.targets.length || '' }}
          </button>
        </div>
        <PriceTargets
          v-if="current === star.code"
          :code="star.code"
          :monitor="monitor"
        />
      </div>
    </ProList>
  </template>
  <div
    v-else-if="!monitor.notice"
    class="settings-row"
  >
    <small>{{ zh ? '加载中…' : 'Loading…' }}</small>
  </div>
</template>

<style scoped>
.rule,
.security {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 10px;
}
small {
  font-size: 12px;
  color: var(--settings-muted);
}
.security {
  font-variant-numeric: tabular-nums;
}
.unstar {
  display: inline-flex;
  color: var(--settings-accent);
  font-size: 16px;
  border: none;
  background: none;
  padding: 0;
  cursor: pointer;
}
.last {
  margin-left: auto;
}
</style>
