<script setup lang="ts">
import { emit } from '@tauri-apps/api/event'
import { InputNumber } from 'antdv-next'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { PanelColorField, StockPanelTheme } from '@/utils/panelColors'

import ProListItem from '@/components/pro-list-item/index.vue'
import ProList from '@/components/pro-list/index.vue'
import { LISTEN_KEY } from '@/constants'
import SettingsSelect from '@/pages/preference/components/SettingsSelect.vue'
import {
  MAX_DIMMED_OPACITY,
  MAX_FADE_DELAY_SECONDS,
  MAX_HIDDEN_RETENTION_MINUTES,
  MAX_STATE_RETENTION_SECONDS,
  MIN_DIMMED_OPACITY,
  MIN_FADE_DELAY_SECONDS,
  MIN_HIDDEN_RETENTION_MINUTES,
  MIN_STATE_RETENTION_SECONDS,
  useWatchlistStore,
} from '@/stores/watchlist'
import { PANEL_COLOR_FIELDS, resolvePanelTheme, STOCK_PANEL_THEMES } from '@/utils/panelColors'

import ColorField from './ColorField.vue'
import messages from './messages'
import PercentRange from './PercentRange.vue'

import '@/assets/css/widgetTheme.css'

const store = useWatchlistStore()
const { t } = useI18n({ useScope: 'local', messages })
const { t: panelText } = useI18n({ useScope: 'global' })
const editing = ref(false)
const draft = ref<{ field: PanelColorField, color: string } | null>(null)
const themeOptions = computed(() => STOCK_PANEL_THEMES.map(value => ({
  value,
  label: t(`panelTheme.${value}`),
})))
const palette = computed(() => resolvePanelTheme(store.panel))
const activeCustom = computed(() => store.panel.theme === 'custom' ? store.panel.customPalette : null)
const preview = computed(() => draft.value
  ? resolvePanelTheme({ theme: 'custom', customPalette: editedPalette(draft.value.field, draft.value.color) })
  : palette.value)

function update(values: Parameters<typeof store.updatePanelSettings>[0]) {
  store.updatePanelSettings(values)
  void emit(LISTEN_KEY.STOCK_PANEL_SETTINGS_CHANGED, { ...store.panel })
}

function toggleEditor() {
  draft.value = null
  editing.value = !editing.value
}

function selectTheme(theme: StockPanelTheme) {
  draft.value = null
  if (theme === 'custom') {
    update({ theme, customPalette: store.panel.customPalette ?? { base: palette.value.preset, colors: {} } })
    editing.value = true
  } else {
    update({ theme })
  }
}

function editedPalette(field: PanelColorField, color: string | null) {
  const colors = { ...activeCustom.value?.colors }
  if (color === null) delete colors[field]
  else colors[field] = color
  return { base: palette.value.preset, colors }
}

function updateColor(field: PanelColorField, color: string | null) {
  update({ theme: 'custom', customPalette: editedPalette(field, color) })
}

function swatch(theme: StockPanelTheme) {
  return resolvePanelTheme({ theme, customPalette: store.panel.customPalette })
}

const dimOpacity = computed({
  get: () => store.panel.dimmedOpacity,
  set: value => update({ dimmedOpacity: value }),
})
</script>

<template>
  <ProList :title="t('panelColors')">
    <ProListItem :title="t('panelThemeLabel')">
      <div class="theme-controls">
        <button
          :aria-expanded="editing"
          class="settings-button edit-palette"
          type="button"
          @click="toggleEditor"
        >
          {{ t('editPanelColors') }}
          <i
            aria-hidden="true"
            :class="editing ? 'i-lucide:chevron-up' : 'i-lucide:chevron-down'"
          />
        </button>
        <SettingsSelect
          :label="t('panelThemeLabel')"
          :model-value="store.panel.theme"
          :options="themeOptions"
          @update:model-value="selectTheme"
        >
          <template #leading="{ value }">
            <span
              aria-hidden="true"
              class="theme-swatch widget-theme"
              :data-theme="swatch(value).preset"
              :style="swatch(value).style"
            />
          </template>
        </SettingsSelect>
      </div>
    </ProListItem>
    <div
      v-if="editing"
      class="palette-editor"
    >
      <div
        aria-hidden="true"
        class="panel-palette-preview widget-theme"
        :data-theme="preview.preset"
        :style="preview.style"
      >
        <div class="preview-tabs">
          <span>{{ panelText('panelText.panel.market') }}</span>
          <span>{{ panelText('panelText.panel.news') }}</span>
        </div>
        <div class="preview-quote">
          <strong>{{ t('panelPreviewSecurity') }}</strong>
          <strong>3,674.49</strong>
          <span>SH000001</span>
          <span>+1.89%</span>
        </div>
      </div>
      <div class="palette-fields">
        <ProListItem
          v-for="field in PANEL_COLOR_FIELDS"
          :key="field"
          :title="t(`panelColor.${field}`)"
        >
          <ColorField
            :can-reset="Boolean(activeCustom?.colors[field])"
            :label="t(`panelColor.${field}`)"
            :value="palette.colors[field]"
            @change="color => updateColor(field, color)"
            @preview="color => draft = color ? { field, color } : null"
          />
        </ProListItem>
      </div>
    </div>
  </ProList>

  <ProList :title="t('panelBehavior')">
    <ProListItem :title="t('fadeDelay')">
      <InputNumber
        :aria-label="t('fadeDelay')"
        :max="MAX_FADE_DELAY_SECONDS"
        :min="MIN_FADE_DELAY_SECONDS"
        :precision="0"
        suffix="s"
        :value="store.panel.fadeDelaySeconds"
        @update:value="value => typeof value === 'number' && update({ fadeDelaySeconds: value })"
      />
    </ProListItem>
    <ProListItem :title="t('dimOpacity')">
      <PercentRange
        v-model="dimOpacity"
        :label="t('dimOpacity')"
        :max="MAX_DIMMED_OPACITY"
        :min="MIN_DIMMED_OPACITY"
      />
    </ProListItem>
    <ProListItem :title="t('retention')">
      <InputNumber
        :aria-label="t('retention')"
        :max="MAX_STATE_RETENTION_SECONDS"
        :min="MIN_STATE_RETENTION_SECONDS"
        :precision="0"
        suffix="s"
        :value="store.panel.stateRetentionSeconds"
        @update:value="value => typeof value === 'number' && update({ stateRetentionSeconds: value })"
      />
    </ProListItem>
    <ProListItem :title="t('hiddenRetention')">
      <InputNumber
        :aria-label="t('hiddenRetention')"
        :max="MAX_HIDDEN_RETENTION_MINUTES"
        :min="MIN_HIDDEN_RETENTION_MINUTES"
        :precision="0"
        :suffix="t('minutes')"
        :value="store.panel.hiddenRetentionMinutes"
        @update:value="value => typeof value === 'number' && update({ hiddenRetentionMinutes: value })"
      />
    </ProListItem>
  </ProList>
</template>

<style scoped>
.theme-controls {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
}

.edit-palette i {
  width: 13px;
  height: 13px;
}

.theme-swatch {
  box-sizing: border-box;
  flex: none;
  width: 16px;
  height: 10px;
  border: 1px solid var(--widget-edge);
  border-radius: 3px;
  background: var(--panel-surface);
}

.palette-editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(304px, 1.2fr);
  border-top: 1px solid var(--settings-line);
}

.palette-fields {
  border-inline-start: 1px solid var(--settings-line);
}

.palette-fields :deep(.settings-row) {
  min-height: 41px;
  padding: 4px 12px;
}

.panel-palette-preview {
  display: flex;
  max-width: 274px;
  align-self: start;
  flex-direction: column;
  gap: 5px;
  margin: 12px;
  padding: 6px;
  border: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 12%));
  border-radius: 10px;
  background: var(--panel-surface);
  color: var(--panel-ink);
}

.preview-tabs,
.preview-quote {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 3px 10px;
}

.preview-tabs {
  grid-template-columns: 1fr 1fr;
  font-size: 11px;
  text-align: center;
}

.preview-tabs span {
  padding: 3px 4px;
  border-radius: 5px;
  background: rgb(var(--panel-tint-rgb) / 9%);
  color: var(--panel-muted);
}

.preview-tabs span:first-child {
  background: var(--panel-selected);
  color: var(--panel-on-selected);
}

.preview-quote {
  padding: 5px 8px;
  border: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 9%));
  border-radius: 6px;
  background: rgb(var(--panel-card-rgb));
}

.preview-quote :nth-child(even) {
  text-align: end;
}

.preview-quote span {
  color: var(--panel-muted);
  font-size: 10px;
}

.preview-quote span:last-child {
  color: var(--panel-rise);
}

@media (max-width: 720px) {
  .palette-editor {
    grid-template-columns: 1fr;
  }
  .palette-fields {
    border-top: 1px solid var(--settings-line);
    border-inline-start: 0;
  }
}
</style>
