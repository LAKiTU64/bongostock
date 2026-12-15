<script setup lang="ts">
import { computed, ref } from 'vue'

import type { MonitorView } from '@/composables/useMonitor'

import { priceText } from '@/market/monitor'

const props = defineProps<{ monitor: MonitorView, code: string }>()
const draft = ref('')
const side = ref(1)
const star = computed(() => props.monitor.byCode.get(props.code))
const zh = computed(() => props.monitor.zh)
const price = computed(() => Number(draft.value))
const wrongSide = computed(() => !!star.value?.price && (price.value - star.value.price) * side.value <= 0)
const valid = computed(() => /^\d{1,8}(?:\.\d{1,3})?$/.test(draft.value) && price.value > 0 && !wrongSide.value)
const label = (dir: number) => zh.value ? dir > 0 ? '突破' : '跌破' : dir > 0 ? 'Above' : 'Below'

async function add() {
  if (!valid.value || !star.value) return
  if (await props.monitor.change({ action: 'target', code: props.code, direction: side.value, price: price.value })) draft.value = ''
}
</script>

<template>
  <div
    v-if="star"
    class="targets"
  >
    <form @submit.prevent="add">
      <button
        v-for="dir in [1, -1]"
        :key="dir"
        :aria-pressed="side === dir"
        type="button"
        @click="side = dir"
      >
        {{ label(dir) }}
      </button>
      <input
        v-model.trim="draft"
        :aria-label="zh ? '目标价' : 'Target'"
        inputmode="decimal"
        maxlength="12"
        :placeholder="zh ? '目标价 · 仅一次' : 'Once at price'"
      >
      <button
        :aria-label="zh ? '添加到价提醒' : 'Add alert'"
        :disabled="!valid || monitor.busy"
        type="submit"
      >
        <i class="i-lucide:plus" />
      </button>
    </form>
    <small v-if="draft && !valid">{{ wrongSide && price > 0 ? (zh ? '请检查方向和现价' : 'Check direction and current price') : (zh ? '请输入正数，最多三位小数' : 'Positive price, up to 3 decimals') }}</small>
    <div
      v-if="star.targets.length"
      class="target-list"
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
small {
  color: var(--settings-danger, var(--panel-danger));
}
</style>
