<script setup lang="ts">
import { openUrl } from '@tauri-apps/plugin-opener'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DispatchPreview, FeedStory, NewsTimeFormatter } from '@/news/newsService'

import { articleUrl } from '@/news/newsService'

const props = defineProps<{
  item: FeedStory
  formatTime: NewsTimeFormatter
  read: boolean
  timeline: boolean
  lead: boolean
  security: boolean
  preview?: DispatchPreview
  count: number
  expanded: boolean
  nested: boolean
}>()
const emit = defineEmits<{ open: [], retry: [], toggle: [] }>()
const { t } = useI18n()
const opened = computed(() => props.preview && !props.preview.pending)
const stamp = computed(() => props.formatTime(props.item.publishedAt))
// Older WebKit lacks text-wrap: pretty. Keep a short Chinese ending together
// so a two-line headline doesn't orphan one character on the second line.
const title = computed(() => {
  const text = props.item.title
  const tail = /[\u3400-\u9FFF]{4,6}$/.exec(text)
  return tail ? [text.slice(0, tail.index), tail[0]] : [text]
})
</script>

<template>
  <div
    class="news-row"
    :class="{ timeline, security, nested, opened, grouped: count && !opened }"
  >
    <div class="line">
      <button
        :aria-busy="!!preview?.pending"
        class="story"
        :class="{ read: read && !preview, timeline }"
        type="button"
        @click.stop="emit('open')"
      >
        <time
          v-if="timeline"
          :aria-label="stamp.detail"
          class="stamp"
          :datetime="item.publishedAt"
        >{{ stamp.narrow }}</time>
        <span class="copy">
          <span class="title">{{ title[0] }}<span v-if="title[1]">{{ title[1] }}</span></span>
          <template v-if="opened">
            <span
              v-for="(paragraph, index) in preview?.paragraphs"
              :key="index"
              class="dispatch"
            >
              <span
                v-for="(run, n) in paragraph"
                :key="n"
                :class="{ strong: run.strong }"
              >{{ run.text }}</span>
            </span>
          </template>
          <template v-else>
            <span
              v-if="lead && item.summary"
              class="lead"
            >{{ item.summary }}</span>
            <span
              v-if="!timeline"
              class="byline"
            >
              <span>{{ item.source }}</span>
              <time
                :aria-label="stamp.detail"
                :datetime="item.publishedAt"
              >{{ stamp.label }}</time>
            </span>
          </template>
        </span>
      </button>
      <button
        v-if="count && !opened"
        :aria-expanded="expanded"
        class="related"
        type="button"
        @click.stop="emit('toggle')"
      >
        {{ t('panelText.news.otherReports', { count }) }}
        <svg
          aria-hidden="true"
          :class="{ up: expanded }"
          viewBox="0 0 12 12"
        ><path d="m3 4.5 3 3 3-3" /></svg>
      </button>
    </div>
    <div
      v-if="opened"
      class="credit"
    >
      <button
        v-if="preview?.issue"
        class="retry"
        type="button"
        @click.stop="emit('retry')"
      >
        <span v-if="item.summary">{{ t('panelText.news.summaryOnly') }} ·&nbsp;</span>
        {{ t(`panelText.news.${preview.issue}`) }} · {{ t('panelText.common.retry') }}
      </button>
      <button
        :aria-label="t('panelText.news.original')"
        class="source"
        :title="t('panelText.news.original')"
        type="button"
        @click.stop="openUrl(articleUrl(item.id))"
      >
        <span>{{ preview?.source || item.source }}</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 12 12"
        ><path d="M3 9 9 3M3.5 3H9v5.5" /></svg>
      </button>
      <time
        v-if="!timeline || stamp.label !== stamp.time"
        :datetime="item.publishedAt"
      >{{ timeline ? stamp.time : stamp.detail }}</time>
      <button
        class="collapse"
        type="button"
        @click.stop="emit('open')"
      >
        {{ t('panelText.news.collapse') }}
        <svg
          aria-hidden="true"
          viewBox="0 0 12 12"
        ><path d="m3 7.5 3-3 3 3" /></svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.news-row {
  padding: 5px 3px 5px 5px;
  text-align: left;
  border-bottom: var(--news-rule);
  line-height: 1.25;
}
.news-row.timeline {
  --stamp-width: 41px;
  padding-block: 6px;
}
.news-row.timeline:lang(en) {
  --stamp-width: 46px;
}
.news-row.nested {
  margin-left: 10px;
  border-left: var(--news-rule);
  padding-left: 7px;
}
.news-row:has(.story:hover),
.news-row:has(.story[aria-busy='true']),
.opened {
  background: rgb(var(--panel-tint-rgb) / 4%);
}
button {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
  text-align: inherit;
}
button:focus-visible {
  box-shadow: inset 0 0 0 1px var(--panel-muted);
}
.story,
.line,
.copy {
  display: flex;
  min-width: 0;
  align-items: flex-start;
}
.story,
.copy {
  flex: 1;
}
.story[aria-busy='true'] {
  cursor: progress;
}
.line {
  position: relative;
}
.copy {
  flex-direction: column;
  gap: 3px;
}
.title,
.lead {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  font-size: 10.5px;
  font-weight: 560;
  line-height: 1.42;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.lead {
  color: var(--panel-secondary);
  font-size: 10px;
  font-weight: 400;
  line-height: 1.45;
}
.story.read .title {
  color: var(--panel-muted);
}
.story.timeline .title {
  font-weight: 485;
}
.title {
  text-wrap: pretty;
}
.title > span {
  white-space: nowrap;
}
.security .story .title {
  font-weight: 550;
}
.opened .story .title {
  font-weight: 600;
  -webkit-line-clamp: unset;
}
.security.news-row {
  padding-block: 7.5px;
}
.byline {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--panel-muted);
}
.byline > span,
.source span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.credit button:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}
time {
  flex: none;
  margin-left: auto;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.stamp {
  display: grid;
  width: var(--stamp-width);
  height: 15px;
  margin-right: 6px;
  align-content: center;
  color: var(--panel-muted);
  line-height: 11px;
  white-space: pre;
  text-align: center;
}
.credit button,
.related {
  display: flex;
  align-items: center;
  color: var(--panel-muted);
  line-height: 15px;
}
.grouped .title {
  box-sizing: border-box;
  padding-right: 44px;
}
.related {
  position: absolute;
  top: 0;
  right: 0;
}
.related:hover {
  color: var(--panel-ink);
}
.credit {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  margin-top: 4px;
  gap: 3px 6px;
  color: var(--panel-muted);
  line-height: 15px;
}
.timeline .credit {
  margin-left: calc(var(--stamp-width) + 6px);
}
.retry {
  grid-column: 1 / -1;
  justify-self: start;
}
.source {
  min-width: 0;
  max-width: 100%;
  justify-self: start;
}
.collapse {
  grid-column: 3;
}
svg {
  flex: none;
  width: 10px;
  height: 10px;
  margin-left: 2px;
  fill: none;
  stroke: currentcolor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.up {
  transform: rotate(180deg);
}
.dispatch {
  font-size: 10.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.strong {
  font-weight: 650;
}
</style>
