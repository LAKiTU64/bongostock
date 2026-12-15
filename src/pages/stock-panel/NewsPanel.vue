<script setup lang="ts">
import { openUrl } from '@tauri-apps/plugin-opener'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { StockQuote } from '@/market/marketService'
import type {
  NewsItem,
  NewsScope,
  NewsSearchResult,
  NewsSecurityContext,
} from '@/news/newsService'

import { fetchNews } from '@/news/newsService'
import { useNewsStore } from '@/stores/news'
import { useWatchlistStore } from '@/stores/watchlist'

import NewsFilterSelect from './NewsFilterSelect.vue'

const props = defineProps<{
  activeGroupId: string
  quotes: StockQuote[]
  security?: NewsSecurityContext
  refreshToken: number
}>()

const emit = defineEmits<{
  activity: []
  groupChange: [id: string]
  loading: [value: boolean]
}>()

const { t, locale } = useI18n()

const timeRangeOptions = computed(() => [['1d', t('panelText.news.oneDay')], ['3d', t('panelText.news.threeDays')], ['7d', t('panelText.news.sevenDays')], ['all', t('panelText.news.allDays')]] as const)
const depthOptions = computed(() => [['standard', t('panelText.news.tenResults')], ['extended', t('panelText.news.twentyResults')]] as const)
const newsStore = useNewsStore()
const watchlistStore = useWatchlistStore()
const loading = ref(false)
const errorMessage = ref('')
const result = ref<NewsSearchResult>()
const query = ref('')
const lastQuery = ref('')
const showCustomQuery = ref(false)
const showSecurityContext = ref(newsStore.scope === 'security')
const securityCode = ref('')
const selectedItem = ref<NewsItem>()
const dirty = ref(true)
let requestId = 0
let listDrag: { pointerId: number, startY: number, scrollTop: number, moved: boolean } | undefined

const presetOptions = computed<readonly (readonly [string, string])[]>(() => {
  if (newsStore.scope === 'briefing') {
    return [
      ['auto', t('panelText.news.automatic')],
      ['morning', t('panelText.news.morning')],
      ['noon', t('panelText.news.noon')],
      ['evening', t('panelText.news.evening')],
      ['weekend', t('panelText.news.weekend')],
    ]
  }
  if (newsStore.scope === 'security') {
    return [
      ['latest', t('panelText.news.latest')],
      ['announcement', t('panelText.news.announcements')],
      ['report', t('panelText.news.reports')],
      ['earnings', t('panelText.news.earnings')],
      ['risk', t('panelText.news.risks')],
      ['industry', t('panelText.news.industry')],
    ]
  }
  return [
    ['overview', t('panelText.news.overview')],
    ['macro', t('panelText.news.macro')],
    ['market', t('panelText.news.market')],
    ['industry', t('panelText.news.industry')],
    ['company', t('panelText.news.company')],
    ['announcement', t('panelText.news.announcements')],
    ['report', t('panelText.news.reports')],
  ]
})
const activePreset = computed({
  get() {
    if (newsStore.scope === 'briefing') return newsStore.briefingPreset
    if (newsStore.scope === 'security') return newsStore.securityPreset
    return newsStore.marketPreset
  },
  set(value: string) {
    if (newsStore.scope === 'briefing') newsStore.briefingPreset = value
    else if (newsStore.scope === 'security') newsStore.securityPreset = value
    else newsStore.marketPreset = value
  },
})
const activeGroup = computed(() => watchlistStore.groups.find(group => group.id === props.activeGroupId)
  ?? watchlistStore.groups[0])
const quoteByCode = computed(() => new Map(props.quotes.map(item => [item.code.toUpperCase(), item])))
const securityOptions = computed(() => (activeGroup.value?.codes ?? []).map((code) => {
  const quote = quoteByCode.value.get(code.toUpperCase())
  return { code, name: quote?.name && quote.name !== '---' ? quote.name : code }
}))
const groupChoices = computed(() => watchlistStore.groups.map(group => [group.id, group.name] as const))
const securityChoices = computed(() => securityOptions.value.map(item => [item.code, item.name] as const))
const selectedSecurity = computed(() => securityOptions.value.find(item => item.code === securityCode.value))
const visibleItems = computed(() => [...(result.value?.items ?? []), ...(result.value?.outOfRangeItems ?? [])])
const outOfRangeIds = computed(() => new Set(result.value?.outOfRangeItems.map(item => item.id) ?? []))

// The chart shortcut uses the open security, even outside the current group.
// Keep the ordinary news tab's scope, filters and selection independent.
onMounted(() => {
  if (props.security) void search()
})
onBeforeUnmount(() => {
  requestId++
  if (loading.value) emit('loading', false)
})
watch(securityOptions, (options) => {
  if (!options.some(item => item.code === securityCode.value)) securityCode.value = options[0]?.code ?? ''
}, { immediate: true })
watch(() => [
  newsStore.scope,
  activePreset.value,
  newsStore.timeRange,
  newsStore.depth,
  securityCode.value,
], () => {
  if (props.security) return
  dirty.value = true
  selectedItem.value = undefined
})
watch(() => props.refreshToken, () => void search())

function setScope(scope: NewsScope) {
  newsStore.scope = scope
  showCustomQuery.value = false
  showSecurityContext.value = scope === 'security'
  selectedItem.value = undefined
  emit('activity')
}

function handleGroupChange(id: string) {
  emit('groupChange', id)
  emit('activity')
}

async function search() {
  selectedItem.value = undefined
  showCustomQuery.value = false
  showSecurityContext.value = false
  const scope = props.security ? 'security' : newsStore.scope
  const security = props.security ?? selectedSecurity.value
  if (scope === 'security' && !security) {
    result.value = undefined
    errorMessage.value = t('panelText.news.emptyGroup')
    return
  }
  const currentRequest = ++requestId
  loading.value = true
  emit('loading', true)
  errorMessage.value = ''
  emit('activity')
  try {
    const customQuery = query.value.trim()
    const response = await fetchNews({
      scope,
      preset: props.security ? 'latest' : activePreset.value,
      query: customQuery || undefined,
      security: scope === 'security' ? security : undefined,
      timeRange: newsStore.timeRange,
      sort: 'newest',
      depth: newsStore.depth,
      types: ['news', 'announcement', 'report', 'external'],
    })
    if (currentRequest === requestId) {
      result.value = response
      lastQuery.value = customQuery
      query.value = ''
      dirty.value = false
    }
  } catch (error) {
    if (currentRequest === requestId) errorMessage.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (currentRequest === requestId) {
      loading.value = false
      emit('loading', false)
    }
  }
}

function openCustomQuery() {
  showCustomQuery.value = !showCustomQuery.value
  if (showCustomQuery.value) showSecurityContext.value = false
  emit('activity')
}

function clearCustomQuery() {
  query.value = ''
  showCustomQuery.value = false
  dirty.value = true
  emit('activity')
}

function applyCustomQuery() {
  showCustomQuery.value = false
  dirty.value = true
  emit('activity')
}

function openItem(item: NewsItem) {
  newsStore.markRead(item.id)
  selectedItem.value = item
  emit('activity')
}

function backToResults() {
  if (!selectedItem.value) return false
  selectedItem.value = undefined
  emit('activity')
  return true
}

defineExpose({ backToResults })

function formatTime(value?: string) {
  if (!value) return t('panelText.news.unknownDate')
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(locale.value, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date).replace('/', '-').replace(',', '')
}

function handleListPointerDown(event: PointerEvent) {
  if (event.button !== 0 || (event.target as HTMLElement).closest('button,a,input,select')) return
  const list = event.currentTarget as HTMLElement
  listDrag = { pointerId: event.pointerId, startY: event.clientY, scrollTop: list.scrollTop, moved: false }
  list.setPointerCapture(event.pointerId)
}

function handleListPointerMove(event: PointerEvent) {
  if (!listDrag || listDrag.pointerId !== event.pointerId) return
  const delta = event.clientY - listDrag.startY
  if (!listDrag.moved && Math.abs(delta) < 4) return
  listDrag.moved = true
  ;(event.currentTarget as HTMLElement).scrollTop = listDrag.scrollTop - delta
  event.preventDefault()
  emit('activity')
}

function handleListPointerEnd(event: PointerEvent) {
  if (!listDrag || listDrag.pointerId !== event.pointerId) return
  const list = event.currentTarget as HTMLElement
  listDrag = undefined
  if (list.hasPointerCapture(event.pointerId)) list.releasePointerCapture(event.pointerId)
}
</script>

<template>
  <section class="news-panel">
    <article
      v-if="selectedItem"
      class="news-detail"
      @pointercancel="handleListPointerEnd"
      @pointerdown="handleListPointerDown"
      @pointermove="handleListPointerMove"
      @pointerup="handleListPointerEnd"
      @wheel.passive="emit('activity')"
    >
      <header class="filter-row detail-toolbar">
        <button
          v-if="!security"
          class="back-button"
          type="button"
          @click.stop="backToResults"
          @pointerdown.stop
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
          >
            <path d="m14.5 5-7 7 7 7" />
          </svg>
          {{ t('panelText.news.back') }}
        </button>
        <span>{{ formatTime(selectedItem.publishedAt) }} · {{ selectedItem.source }}</span>
      </header>
      <h2>{{ selectedItem.title }}</h2>
      <p class="detail-content">
        {{ selectedItem.summary || t('panelText.news.noSummary') }}
      </p>
      <footer
        v-if="selectedItem.url"
        class="detail-actions"
      >
        <button
          type="button"
          @click.stop="openUrl(selectedItem.url)"
          @pointerdown.stop
        >
          {{ t('panelText.news.original') }}
        </button>
      </footer>
    </article>

    <template v-else>
      <div
        v-if="!security"
        class="news-filters"
        :lang="locale"
      >
        <div class="filter-row news-toolbar">
          <nav
            :aria-label="t('panelText.news.scope')"
            class="scope-tabs"
          >
            <button
              v-for="item in ([['market', t('panelText.news.wholeMarket')], ['briefing', t('panelText.news.briefing')], ['security', t('panelText.news.security')]] as const)"
              :key="item[0]"
              :class="{ active: newsStore.scope === item[0] }"
              type="button"
              @click.stop="setScope(item[0])"
            >
              {{ item[1] }}
            </button>
          </nav>
          <div class="filter-controls">
            <NewsFilterSelect
              v-model="activePreset"
              class="preset-select"
              :label="t('panelText.news.topic')"
              :options="presetOptions"
            />
            <NewsFilterSelect
              v-model="newsStore.timeRange"
              align-end
              class="time-range-select"
              :label="t('panelText.news.timeRange')"
              :options="timeRangeOptions"
            />
            <NewsFilterSelect
              v-model="newsStore.depth"
              align-end
              class="depth-select"
              :label="t('panelText.news.depth')"
              :options="depthOptions"
            />
            <button
              :aria-label="loading ? t('panelText.news.searching') : t('panelText.news.search')"
              class="search-button"
              :class="{ 'has-query': query }"
              :disabled="loading"
              :title="query ? t('panelText.news.searchCustom', { query }) : t('panelText.news.searchHint')"
              type="button"
              @click.stop="search"
              @contextmenu.prevent.stop="openCustomQuery"
              @pointerdown.stop
            >
              <span v-if="loading">…</span>
              <svg
                v-else
                aria-hidden="true"
                viewBox="0 0 24 24"
              >
                <circle
                  cx="10.5"
                  cy="10.5"
                  r="5.5"
                />
                <path d="m15 15 4.5 4.5" />
              </svg>
            </button>
          </div>
        </div>

        <form
          v-if="showCustomQuery"
          class="context-popover custom-query-popover"
          @submit.prevent="applyCustomQuery"
        >
          <input
            v-model="query"
            autofocus
            :placeholder="t('panelText.news.queryPlaceholder')"
            @input="dirty = true"
            @pointerdown.stop
          >
          <button
            v-if="query"
            :title="t('panelText.news.clearQuery')"
            type="button"
            @click.stop="clearCustomQuery"
          >
            ×
          </button>
          <button
            class="apply-button"
            type="submit"
          >
            {{ t('panelText.news.apply') }}
          </button>
        </form>

        <div
          v-else-if="newsStore.scope === 'security' && showSecurityContext"
          class="context-popover security-context"
        >
          <NewsFilterSelect
            class="group-select"
            :label="t('panelText.news.groups')"
            :model-value="activeGroup?.id ?? ''"
            :options="groupChoices"
            @update:model-value="handleGroupChange"
          />
          <NewsFilterSelect
            v-model="securityCode"
            align-end
            class="security-select"
            :label="t('panelText.news.watchlist')"
            :options="securityChoices"
            @update:model-value="emit('activity')"
          />
        </div>
      </div>

      <div
        v-if="result && !security"
        class="news-stats"
      >
        <span v-if="dirty">{{ t('panelText.news.dirty') }}</span>
        <span
          v-else
          class="result-summary"
          :title="lastQuery ? t('panelText.news.query', { query: lastQuery }) : undefined"
        >{{ t('panelText.news.resultCount', { count: visibleItems.length }) }} · {{ result?.meta.cached ? t('panelText.news.cached') : t('panelText.news.live') }}<template v-if="lastQuery"> · {{ t('panelText.news.query', { query: lastQuery }) }}</template></span>
        <span v-if="outOfRangeIds.size">{{ t('panelText.news.outOfRangeCount', { count: outOfRangeIds.size }) }}</span>
      </div>

      <div
        v-if="errorMessage"
        class="news-status error"
      >
        {{ errorMessage }}<button
          type="button"
          @click.stop="search"
        >
          {{ t('panelText.common.retry') }}
        </button>
      </div>
      <div
        v-else-if="loading && !result"
        class="news-status"
      >
        {{ t('panelText.news.retrieving') }}
      </div>
      <div
        v-else-if="!result"
        class="news-status"
      >
        {{ t('panelText.news.initial') }}
      </div>
      <div
        v-else-if="!visibleItems.length"
        class="news-status"
      >
        {{ t('panelText.news.empty') }}
      </div>
      <div
        v-else
        class="news-list"
        @pointercancel="handleListPointerEnd"
        @pointerdown="handleListPointerDown"
        @pointermove="handleListPointerMove"
        @pointerup="handleListPointerEnd"
        @wheel.passive="emit('activity')"
      >
        <article
          v-for="item in visibleItems"
          :key="item.id"
          class="news-item"
          :class="{ read: newsStore.readIds.includes(item.id), expired: outOfRangeIds.has(item.id) }"
        >
          <button
            class="news-title"
            type="button"
            @click.stop="openItem(item)"
          >
            <strong>{{ item.title }}</strong><span>{{ formatTime(item.publishedAt) }} · {{ item.source }}<em v-if="outOfRangeIds.has(item.id)"> · {{ t('panelText.news.outOfRange') }}</em></span>
          </button>
        </article>
      </div>
    </template>
  </section>
</template>

<style scoped>
.news-panel {
  position: relative;
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 3px;
  padding-top: 0;
  overflow: hidden;
  font-size: 9px;
}
.filter-row {
  display: flex;
  box-sizing: border-box;
  width: 100%;
  height: 26px;
  min-height: 26px;
  min-width: 0;
  flex: none;
  align-items: center;
  gap: var(--tab-gap);
  border-bottom: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 9%));
}
.news-filters {
  position: relative;
  flex: none;
}
.news-toolbar {
  height: auto;
  flex-wrap: wrap;
  justify-content: space-between;
  padding-block: 3px;
}
.filter-controls {
  display: grid;
  min-width: 0;
  max-width: 246px;
  flex: 1 1 162px;
  grid-template-columns: repeat(3, minmax(0, 1fr)) 24px;
  gap: var(--tab-gap);
  margin-inline-start: auto;
}
.news-filters:lang(en) .filter-controls {
  flex-basis: 246px;
}
@media (max-width: 430px) {
  .news-filters:lang(en) .filter-controls {
    max-width: none;
  }
}
.scope-tabs {
  display: flex;
  flex: none;
  gap: var(--tab-gap);
}
.security-context {
  display: flex;
  gap: var(--tab-gap);
}
.security-context .group-select {
  flex: 0 0 82px;
}
.security-context .security-select {
  flex: 1;
}
.scope-tabs button,
.detail-toolbar .back-button,
.filter-row button,
.custom-query-popover button,
.news-status button,
.detail-actions button {
  padding: 3px 5px;
  border: 0;
  border-radius: 7px;
  background: rgb(var(--panel-tint-rgb) / 8%);
  color: var(--panel-secondary);
  cursor: pointer;
  font: inherit;
}
.scope-tabs button.active {
  background: var(--panel-selected);
  color: var(--panel-on-selected);
  font-weight: 650;
}
.scope-tabs button {
  box-sizing: border-box;
  height: 19px;
  flex: none;
  padding: 4px 7px;
  background: transparent;
  color: var(--panel-muted);
  font-size: 10px;
  line-height: 1.1;
}
.detail-toolbar .back-button {
  display: flex;
  box-sizing: border-box;
  height: 19px;
  flex: none;
  align-items: center;
  gap: 1px;
  padding: 4px 7px;
  background: var(--panel-selected);
  color: var(--panel-on-selected);
  font-size: 10px;
  font-weight: 650;
  line-height: 1.1;
}
.filter-row .search-button {
  position: relative;
  display: grid;
  box-sizing: border-box;
  width: 24px;
  height: 19px;
  flex: none;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: var(--panel-selected);
  color: var(--panel-on-selected);
  font: inherit;
  font-size: 9px;
}
.filter-row .search-button svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentcolor;
  stroke-linecap: round;
  stroke-width: 2;
}
.filter-row .search-button.has-query::after {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--panel-indicator);
  content: '';
}
.filter-row .search-button:disabled {
  opacity: 0.4;
}
.custom-query-popover {
  display: flex;
  gap: var(--tab-gap);
}
.context-popover {
  position: absolute;
  z-index: 4;
  top: calc(100% + 3px);
  right: 0;
  left: 0;
  box-sizing: border-box;
  min-width: 0;
  padding: 4px;
  border: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 12%));
  border-radius: 8px;
  background: rgb(var(--panel-base-rgb) / 98%);
  box-shadow: 0 3px 10px rgb(var(--panel-tint-rgb) / 14%);
}
.custom-query-popover input {
  min-width: 0;
  height: 19px;
  flex: 1;
  box-sizing: border-box;
  padding: 2px 5px;
  border: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 12%));
  border-radius: 7px;
  outline: none;
  background: rgb(var(--panel-card-rgb) / 65%);
  color: var(--panel-ink);
  font: inherit;
}
.custom-query-popover button {
  min-width: 25px;
  height: 19px;
  flex: none;
  padding: 0 5px;
}
.custom-query-popover .apply-button {
  background: var(--panel-selected);
  color: var(--panel-on-selected);
}
.news-stats {
  display: flex;
  min-height: 16px;
  flex: none;
  align-items: center;
  justify-content: space-between;
  color: var(--panel-quiet);
  font-size: 8px;
}
.result-summary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.news-list {
  min-height: 0;
  flex: 1;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: none;
  touch-action: pan-y;
}
.news-list::-webkit-scrollbar {
  display: none;
}
.news-item {
  padding: 3px 4px;
  border-bottom: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 8%));
  background: rgb(var(--panel-card-rgb) / 30%);
}
.news-item.expired {
  border-left: 2px solid rgb(var(--panel-caution-rgb) / 55%);
  background: rgb(var(--panel-read-rgb) / 42%);
}
.news-item:first-child {
  border-radius: 6px 6px 0 0;
}
.news-item.read {
  opacity: 0.62;
}
.news-title {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 1px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--panel-ink);
  cursor: pointer;
  font: inherit;
  text-align: left;
}
.news-title strong {
  overflow: hidden;
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.news-title span {
  color: var(--panel-quiet);
  font-size: 7.5px;
  line-height: 1.2;
}
.news-title em {
  color: var(--panel-caution);
  font-style: normal;
  font-weight: 600;
}
.news-detail {
  display: flex;
  min-height: 0;
  flex: 1;
  box-sizing: border-box;
  flex-direction: column;
  padding: 0;
  overflow-x: hidden;
  overflow-y: auto;
  background: rgb(var(--panel-card-rgb) / 24%);
  scrollbar-width: none;
  touch-action: pan-y;
}
.news-detail::-webkit-scrollbar {
  display: none;
}
.detail-toolbar {
  justify-content: space-between;
  color: var(--panel-quiet);
  font-size: 7.5px;
}
.detail-toolbar span {
  min-width: 0;
  overflow: hidden;
  padding-right: 4px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.back-button svg {
  width: 11px;
  height: 11px;
  fill: none;
  stroke: currentcolor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 2;
}
.news-detail h2 {
  margin: 6px 5px 3px;
  color: var(--panel-ink);
  font-size: 11px;
  font-weight: 650;
  line-height: 1.4;
}
.detail-content {
  margin: 2px 5px 6px;
  color: var(--panel-secondary);
  font-size: 9.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.news-detail h2,
.news-detail .detail-content {
  width: min(calc(100% - 10px), 560px);
  margin-inline: auto;
}
.detail-actions {
  display: flex;
  flex: none;
  justify-content: flex-end;
  padding: 3px 4px 5px;
}
.detail-actions button {
  background: var(--panel-selected);
  color: var(--panel-on-selected);
  font-size: 8.5px;
}
.news-status {
  display: flex;
  min-height: 0;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 5px;
  color: var(--panel-muted);
  text-align: center;
}
.news-status.error {
  color: var(--panel-error);
}
</style>
