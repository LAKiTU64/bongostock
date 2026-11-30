<script setup lang="ts">
import { ColorPicker } from 'antdv-next'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useScreenColorSampler } from '@/composables/useScreenColorSampler'
import { normalizeColor } from '@/utils/widgetColors'

import messages from './messages'

defineProps<{ label: string, value: string, canReset: boolean, automatic?: boolean }>()
const emit = defineEmits<{ change: [color: string | null], preview: [color: string | null] }>()
const { t } = useI18n({ useScope: 'local', messages })
const { canSample, sampling, sampleColor } = useScreenColorSampler(() => t('sampleColorFailed'))
const draft = ref<string | null>(null)

function preview(raw: string | null) {
  draft.value = normalizeColor(raw)
  emit('preview', draft.value)
}

function commit(raw: string) {
  const color = normalizeColor(raw)
  if (color) emit('change', color)
  preview(null)
}
</script>

<template>
  <div class="color-field">
    <span
      v-if="automatic && !canReset"
      class="automatic-color"
    >{{ t('automaticColor') }}</span>
    <ColorPicker
      :arrow="false"
      disabled-alpha
      disabled-format
      format="hex"
      placement="bottomRight"
      :value="draft ?? value"
      @change="color => preview(color.toHexString())"
      @change-complete="color => commit(color.toHexString())"
      @open-change="open => { if (!open) preview(null) }"
    >
      <button
        :aria-label="t('pickColorFor', { label })"
        class="settings-button color-picker"
        :title="t('pickColor')"
        type="button"
      >
        <span
          aria-hidden="true"
          class="color-swatch"
          :style="{ backgroundColor: draft ?? value }"
        />
      </button>
    </ColorPicker>
    <button
      v-if="canSample"
      :aria-label="t('sampleColorFor', { label })"
      class="settings-button"
      :disabled="sampling"
      :title="t('sampleColor')"
      type="button"
      @click="sampleColor(commit)"
    >
      <i
        aria-hidden="true"
        class="i-lucide:pipette"
      />
    </button>
    <button
      :aria-label="t(automatic ? 'resetAutomaticFor' : 'resetColorFor', { label })"
      class="settings-button"
      :disabled="!canReset"
      :title="t(automatic ? 'resetAutomatic' : 'resetColor')"
      type="button"
      @click="emit('change', null)"
    >
      <i
        aria-hidden="true"
        class="i-lucide:rotate-ccw"
      />
    </button>
  </div>
</template>

<style scoped>
.color-field {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
}

.automatic-color {
  margin-inline-end: 2px;
  color: var(--settings-muted);
  font-size: 12px;
}

.color-picker {
  width: 58px;
}

.color-swatch {
  width: 100%;
  height: 16px;
  border: 1px solid var(--settings-line);
  border-radius: 4px;
}
</style>
