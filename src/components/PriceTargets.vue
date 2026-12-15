<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'

import type { MonitorView } from '@/composables/useMonitor'

import { priceText } from '@/market/monitor'

const props = defineProps<{ monitor: MonitorView, code: string, compact?: boolean }>()
const draft = ref('')
const targetList = ref<HTMLElement>()
const side = ref(1)
const star = computed(() => props.monitor.byCode.get(props.code))
const zh = computed(() => props.monitor.zh)
const placeholder = computed(() => {
  if (props.compact) return zh.value ? '目标价' : 'Target'
  return zh.value ? '目标价 · 仅一次' : 'Once at price'
})
const price = computed(() => Number(draft.value))
const wrongSide = computed(() => !!star.value?.price && (price.value - star.value.price) * side.value <= 0)
const valid = computed(() => /^\d{1,8}(?:\.\d{1,3})?$/.test(draft.value) && price.value > 0 && !wrongSide.value)
const label = (dir: number) => zh.value ? dir > 0 ? '突破' : '跌破' : dir > 0 ? 'Above' : 'Below'

async function add() {
  if (!valid.value || !star.value) return
  const saved = await props.monitor.change({ action: 'target', code: props.code, direction: side.value, price: price.value })
  if (!saved) return
  draft.value = ''
  if (!props.compact) return
  await nextTick()
  if (targetList.value) targetList.value.scrollLeft = targetList.value.scrollWidth
}

function scrollTargets(event: WheelEvent) {
  const list = targetList.value
  if (!props.compact || !list || list.scrollWidth <= list.clientWidth || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
  event.preventDefault()
  list.scrollLeft += event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1)
}
</script>

<template>
  <div
    v-if="star"
    class="targets"
    :class="{ compact }"
  >
    <form @submit.prevent="add">
      <div :class="{ 'detail-segment': compact }">
        <button
          v-for="dir in [1, -1]"
          :key="dir"
          :aria-pressed="side === dir"
          type="button"
          @click="side = dir"
        >
          {{ label(dir) }}
        </button>
      </div>
      <div class="price-field">
        <input
          v-model.trim="draft"
          :aria-invalid="!!draft && !valid"
          :aria-label="zh ? '目标价' : 'Target'"
          inputmode="decimal"
          maxlength="12"
          :placeholder="placeholder"
        >
        <button
          :aria-label="zh ? '添加到价提醒' : 'Add alert'"
          :disabled="!valid || monitor.busy"
          type="submit"
        >
          <i class="i-lucide:plus" />
        </button>
      </div>
    </form>
    <small v-if="draft && !valid">{{ wrongSide && price > 0 ? (zh ? '请检查方向和现价' : 'Check direction and current price') : (zh ? '请输入正数，最多三位小数' : 'Positive price, up to 3 decimals') }}</small>
    <div
      v-if="star.targets.length && !(compact && draft && !valid)"
      ref="targetList"
      class="target-list"
      @wheel="scrollTargets"
    >
      <button
        v-for="rule in star.targets"
        :key="rule.id"
        :aria-label="(zh ? '移除 ' : 'Remove ') + label(rule.direction) + rule.price"
        :disabled="monitor.busy"
        type="button"
        @click="monitor.change({ action: 'cancel', code, id: rule.id })"
      >
        {{ label(rule.direction) }} {{ priceText(rule.price) }} <i class="i-lucide:x" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.targets:not(.compact) form > div {
  display: contents;
}
.targets {
  --line: var(--settings-line, var(--panel-divider, rgb(var(--panel-tint-rgb) / 13%)));
  --selection: var(--settings-accent, var(--panel-selected));
  --on-selection: var(--settings-surface, var(--panel-on-selected));
  font-variant-numeric: tabular-nums;
}
form,
.target-list {
  display: flex;
  align-items: stretch;
  gap: 0.4em;
}
button,
input {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 0.52em;
  background: transparent;
  border: 1px solid var(--line);
  padding: 0.32em 0.65em;
  min-height: 2.25em;
  font: inherit;
  color: inherit;
}
input {
  min-width: 0;
  flex: 1;
  user-select: text;
}
button {
  cursor: pointer;
}
button[aria-pressed='true'] {
  background: var(--selection);
  color: var(--on-selection);
}
button:disabled {
  opacity: 0.4;
  cursor: default;
}
button:not(:disabled):hover,
input:focus {
  border-color: var(--selection);
  outline: none;
}
.target-list {
  margin-top: 0.5em;
  flex-wrap: wrap;
}
.target-list button {
  gap: 0.35em;
  font-size: 0.95em;
}
.compact form {
  gap: 4px;
  height: var(--detail-control);
}
.compact form button,
.compact input {
  min-height: 0;
  padding: 0;
  border: 0;
}
.compact .detail-segment button {
  min-width: 30px;
  padding-inline: 3px;
}
.compact .price-field {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  gap: 2px;
  padding: 1px 1px 1px 5px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: rgb(var(--panel-card-rgb) / 75%);
}
.compact .price-field:focus-within {
  border-color: rgb(var(--panel-tint-rgb) / 38%);
}
.compact input {
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.compact input::placeholder {
  color: var(--panel-caption);
  font-size: 9px;
}
.compact button[type='submit'] {
  width: 18px;
  height: 18px;
  flex: none;
  border-radius: 4px;
  background: var(--selection);
  color: var(--on-selection);
  font-size: 11px;
}
.compact button[type='submit']:disabled {
  background: rgb(var(--panel-tint-rgb) / 7%);
  color: var(--panel-muted);
  opacity: 1;
}
.compact small,
.compact .target-list {
  position: absolute;
  z-index: 1;
  top: calc(100% + 2px);
  right: 52px;
  left: 52px;
  margin: 0;
  height: 14px;
  line-height: 14px;
  font-size: 8.5px;
  text-align: center;
  white-space: nowrap;
}
.compact .target-list {
  flex-wrap: nowrap;
  overflow-x: auto;
  scrollbar-width: none;
  gap: 3px;
}
.compact .target-list::-webkit-scrollbar {
  display: none;
}
.compact .target-list button {
  flex: none;
  min-height: 0;
  padding: 0 3px;
  font-size: inherit;
  line-height: 1;
  border: 0;
  background: rgb(var(--panel-tint-rgb) / 7%);
}
.compact .target-list button:first-child {
  margin-left: auto;
}
.compact .target-list button:last-child {
  margin-right: auto;
}
.compact .target-list button:hover {
  color: var(--panel-danger);
}
small {
  color: var(--settings-danger, var(--panel-danger));
}
</style>
