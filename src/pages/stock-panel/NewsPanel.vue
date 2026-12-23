<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { AnalysisKind } from '@/market/stockAnalysis'
import type { UpdateMode } from '@/news/feedSession'
import type { ArticleReader, DispatchPreview, FeedStory, HeadlineTopic, NewsArticle, NewsSection, NewsSecurityContext } from '@/news/newsService'

import { canAnalyze } from '@/market/stockAnalysis'
import { articleRuns, compactDispatch, createNewsTimeFormatter, groupReports, headlineTopics, nextNewsDay, searchableStories } from '@/news/newsService'
import { createNewsPaging } from '@/news/scrollPaging'
import { useNewsStore } from '@/stores/news'
import { useWatchlistStore } from '@/stores/watchlist'

import NewsBackButton from './NewsBackButton.vue'
import NewsFilterSelect from './NewsFilterSelect.vue'
import NewsReader from './NewsReader.vue'
import NewsStory from './NewsStory.vue'
import StockAnalysis from './StockAnalysis.vue'

const props = defineProps<{
  active: boolean
  security?: NewsSecurityContext
  refreshToken: number
}>()
const emit = defineEmits<{ activity: [], loading: [value: boolean] }>()
const { t, locale } = useI18n()
const newsStore = useNewsStore()
const watchlist = useWatchlistStore()
const securityTabs = ['news', 'trend', 'finance'] as const
const securityTab = ref<'news' | AnalysisKind>('news')
const analysis = ref<InstanceType<typeof StockAnalysis>>()
const eligible = computed(() => canAnalyze(props.security?.code ?? ''))
const analyzing = computed(() => eligible.value && securityTab.value !== 'news')
const tabs = ['headlines', 'wire'] as const
const tab = ref<typeof tabs[number]>('headlines')
const topic = ref<HeadlineTopic | ''>('')
const query = ref('')
const searching = ref(false)
const searchInput = ref<HTMLInputElement>()
const scroll = ref<HTMLElement>()
const reader = ref<InstanceType<typeof NewsReader>>()
const selected = shallowRef<{ item: FeedStory, read: ArticleReader, initial?: NewsArticle }>()
const preview = shallowRef<DispatchPreview>()
const expanded = reactive(new Set<string>())
const reading = ref(false)
const { editions, pending, errors, update, readArticle } = newsStore.getFeed(watchlist.scope)
const securityFeed = computed<NewsSection | undefined>(() => props.security && `security:${props.security.code}`)
const sections = computed<NewsSection[]>(() => {
  if (securityFeed.value) return [securityFeed.value]
  return searching.value ? ['headlines', 'wire'] : [tab.value]
})
const view = computed(() => {
  if (securityFeed.value) return securityFeed.value
  if (searching.value) return 'search'
  return tab.value === 'headlines' ? `topic:${topic.value}` : tab.value
})
const offsets = new Map<string, number>()
const timeline = computed(() => !!props.security || (!searching.value && tab.value === 'wire'))
const topics = computed(() => {
  const labels = new Set(editions.headlines?.items.flatMap(item => item.topics ?? []))
  return [['', t('panelText.news.allTopics')] as const, ...headlineTopics.filter(topic => labels.has(topic)).map(key => [key, t(`panelText.news.topics.${key}`)] as const)]
})
const ids = computed(() => new Set(newsStore.readIds))
const items = computed(() => {
  if (securityFeed.value) return editions[securityFeed.value]?.items ?? []
  const headlines = editions.headlines?.items ?? []
  const wire = editions.wire?.items ?? []
  if (searching.value) return searchableStories(headlines, wire, query.value)
  if (timeline.value) return wire
  const key = topic.value
  return key ? headlines.filter(row => row.topics?.includes(key)) : headlines
})
const grouped = computed(() => groupReports(items.value))
const rows = computed(() => grouped.value.flatMap(({ item, others }) => [
  { item, count: others.length, nested: false },
  ...expanded.has(item.id) ? others.map(other => ({ item: other, count: 0, nested: true })) : [],
]))
const loading = computed(() => sections.value.some(key => pending[key]))
const paging = createNewsPaging({
  viewport: () => scroll.value,
  enabled: () => props.active && !analyzing.value && !selected.value && !preview.value?.pending
    && !loading.value && sections.value.some(key => editions[key]?.more),
  load: signal => void load('more', signal),
})
watch(securityTab, () => {
  preview.value = undefined
  emit('activity')
})
watch([view, query, selected, preview, securityTab, () => props.active, () => props.refreshToken], paging.reset)
// Roll over the labels even while reading or searching, without refetching.
const now = ref(Date.now())
const formatTime = computed(() => createNewsTimeFormatter(now.value, locale.value, t('panelText.news.yesterday')))
watch(() => props.active, (active, _, onCleanup) => {
  if (!active) return
  let rollover: ReturnType<typeof setTimeout>
  function syncDay() {
    now.value = Date.now()
    rollover = setTimeout(syncDay, nextNewsDay(now.value) - now.value)
  }
  syncDay()
  onCleanup(() => clearTimeout(rollover))
}, { immediate: true })
const notice = computed(() => {
  const issue = sections.value.find(key => errors[key] || (editions[key] && editions[key]?.status !== 'ok'))
  if (!issue) return ''
  if (errors[issue] === 'slowDown') return t('panelText.news.slowDown')
  const edition = editions[issue]
  if (!edition && !items.value.length) return t(`panelText.news.${errors[issue] || 'unavailable'}`)
  if (!edition || edition.status === 'partial') return t('panelText.news.partial')
  return t('panelText.news.stale', { time: formatTime.value(edition.checkedAt).detail })
})
const emptyLabel = computed(() => {
  if (loading.value) return 'loading'
  if (props.security) return 'noRelated'
  return 'noMatches'
})

async function load(action: UpdateMode, signal?: AbortSignal) {
  if (!props.active || analyzing.value || selected.value || !watchlist.scope) return
  const startedOn = view.value
  const list = scroll.value
  const before = list?.scrollTop ?? 0
  // Two feeds may cover different time ranges. A second page can insert
  // entries in the middle of the merged list, not only at its end.
  const listTop = list?.getBoundingClientRect().top ?? 0
  const anchor = list && before > 0
    ? [...list.querySelectorAll<HTMLElement>('.news-row')].find(el => el.getBoundingClientRect().bottom > listTop)
    : undefined
  const y = anchor?.getBoundingClientRect().top
  await Promise.all(sections.value.map(section => update(section, action, signal)))
  await nextTick()
  if (anchor?.isConnected && list && startedOn === view.value && list.scrollTop === before && y !== undefined && !selected.value) {
    list.scrollTop += anchor.getBoundingClientRect().top - y
  }
}
function toggleSearch() {
  searching.value = !searching.value
  query.value = ''
  if (searching.value) void nextTick(() => searchInput.value?.focus())
}
function toggleReports(id: string) {
  preview.value = undefined
  if (!expanded.delete(id)) expanded.add(id)
  emit('activity')
}
async function openStory(item: FeedStory, retry = false) {
  emit('activity')
  if (!retry && preview.value?.id === item.id) return closePreview()
  preview.value = undefined
  newsStore.markRead(watchlist.scope, item.id)
  // Search merges both feeds. Keep the clicked row's origin even if the
  // list finishes refreshing before the reader requests its body again.
  const wire = searching.value ? editions.wire?.items.includes(item) : tab.value === 'wire'
  const section = securityFeed.value ?? (wire ? 'wire' : 'headlines')
  const read: ArticleReader = current => readArticle(section, item.id, current)
  if (section === 'headlines') {
    selected.value = { item, read }
    return
  }
  const request = { id: item.id, pending: true }
  preview.value = request
  const { article, issue } = await read(() => preview.value === request)
  if (preview.value !== request) return
  const paragraphs = article ? compactDispatch(article) : articleRuns(item.summary)
  if (article && !paragraphs) {
    selected.value = { item, read, initial: article }
    preview.value = undefined
    return
  }
  preview.value = { id: item.id, pending: false, source: article?.source, paragraphs, issue }
  await nextTick()
  positionPreview('expand')
}
function positionPreview(action: 'expand' | 'collapse') {
  const list = scroll.value
  const row = list?.querySelector<HTMLElement>('.news-row.opened')
  if (!row || !list?.offsetHeight) return
  const bounds = row.getBoundingClientRect()
  const area = list.getBoundingClientRect()
  const scale = area.height / list.offsetHeight
  const top = list.querySelector('.status')?.getBoundingClientRect().bottom ?? area.top + list.clientTop * scale
  // After scrolling through a tall dispatch, keep its title in view on collapse.
  // Leave the list alone if the user has already scrolled past the entire story.
  if (action === 'collapse' && (bounds.top >= top || bounds.bottom <= top)) return
  if (bounds.top < top || bounds.height > area.bottom - top) list.scrollTop += (bounds.top - top) / scale
  else if (bounds.bottom > area.bottom) list.scrollTop += (bounds.bottom - area.bottom) / scale
}
function closePreview() {
  positionPreview('collapse')
  preview.value = undefined
}
function backToResults() {
  if (analyzing.value) return analysis.value?.back() ?? false
  if (preview.value) {
    closePreview()
    return true
  }
  if (!selected.value) return false
  if (!reader.value?.closePicture()) selected.value = undefined
  emit('activity')
  return true
}
defineExpose({ backToResults })

watch(topics, (next) => {
  if (!next.some(([key]) => key === topic.value)) topic.value = ''
})
// The channels share one scroller. Restore its position after the old rows
// have been replaced, including on return from a search or a topic filter.
watch(view, (current, previous) => {
  preview.value = undefined
  if (scroll.value && previous !== 'search') offsets.set(previous, scroll.value.scrollTop)
  void nextTick(() => {
    if (scroll.value && current === view.value) scroll.value.scrollTop = offsets.get(current) ?? 0
  })
  emit('activity')
})
watch(query, () => {
  preview.value = undefined
  if (searching.value && scroll.value) scroll.value.scrollTop = 0
  emit('activity')
})
watch(() => props.refreshToken, () => {
  preview.value = undefined
  void load('refresh')
})
watch([sections, () => props.active], () => load('auto'), { immediate: true })
watch(() => {
  if (analyzing.value) return !!analysis.value?.busy
  return selected.value ? reading.value : loading.value || !!preview.value?.pending
}, value => emit('loading', value), { immediate: true })
const timer = setInterval(() => {
  if (!loading.value && !preview.value && !searching.value && scroll.value?.scrollTop === 0) load('auto')
}, 60000)
onBeforeUnmount(() => {
  paging.reset()
  preview.value = undefined
  clearInterval(timer)
  emit('loading', false)
})
</script>

<template>
  <section
    class="news-panel"
    :lang="locale"
    @wheel="emit('activity')"
  >
    <NewsReader
      v-if="selected"
      :key="selected.item.id"
      ref="reader"
      :active="active"
      :format-time="formatTime"
      :initial="selected.initial"
      :item="selected.item"
      :read="selected.read"
      :refresh-token="refreshToken"
      :security="security"
      @back="backToResults"
      @loading="reading = $event"
    />
    <div
      v-show="!selected"
      class="listing"
    >
      <nav
        v-if="!security"
        :aria-label="t('panelText.news.scope')"
        class="news-toolbar"
      >
        <template v-if="searching">
          <NewsBackButton @click.stop="toggleSearch" />
          <input
            ref="searchInput"
            v-model="query"
            :aria-label="t('panelText.news.search')"
            maxlength="80"
            :placeholder="t('panelText.news.queryPlaceholder')"
            @keydown.esc.stop.prevent="toggleSearch"
            @pointerdown.stop
          >
          <button
            v-if="query"
            :aria-label="t('panelText.news.clearQuery')"
            class="icon"
            type="button"
            @click.stop="query = ''; searchInput?.focus()"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
            ><path d="m4 4 8 8m0-8-8 8" /></svg>
          </button>
        </template>
        <template v-else>
          <button
            v-for="key in tabs"
            :key="key"
            :aria-pressed="key === tab"
            class="group-tab"
            :class="{ active: key === tab }"
            type="button"
            @click.stop="tab = key"
          >
            {{ t(`panelText.news.${key}`) }}
          </button>
          <NewsFilterSelect
            v-if="tab === 'headlines' && topics.length > 1"
            v-model="topic"
            align-end
            class="topics"
            :label="t('panelText.news.allTopics')"
            :options="topics"
          />
          <button
            :aria-label="t('panelText.news.search')"
            class="icon search"
            type="button"
            @click.stop="toggleSearch"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
            >
              <circle
                cx="7"
                cy="7"
                r="4.7"
              /><path d="m10.5 10.5 3.6 3.6" />
            </svg>
          </button>
        </template>
      </nav>
      <nav
        v-else-if="eligible"
        :aria-label="t('panelText.analysis.scope')"
        class="news-toolbar"
      >
        <button
          v-for="key in securityTabs"
          :key="key"
          :aria-pressed="key === securityTab"
          class="group-tab"
          :class="{ active: key === securityTab }"
          type="button"
          @click.stop="securityTab = key"
        >
          {{ t(`panelText.analysis.${key}`) }}
        </button>
        <span
          v-if="analyzing"
          class="analysis-date"
        >{{ analysis?.stamp }}</span>
      </nav>
      <StockAnalysis
        v-if="security && eligible && securityTab !== 'news'"
        :key="security.code + securityTab"
        ref="analysis"
        :active="active"
        :code="security.code"
        :kind="securityTab"
        :refresh-token="refreshToken"
        @activity="emit('activity')"
      />
      <div
        v-show="!analyzing"
        ref="scroll"
        :aria-busy="loading"
        class="stories panel-scroll"
        :class="{ security: !!security && !eligible }"
        tabindex="0"
        @keydown="paging.keydown"
        @scroll.passive="paging.scroll"
        @wheel.passive="paging.wheel"
      >
        <div
          v-if="notice"
          class="status"
          role="status"
        >
          <span>{{ notice }}</span>
          <button
            :disabled="loading"
            type="button"
            @click.stop="load('refresh')"
          >
            {{ t('panelText.common.retry') }}
          </button>
        </div>
        <div
          v-if="!items.length && !notice"
          class="empty"
          role="status"
        >
          {{ t(`panelText.news.${emptyLabel}`) }}
        </div>
        <NewsStory
          v-for="({ item, count, nested }, index) in rows"
          :key="item.id"
          :count="count"
          :expanded="expanded.has(item.id)"
          :format-time="formatTime"
          :item="item"
          :lead="!index && !timeline && !searching"
          :nested="nested"
          :preview="preview?.id === item.id ? preview : undefined"
          :read="ids.has(`${watchlist.scope}:${item.id}`)"
          :security="!!security"
          :timeline="timeline || nested"
          @open="openStory(item)"
          @retry="openStory(item, true)"
          @toggle="toggleReports(item.id)"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.news-panel,
.listing {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  color: var(--panel-ink);
}
.news-panel {
  --news-rule: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 9%));
}
.news-toolbar {
  display: flex;
  box-sizing: border-box;
  height: 26px;
  flex: none;
  align-items: center;
  gap: 3px;
  border-bottom: var(--news-rule);
}
.topics,
.group-tab + .search {
  margin-left: auto;
}
.topics {
  min-width: 0;
  max-width: 44%;
  color: var(--panel-muted);
  font-size: 9px;
}
.topics :deep(.filter-trigger) {
  background: transparent;
  border-color: transparent;
}
.topics :deep(.filter-option) {
  min-height: 21px;
  padding-block: 3px;
}
.icon,
.stories button {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
}
button:focus-visible {
  box-shadow: inset 0 0 0 1px var(--panel-muted);
}
.icon {
  display: grid;
  width: 21px;
  height: 19px;
  flex: none;
  border-radius: 5px;
  place-items: center;
}
.icon svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentcolor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.icon:hover,
.topics :deep(.filter-trigger:hover) {
  background: rgb(var(--panel-tint-rgb) / 7%);
}
.news-toolbar input {
  min-width: 0;
  flex: 1;
  box-sizing: border-box;
  height: 19px;
  background: rgb(var(--panel-card-rgb) / 65%);
  color: var(--panel-ink);
  border: 1px solid rgb(var(--panel-tint-rgb) / 20%);
  border-radius: 5px;
  padding: 0 5px;
  outline: none;
  font: inherit;
  font-size: 10px;
}
.news-toolbar input:focus {
  border-color: rgb(var(--panel-tint-rgb) / 42%);
}
.stories {
  flex: 1;
  min-height: 0;
  overflow: hidden scroll;
  overscroll-behavior: contain;
  font-size: 9px;
}
.analysis-date {
  min-width: 0;
  margin-left: auto;
  padding-right: 4px;
  overflow: hidden;
  color: var(--panel-muted);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.stories.security {
  border-top: var(--news-rule);
}
.status,
.empty {
  display: flex;
  box-sizing: border-box;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  padding: 6px 4px;
  color: var(--panel-muted);
  line-height: 1.4;
  text-align: center;
}
.empty,
.status:only-child {
  min-height: 100%;
}
.status:not(:only-child) {
  position: sticky;
  z-index: 1;
  top: 0;
  background: var(--panel-surface);
  border-bottom: var(--news-rule);
}
.status button {
  flex: none;
  color: var(--panel-ink);
  text-decoration: underline;
}
</style>
