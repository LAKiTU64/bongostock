<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core'
import { appDataDir, join, resourceDir } from '@tauri-apps/api/path'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { open } from '@tauri-apps/plugin-dialog'
import { error as logError } from '@tauri-apps/plugin-log'
import { InputNumber, message, Modal, Switch } from 'antdv-next'
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { SkinEntryOfEitherKind, SkinKind } from '@/kurocat/catalog'
import type { PetEffects, PetFrameRate } from '@/stores/cat'

import KurocatSkinPreview from '@/components/KurocatSkinPreview.vue'
import ProListItem from '@/components/pro-list-item/index.vue'
import ProList from '@/components/pro-list/index.vue'
import { DEFAULT_CAT_ID, DEFAULT_KEYBOARD_ID } from '@/kurocat/catalog'
import { typingModes } from '@/kurocat/typing'
import SettingsSelect from '@/pages/preference/components/SettingsSelect.vue'
import { deleteSkin } from '@/skins/skinService'
import { useCatStore } from '@/stores/cat'
import { useSkinStore } from '@/stores/skin'
import { isMac } from '@/utils/platform'

import CounterAppearance from './CounterAppearance.vue'
import KurocatWorkshop from './KurocatWorkshop.vue'
import messages from './messages'
import PanelAppearance from './PanelAppearance.vue'
import PercentRange from './PercentRange.vue'

const { t } = useI18n({ useScope: 'local', messages })
const { t: generalText } = useI18n({ useScope: 'global' })
const catStore = useCatStore()
const skinStore = useSkinStore()
const importing = ref<SkinKind>()
const workshopOpen = ref(false)
const tabs = ['skins', 'pet', 'interaction', 'panel'] as const
type AppearanceTab = (typeof tabs)[number]
const activeTab = ref<AppearanceTab>('skins')
const tabList = useTemplateRef('tabList')
const petAppearanceEffects = ['whiteOutline', 'horizontalFlip'] satisfies (keyof PetEffects)[]
const interactionEffects = ['dragAnimation', 'anger', 'keyBadges', 'mouseBadges', 'petting'] satisfies (keyof PetEffects)[]
const typingOptions = computed(() => typingModes.map(value => ({ value, label: t(`typing.${value}`) })))
const libraries = computed(() => [
  { kind: 'cat' as const, items: skinStore.cats, selected: skinStore.resolveCat(catStore.catSkinId)?.id },
  { kind: 'keyboard' as const, items: skinStore.keyboards, selected: skinStore.resolveKeyboard(catStore.keyboardSkinId)?.id },
])
const frameRates: { label: string, value: PetFrameRate }[] = [
  { label: '30 FPS', value: '30' },
  { label: '60 FPS', value: '60' },
  { label: '', value: 'unlimited' },
]
const frameRateOptions = computed(() => frameRates.map(option => ({ ...option, label: option.label || t('unlimited') })))
const builtinLabels: Record<string, string> = {
  [DEFAULT_CAT_ID]: 'black',
  'kurocat:siamese': 'siamese',
  'kurocat:shorthair': 'shorthair',
  'kurocat:orangeWhite': 'orangeWhite',
  [DEFAULT_KEYBOARD_ID]: 'cream',
  'kurokb:graphite': 'graphite',
  'kurokb:retro-cream': 'retroCream',
}

function selectTab(tab: AppearanceTab) {
  if (activeTab.value === tab) return
  activeTab.value = tab
  tabList.value?.closest('.preferences-pane')?.scrollTo({ top: 0 })
}

function handleTabKey(event: KeyboardEvent, tab: AppearanceTab) {
  const index = tabs.indexOf(tab)
  let next: AppearanceTab
  switch (event.key) {
    case 'ArrowLeft':
      next = tabs[(index + tabs.length - 1) % tabs.length]
      break
    case 'ArrowRight':
      next = tabs[(index + 1) % tabs.length]
      break
    case 'Home':
      next = tabs[0]
      break
    case 'End':
      next = tabs[tabs.length - 1]
      break
    default:
      return
  }
  event.preventDefault()
  selectTab(next)
  tabList.value?.querySelector<HTMLButtonElement>(`#style-tab-${next}`)?.focus()
}

function label(key: string) {
  return generalText(`pages.preference.cat.labels.${key}`)
}

function name(item: SkinEntryOfEitherKind) {
  const key = builtinLabels[item.id]
  return key ? t(key) : item.name
}

async function handleImport(kind: SkinKind) {
  if (importing.value) return
  importing.value = kind
  try {
    const selected = await open({
      multiple: false,
      filters: [{ name: t(kind), extensions: kind === 'cat' ? ['kurocat'] : ['kurokb', 'json'] }],
    })
    if (typeof selected !== 'string') return
    await skinStore.applyFile(selected, kind)
  } catch (error) {
    const key = error instanceof Error ? error.message : ''
    message.error(['invalidSkin', 'invalidCat', 'invalidKeyboard', 'newerSkin'].includes(key) ? t(key) : t('importFailed'))
    void logError(`[skin] Import: ${String(error)}`)
  } finally {
    importing.value = undefined
  }
}

async function copyMcpConfig() {
  try {
    const command = await invoke<string | null>('skin_mcp_node') ?? 'node'
    const server = { command, args: [await join(await resourceDir(), 'mcp', 'server.mjs'), '--app-data', await appDataDir()] }
    await writeText(JSON.stringify({ mcpServers: { bongostock: server } }, null, 2))
    message.success(t('mcpCopied'))
  } catch (error) {
    message.error(t('mcpCopyFailed'))
    void logError(`[skin] MCP config: ${String(error)}`)
  }
}

function confirmDelete(item: SkinEntryOfEitherKind) {
  Modal.confirm({
    title: t('removeSkin', { name: name(item) }),
    okText: t('remove'),
    okButtonProps: { danger: true },
    cancelText: t('cancel'),
    async onOk() {
      try {
        await deleteSkin(item.id)
        await skinStore.refresh()
        const selected = item.kind === 'cat' ? catStore.catSkinId : catStore.keyboardSkinId
        const fallback = item.kind === 'cat' ? DEFAULT_CAT_ID : DEFAULT_KEYBOARD_ID
        await skinStore.select(item.kind, selected === item.id ? fallback : selected, true)
      } catch (error) {
        message.error(t('removeFailed'))
        void logError(`[skin] Removal: ${String(error)}`)
      }
    },
  })
}
</script>

<template>
  <div
    ref="tabList"
    :aria-label="t('styleTabs')"
    class="appearance-tabs"
    :inert="workshopOpen"
    role="tablist"
  >
    <button
      v-for="tab in tabs"
      :id="`style-tab-${tab}`"
      :key="tab"
      :aria-controls="`style-panel-${tab}`"
      :aria-selected="activeTab === tab"
      role="tab"
      :tabindex="activeTab === tab ? 0 : -1"
      type="button"
      @click="selectTab(tab)"
      @keydown="handleTabKey($event, tab)"
    >
      {{ t(tab) }}
    </button>
  </div>
  <div
    v-for="tab in tabs"
    v-show="activeTab === tab"
    :id="`style-panel-${tab}`"
    :key="tab"
    :aria-labelledby="`style-tab-${tab}`"
    :inert="workshopOpen"
    role="tabpanel"
  >
    <template v-if="activeTab === tab">
      <template v-if="tab === 'skins'">
        <ProList>
          <ProListItem
            :title="t('workshop')"
            @click="workshopOpen = true"
          >
            <button
              :aria-label="t('workshop')"
              class="settings-button skin-icon"
              type="button"
              @click.stop="workshopOpen = true"
            >
              <i
                aria-hidden="true"
                class="i-lucide:chevron-right"
              />
            </button>
          </ProListItem>
          <ProListItem title="MCP">
            <button
              :aria-label="t('copyMcp')"
              class="settings-button skin-icon"
              :title="t('copyMcp')"
              type="button"
              @click="copyMcpConfig"
            >
              <i
                aria-hidden="true"
                class="i-lucide:copy"
              />
            </button>
          </ProListItem>
        </ProList>

        <section
          v-for="library in libraries"
          :key="library.kind"
          class="settings-section"
        >
          <div class="skin-heading">
            <h2 class="settings-section-title">
              {{ t(library.kind) }}
            </h2>
            <button
              :aria-label="t(library.kind === 'cat' ? 'importCat' : 'importKeyboard')"
              class="settings-button skin-icon"
              :disabled="Boolean(importing)"
              type="button"
              @click="handleImport(library.kind)"
            >
              <i
                aria-hidden="true"
                class="i-lucide:plus"
              />
            </button>
          </div>
          <div class="skin-grid">
            <div
              v-for="item in library.items"
              :key="item.id"
              class="skin-card"
              :class="{ selected: library.selected === item.id }"
            >
              <button
                :aria-pressed="library.selected === item.id"
                class="skin-choice"
                type="button"
                @click="skinStore.select(item.kind, item.id)"
              >
                <KurocatSkinPreview :item="item" />
                <span class="skin-caption">
                  <strong>{{ name(item) }}</strong>
                  <small v-if="item.author">{{ item.author }}</small>
                </span>
                <i
                  v-if="library.selected === item.id"
                  aria-hidden="true"
                  class="skin-check i-lucide:check"
                />
              </button>
              <button
                v-if="!item.builtIn"
                :aria-label="t('removeSkin', { name: name(item) })"
                class="settings-button skin-remove skin-icon"
                type="button"
                @click="confirmDelete(item)"
              >
                <i
                  aria-hidden="true"
                  class="i-lucide:x"
                />
              </button>
            </div>
          </div>
        </section>
      </template>
      <template v-else-if="tab === 'pet'">
        <CounterAppearance />
        <ProList :title="t('keyboardSettings')">
          <ProListItem :title="t('keyboardMarquee')">
            <Switch
              v-model:checked="catStore.keyboardMarquee"
              :aria-label="t('keyboardMarquee')"
            />
          </ProListItem>
          <ProListItem :title="t('levelKeyboard')">
            <Switch
              v-model:checked="catStore.effects.levelKeyboard"
              :aria-label="t('levelKeyboard')"
            />
          </ProListItem>
          <ProListItem :title="t('keyLegends')">
            <Switch
              v-model:checked="catStore.effects.keyLegends"
              :aria-label="t('keyLegends')"
            />
          </ProListItem>
        </ProList>
        <ProList :title="t('windowSettings')">
          <ProListItem
            v-for="effect in petAppearanceEffects"
            :key="effect"
            :title="t(effect)"
          >
            <Switch
              v-model:checked="catStore.effects[effect]"
              :aria-label="t(effect)"
            />
          </ProListItem>
          <ProListItem
            v-if="isMac"
            :title="t('fullscreenOverlay')"
          >
            <Switch
              v-model:checked="catStore.window.fullscreenOverlay"
              :aria-label="t('fullscreenOverlay')"
            />
          </ProListItem>
          <ProListItem :title="t('autoHideFullscreen')">
            <Switch
              v-model:checked="catStore.window.autoHideFullscreen"
              :aria-label="t('autoHideFullscreen')"
            />
          </ProListItem>
          <ProListItem :title="label('windowSize')">
            <PercentRange
              v-model="catStore.window.scale"
              :label="label('windowSize')"
              :max="300"
              :min="50"
            />
          </ProListItem>
          <ProListItem :title="label('opacity')">
            <PercentRange
              v-model="catStore.window.opacity"
              :label="label('opacity')"
              :max="100"
              :min="10"
            />
          </ProListItem>
          <ProListItem :title="t('frameRate')">
            <SettingsSelect
              v-model="catStore.window.frameRate"
              :label="t('frameRate')"
              :options="frameRateOptions"
            />
          </ProListItem>
          <ProListItem :title="label('alwaysOnTop')">
            <Switch
              v-model:checked="catStore.window.alwaysOnTop"
              :aria-label="label('alwaysOnTop')"
            />
          </ProListItem>
          <ProListItem :title="label('passThrough')">
            <Switch
              v-model:checked="catStore.window.passThrough"
              :aria-label="label('passThrough')"
            />
          </ProListItem>
          <ProListItem :title="label('keepInScreen')">
            <Switch
              v-model:checked="catStore.window.keepInScreen"
              :aria-label="label('keepInScreen')"
            />
          </ProListItem>
          <ProListItem :title="label('hideOnHover')">
            <Switch
              v-model:checked="catStore.window.hideOnHover"
              :aria-label="label('hideOnHover')"
            />
          </ProListItem>
          <ProListItem
            v-if="catStore.window.hideOnHover"
            :title="t('hoverDelay')"
          >
            <InputNumber
              :aria-label="t('hoverDelay')"
              :min="0"
              suffix="s"
              :value="catStore.window.hideOnHoverDelay"
              @update:value="value => { if (typeof value === 'number') catStore.window.hideOnHoverDelay = value }"
            />
          </ProListItem>
        </ProList>
      </template>
      <template v-else-if="tab === 'interaction'">
        <ProList>
          <ProListItem
            :description="t(`typingHint.${catStore.typingMode}`)"
            :title="t('multiKey')"
          >
            <SettingsSelect
              v-model="catStore.typingMode"
              :label="t('multiKey')"
              :options="typingOptions"
            />
          </ProListItem>
          <ProListItem
            v-for="effect in interactionEffects"
            :key="effect"
            :title="t(effect)"
          >
            <Switch
              v-model:checked="catStore.effects[effect]"
              :aria-label="t(effect)"
            />
          </ProListItem>
          <ProListItem :title="t('hourlyAnnouncement')">
            <Switch
              v-model:checked="catStore.hourlyAnnouncement"
              :aria-label="t('hourlyAnnouncement')"
            />
          </ProListItem>
          <ProListItem :title="t('musicHeadphones')">
            <Switch
              v-model:checked="catStore.musicHeadphones"
              :aria-label="t('musicHeadphones')"
            />
          </ProListItem>
        </ProList>
      </template>
      <PanelAppearance v-else />
    </template>
  </div>
  <KurocatWorkshop
    v-if="workshopOpen"
    @close="workshopOpen = false"
  />
</template>

<style scoped>
.appearance-tabs {
  position: sticky;
  z-index: 1;
  top: 0;
  display: flex;
  gap: 4px;
  margin-bottom: 16px;
  padding: 4px;
  border: 1px solid var(--settings-line);
  border-radius: 9px;
  background: var(--settings-subtle);
}

.appearance-tabs button {
  flex: 1 1 auto;
  min-height: 33px;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--settings-muted);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}

.appearance-tabs button:hover {
  background: var(--settings-surface);
}

.appearance-tabs button[aria-selected='true'] {
  border-color: var(--settings-line);
  background: var(--settings-surface);
  color: var(--settings-accent);
  font-weight: 650;
}

.skin-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}
.skin-heading h2 {
  margin: 0;
}
.skin-icon {
  width: 28px;
  height: 28px;
  padding: 0;
}
.skin-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.skin-card {
  display: flex;
  align-items: center;
  min-width: 0;
  color: var(--settings-ink);
  background: var(--settings-surface);
  border: 1px solid var(--settings-line);
  border-radius: 9px;
}
.skin-card.selected {
  border-color: var(--settings-accent);
  background: var(--settings-selected);
}
.skin-choice {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  padding: 10px;
  border: 0;
  border-radius: inherit;
  background: transparent;
  color: inherit;
  text-align: start;
  cursor: pointer;
}
.skin-choice canvas {
  flex: none;
  width: 46px;
  height: 40px;
  border-radius: 5px;
  object-fit: contain;
  background: var(--settings-subtle);
}
.skin-caption {
  display: grid;
  gap: 2px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.skin-caption strong {
  font-weight: 550;
}
.skin-caption small {
  color: var(--settings-muted);
  font-size: 11px;
}
.skin-check {
  flex: none;
  width: 15px;
  height: 15px;
  margin-inline-start: auto;
  color: var(--settings-accent);
}
.skin-remove {
  flex: none;
  margin-inline-end: 8px;
  color: var(--settings-danger);
}
</style>
