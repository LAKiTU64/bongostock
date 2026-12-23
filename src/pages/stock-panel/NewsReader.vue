<script setup lang="ts">
import { openUrl } from '@tauri-apps/plugin-opener'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ArticleBlock, ArticleIssue, ArticleReader, FeedStory, NewsArticle, NewsImage, NewsSecurityContext, NewsTimeFormatter } from '@/news/newsService'

import { requestGateway } from '@/market/gatewayRequest'
import { articleRuns, articleUrl, mentionsSecurity, newsImage } from '@/news/newsService'

import NewsBackButton from './NewsBackButton.vue'

const props = defineProps<{ item: FeedStory, read: ArticleReader, initial?: NewsArticle, security?: NewsSecurityContext, refreshToken: number, active: boolean, formatTime: NewsTimeFormatter }>()
const emit = defineEmits<{ back: [], loading: [value: boolean] }>()
const { t } = useI18n()
const article = ref<NewsArticle | undefined>(props.initial)
const issue = ref<ArticleIssue>()
const fetching = ref(false)
const picture = ref('')
const zoom = ref<HTMLElement>()
const images = ref<Record<number, string>>({})
const content = ref<HTMLElement>()
const link = computed(() => articleUrl(props.item.id))
const date = computed(() => props.formatTime(props.item.publishedAt).detail)
const blocks = computed<ArticleBlock[]>(() => {
  if (article.value) return article.value.blocks
  return props.item.summary ? [{ kind: 'paragraph' as const, text: props.item.summary }] : []
})
const paragraphs = computed(() => blocks.value.map(block =>
  block.kind === 'paragraph' ? articleRuns(block.text, block.emphasis) : []))
// Highlight the first mention in a roundup without skipping the title or lead.
const relevant = computed(() => {
  const stock = props.security
  if (!stock || !article.value || mentionsSecurity(props.item.title, stock)) return
  return paragraphs.value.flat().find(runs => mentionsSecurity(runs.map(run => run.text).join(''), stock))
})
let version = 0
async function load() {
  if (fetching.value) return
  const pending = ++version
  fetching.value = true
  emit('loading', true)
  const { article: data, issue: failure } = await props.read(() => pending === version)
  if (pending !== version) return
  issue.value = failure
  if (data) {
    images.value = {}
    article.value = data
  }
  fetching.value = false
  emit('loading', false)
}
// Only load illustrations near the visible text. Requests use the authenticated
// transport, not a remote image URL or a token embedded in the DOM.
watch([article, content, () => props.active, picture], (_, __, cleanup) => {
  if (!article.value || !props.active || !content.value || picture.value) return
  const visible = new Set<number>()
  let stopped = false
  let busy = false
  let timer: ReturnType<typeof setTimeout>
  async function nextImage() {
    if (busy || stopped) return
    const index = [...visible].find(i => !(i in images.value))
    if (index === undefined) return
    busy = true
    let src = ''
    try {
      const response = await requestGateway<NewsImage>(`/v1/news/image?id=${props.item.id}&index=${index}`)
      src = newsImage(response)
    } catch { /* The reader and original link stay available. */ }
    if (stopped) return
    images.value[index] = src
    timer = setTimeout(() => {
      busy = false
      void nextImage()
    }, 550)
  }
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const index = Number(entry.target.getAttribute('data-picture'))
      if (entry.isIntersecting) visible.add(index)
      else visible.delete(index)
    }
    void nextImage()
  }, { root: content.value, rootMargin: '60px' })
  content.value.querySelectorAll('[data-picture]').forEach(el => observer.observe(el))
  cleanup(() => {
    stopped = true
    clearTimeout(timer)
    observer.disconnect()
  })
}, { flush: 'post' })
watch(() => props.refreshToken, load, { immediate: !props.initial })
onBeforeUnmount(() => {
  version++
  if (fetching.value) emit('loading', false)
})

// Keep the part the user clicked in view, even for tall tables and infographics.
let focalPoint = { x: 0, y: 0 }
let drag: { pointer: number, x: number, y: number, left: number, top: number } | undefined
let panned = false
function enlarge(event: MouseEvent, src: string) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  focalPoint = event.detail
    ? { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }
    : { x: 0, y: 0 }
  panned = false
  picture.value = src
}
function focusPicture() {
  const el = zoom.value
  if (!el) return
  el.scrollLeft = focalPoint.x * el.scrollWidth - el.clientWidth / 2
  el.scrollTop = focalPoint.y * el.scrollHeight - el.clientHeight / 2
}
function beginPan(event: PointerEvent) {
  const el = zoom.value
  if (!el || event.button !== 0) return
  panned = false
  drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
function pan(event: PointerEvent) {
  const el = zoom.value
  if (!el || drag?.pointer !== event.pointerId) return
  const dx = drag.x - event.clientX
  const dy = drag.y - event.clientY
  if (!panned && Math.abs(dx) + Math.abs(dy) < 4) return
  panned = true
  el.scrollLeft = drag.left + dx
  el.scrollTop = drag.top + dy
}
function closePicture() {
  if (!picture.value) return false
  drag = undefined
  picture.value = ''
  return true
}
defineExpose({ closePicture })
</script>

<template>
  <article class="news-reader">
    <header class="reader-bar">
      <NewsBackButton
        v-if="!security"
        @click.stop="emit('back')"
      />
      <span>{{ article?.source || item.source }}</span>
      <time :datetime="item.publishedAt">{{ date }}</time>
      <button
        v-if="link"
        :aria-label="t('panelText.news.original')"
        class="original"
        :title="t('panelText.news.original')"
        type="button"
        @click.stop="openUrl(link)"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
        ><path d="M6 3H3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3M8 2h6v6m0-6L7 9" /></svg>
      </button>
    </header>
    <div
      v-show="!picture"
      ref="content"
      class="reader-content panel-scroll"
      tabindex="0"
    >
      <h2>{{ item.title }}</h2>
      <template
        v-for="(block, index) in blocks"
        :key="index"
      >
        <div
          v-if="block.kind === 'image'"
          :data-picture="index"
        >
          <button
            v-if="images[index]"
            :aria-label="t('panelText.news.viewImage')"
            class="open-image"
            type="button"
            @click.stop="enlarge($event, images[index])"
          >
            <img
              :alt="block.alt"
              :src="images[index]"
              @error="images[index] = ''"
            >
          </button>
          <p
            v-else-if="!(index in images)"
            class="muted"
          >
            {{ t('panelText.news.loadingImage') }}
          </p>
          <p
            v-else
            class="muted"
          >
            {{ t('panelText.news.imageMissing') }}
          </p>
        </div>
        <h3 v-else-if="block.kind === 'heading'">
          {{ block.text }}
        </h3>
        <template v-else>
          <p
            v-for="(runs, i) in paragraphs[index]"
            :key="i"
            :class="{ relevant: runs === relevant }"
          >
            <span
              v-for="(run, n) in runs"
              :key="n"
              :class="{ emphasis: run.strong }"
            >{{ run.text }}</span>
          </p>
        </template>
      </template>
      <footer
        v-if="!article"
        class="muted"
        role="status"
      >
        <span v-if="fetching">{{ t('panelText.news.loadingArticle') }}</span>
        <template v-else-if="issue">
          <span v-if="item.summary">{{ t('panelText.news.summaryOnly') }} · </span>{{ t(`panelText.news.${issue}`) }}
          <button
            type="button"
            @click.stop="load"
          >
            {{ t('panelText.common.retry') }}
          </button>
          <button
            v-if="link"
            type="button"
            @click.stop="openUrl(link)"
          >
            {{ t('panelText.news.original') }}
          </button>
        </template>
      </footer>
    </div>
    <div
      v-if="picture"
      ref="zoom"
      class="zoom panel-scroll"
    >
      <button
        :aria-label="t('panelText.news.back')"
        type="button"
        @click.stop="(!$event.detail || !panned) && closePicture()"
        @lostpointercapture="drag = undefined"
        @pointerdown="beginPan"
        @pointermove="pan"
      >
        <img
          alt=""
          decoding="sync"
          draggable="false"
          :src="picture"
          @error="closePicture"
          @load="focusPicture"
        >
      </button>
    </div>
  </article>
</template>

<style scoped>
.news-reader {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}
.reader-bar {
  display: flex;
  box-sizing: border-box;
  height: 26px;
  flex: none;
  align-items: center;
  gap: 6px;
  padding-right: 2px;
  border-bottom: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 9%));
  color: var(--panel-muted);
  font-size: 9px;
}
button {
  border: 0;
  padding: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--panel-ink);
  cursor: pointer;
  font: inherit;
}
button:focus-visible {
  box-shadow: inset 0 0 0 1px var(--panel-muted);
}
.original {
  display: inline-flex;
  width: 19px;
  height: 19px;
  flex: none;
  align-items: center;
  justify-content: center;
}
.original:hover {
  background: rgb(var(--panel-tint-rgb) / 7%);
}
.reader-bar span {
  min-width: 0;
  overflow: hidden;
  margin-left: auto;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.reader-bar time {
  flex: none;
  font-variant-numeric: tabular-nums;
}
.original svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentcolor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.6;
}
.reader-content {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden scroll;
  overscroll-behavior: contain;
  padding: 7px 4px 6px 6px;
  font-size: 10.5px;
  line-height: 1.62;
  overflow-wrap: anywhere;
  user-select: text;
  -webkit-user-select: text;
}
h2,
h3,
p {
  margin: 0;
}
h2 {
  font-size: 12px;
  font-weight: 680;
  line-height: 1.42;
  text-wrap: pretty;
}
h3 {
  margin-top: 9px;
  font-size: 11px;
  font-weight: 650;
}
p,
footer {
  margin-top: 6px;
}
h3 + p {
  margin-top: 3px;
}
.emphasis {
  font-weight: 650;
}
.relevant {
  background: rgb(var(--panel-tint-rgb) / 7%);
  box-shadow: -3px 0 var(--panel-muted);
  padding-inline: 4px;
}
.muted {
  color: var(--panel-muted);
  font-size: 9px;
}
footer button {
  margin-left: 5px;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.open-image {
  display: block;
  width: 100%;
  cursor: zoom-in;
  margin-top: 6px;
}
.open-image img {
  display: block;
  width: 100%;
  height: auto;
}
.zoom {
  min-height: 0;
  flex: 1;
  overflow: auto;
  overscroll-behavior: contain;
}
.zoom::-webkit-scrollbar {
  height: 4px;
}
.zoom button {
  display: block;
  cursor: grab;
  touch-action: none;
}
.zoom button:active {
  cursor: grabbing;
}
.zoom img {
  display: block;
  max-width: none;
  user-select: none;
  -webkit-user-select: none;
}
</style>
