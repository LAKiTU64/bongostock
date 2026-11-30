<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { CounterColors } from '@/utils/widgetColors'

import ProListItem from '@/components/pro-list-item/index.vue'
import { useCatStore } from '@/stores/cat'
import { useSkinStore } from '@/stores/skin'
import { resolveCounterColors } from '@/utils/widgetColors'

import ColorField from './ColorField.vue'
import messages from './messages'

const { t } = useI18n({ useScope: 'local', messages })
const cat = useCatStore()
const skins = useSkinStore()
const fields = ['background', 'foreground'] as const satisfies (keyof CounterColors)[]
const draft = ref<{ field: keyof CounterColors, color: string } | null>(null)
const keyboardBase = computed(() => skins.resolveKeyboard(cat.keyboardSkinId)?.colors.base)
const colors = computed(() => resolveCounterColors(
  draft.value ? { ...cat.counterColors, [draft.value.field]: draft.value.color } : cat.counterColors,
  keyboardBase.value,
))
</script>

<template>
  <section class="settings-section">
    <div class="counter-heading">
      <h2 class="settings-section-title">
        {{ t('counterColors') }}
      </h2>
      <span
        aria-hidden="true"
        class="counter-preview"
        :style="{ backgroundColor: colors.background, color: colors.foreground }"
      >1 917 316</span>
    </div>
    <div class="settings-group">
      <ProListItem
        v-for="field in fields"
        :key="field"
        :title="t(`counterColor.${field}`)"
      >
        <ColorField
          automatic
          :can-reset="Boolean(cat.counterColors[field])"
          :label="t(`counterColor.${field}`)"
          :value="colors[field]"
          @change="color => cat.counterColors[field] = color"
          @preview="color => draft = color ? { field, color } : null"
        />
      </ProListItem>
    </div>
  </section>
</template>

<style scoped>
.counter-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 7px;
}

.counter-heading h2 {
  margin: 0;
}

.counter-preview {
  padding: 2px 6px;
  border-radius: 0 0 4px 4px;
  font-family: 'SFMono-Regular', Menlo, Monaco, 'Cascadia Mono', Consolas, 'Liberation Mono', monospace;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.15;
  white-space: nowrap;
}
</style>
