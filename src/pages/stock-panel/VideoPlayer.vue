<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEventListener } from '@vueuse/core'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { AudioOutputState } from '@/market/audioSafety'
import type { BiliHistoryItem, PlaybackContext } from '@/market/biliHistory'
import type { FeedItem, VideoInfo, VideoPart } from '@/market/feedService'
import type { ProgressReporter } from '@/market/progressReporter'

import { INVOKE_KEY, LISTEN_KEY } from '@/constants'
import { createAudioSafety } from '@/market/audioSafety'
import { cloudHistoryItems, cloudPartResume, preferredHistoryCid } from '@/market/biliHistory'
import { watchLaterResume } from '@/market/biliWatchLater'
import { fetchVideoInfo, fetchVideoParts } from '@/market/feedService'
import { formatVideoTime, resumePosition } from '@/market/videoHistory'

const props = defineProps<{ item: FeedItem, context: PlaybackContext, cloudHistory: readonly BiliHistoryItem[], signal: AbortSignal, reporter: ProgressReporter, syncMessage: string, hiddenForPlayback: boolean }>()

const emit = defineEmits<{ back: [] }>()

const { t, locale } = useI18n()

// Never resolve connection or identity from mutable settings while a video is open.
const context = props.context
const parts = ref<VideoPart[]>([])
const selected = ref<VideoPart>()
const videoEl = ref<HTMLVideoElement>()
const overlay = ref<'parts' | 'info'>()
const info = ref<VideoInfo>()
const loadingInfo = ref(false)
const videoTitle = computed(() => info.value?.title || props.item.title)
const author = computed(() => info.value?.author || props.item.author)
const publishedAt = computed(() => {
  // A dynamic's timestamp can describe the post rather than the video.
  const value = info.value?.publishedAt ?? (props.item.source === 'dynamic' ? undefined : props.item.publishedAt)
  if (!value || !Number.isFinite(Date.parse(value))) return ''
  return new Date(value).toLocaleString(locale.value, { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' })
})
const loading = ref(true)
const error = ref('')
const paused = ref(true)
const muted = ref(true)
const playbackRate = ref(1)
const playbackRates = [1, 1.5, 2, 0.75]
const position = ref(0)
const duration = ref(0)
const seekPreview = ref<number>()
const ready = ref(false)
const message = ref('')
let generation = 0
let loadGeneration = 0
const restoring = ref(false)
let disposed = false
let progressTimer: ReturnType<typeof setInterval> | undefined
const reporter = props.reporter
const audioSafety = createAudioSafety({
  queryOutput: () => invoke<AudioOutputState>(INVOKE_KEY.GET_AUDIO_OUTPUT_STATE),
  getMedia: () => videoEl.value,
  onMuted: value => muted.value = value,
  onInterrupt: () => {
    finishReport()
    paused.value = true
    message.value = t('panelText.video.audioChanged')
  },
})

const streamUrl = computed(() => {
  if (!props.item.bvid || !selected.value) return ''
  const query = new URLSearchParams({
    bvid: props.item.bvid,
    cid: String(selected.value.cid),
    qn: '16',
    token: context.connection.bearerToken,
  })
  return `${context.connection.baseUrl}/v1/media/stream?${query}`
})

function mountVideo(element: unknown) {
  if (!(element instanceof HTMLVideoElement) || element === videoEl.value || disposed) return
  // Never bind the previous part's muted=false onto a fresh element. Set source
  // only after silencing it, even if a route event arrived before this mount.
  element.muted = true
  element.defaultMuted = true
  element.pause()
  videoEl.value = element
  muted.value = true
  element.src = streamUrl.value
}

function currentVideo(event: Event): HTMLVideoElement | undefined {
  const video = event.currentTarget as HTMLVideoElement
  return !disposed && video === videoEl.value ? video : undefined
}

function finishReport(completed = false) {
  const video = videoEl.value
  if (video) reporter.finish(video.currentTime, completed || video.ended)
  else reporter.suspend()
}

function stop() {
  finishReport()
  audioSafety.stop()
  paused.value = true
}

function selectPart(part: VideoPart, userInitiated = false) {
  finishReport()
  audioSafety.beginPart(userInitiated)
  // Old media events must not be counted or saved as the newly selected P.
  videoEl.value = undefined
  reporter.beginPart(props.item.bvid!, part.cid)
  generation += 1
  restoring.value = false
  ready.value = false
  paused.value = true
  error.value = ''
  message.value = ''
  position.value = 0
  duration.value = 0
  seekPreview.value = undefined
  selected.value = part
  if (overlay.value === 'parts') overlay.value = undefined
}

// VideoPlayer is keyed by video and account. All parts share the same information.
async function loadInfo() {
  if (info.value || loadingInfo.value || !props.item.bvid || props.signal.aborted) return
  loadingInfo.value = true
  try {
    const result = await fetchVideoInfo(props.item.bvid, context.connection)
    if (!disposed && !props.signal.aborted) info.value = result
  } catch {
    // A missing or unavailable metadata endpoint must not interrupt playback.
    info.value = undefined
  } finally {
    loadingInfo.value = false
  }
}

function toggleInfo() {
  overlay.value = overlay.value === 'info' ? undefined : 'info'
  if (overlay.value === 'info') void loadInfo()
}

async function loadParts(userInitiated = false) {
  if (userInitiated) audioSafety.allowPlayback()
  const request = ++loadGeneration
  loading.value = true
  error.value = ''
  try {
    const result = await fetchVideoParts(props.item.bvid!, context.connection)
    if (disposed || props.signal.aborted || request !== loadGeneration) return
    if (result.bvid !== props.item.bvid || !Array.isArray(result.parts) || result.parts.length === 0) {
      throw new Error(t('panelText.video.noParts'))
    }
    parts.value = result.parts
    const previous = cloudHistoryItems(props.cloudHistory).find(row => row.bvid === props.item.bvid)
    const preferredCid = preferredHistoryCid(props.item, previous?.cid ? { cid: previous.cid } : undefined)
    const part = parts.value.find(row => row.cid === preferredCid) ?? parts.value[0]!
    selectPart(part)
    if (preferredCid && preferredCid !== part.cid) message.value = t('panelText.video.missingPart')
  } catch (reason) {
    if (!disposed && request === loadGeneration) error.value = reason instanceof Error ? reason.message : t('panelText.video.partsFailed')
  } finally {
    if (!disposed && request === loadGeneration) loading.value = false
  }
}

async function startVideo(video: HTMLVideoElement, userInitiated = false) {
  if (disposed || props.signal.aborted || video !== videoEl.value) return
  const current = generation
  const playing = await audioSafety.play(video, userInitiated)
  if (!playing && !disposed && current === generation && video === videoEl.value) {
    paused.value = video.paused
    if (!message.value) message.value = t('panelText.video.resume')
  }
}

function onMetadata(event: Event) {
  const video = currentVideo(event)
  if (!video || !selected.value || !Number.isFinite(video.duration) || video.duration <= 0) return
  duration.value = video.duration
  video.playbackRate = playbackRate.value
  const previous = cloudPartResume(
    props.cloudHistory.find(row => row.bvid === props.item.bvid && row.cid === selected.value!.cid),
  ) ?? watchLaterResume(props.item, selected.value.cid)
  const resume = resumePosition(previous, video.duration)
  ready.value = true
  if (resume > 0) {
    restoring.value = true
    position.value = resume
    try {
      video.currentTime = resume
    } catch {
      restoring.value = false
      message.value = t('panelText.video.seekError')
      void startVideo(video)
    }
  } else {
    void startVideo(video)
  }
}

function onSeeked(event: Event) {
  const video = currentVideo(event)
  if (!video) return
  position.value = video.currentTime
  if (restoring.value) {
    restoring.value = false
    void startVideo(video)
  } else if (!video.paused && video.readyState >= 3) {
    reporter.playing()
  }
}

function onSuspended(event: Event) {
  if (currentVideo(event)) reporter.suspend()
}

function onPlaying(event: Event) {
  const video = currentVideo(event)
  if (!video || !audioSafety.acceptPlaying(video)) return
  paused.value = false
  reporter.playing()
}

function onPause(event: Event) {
  if (!currentVideo(event)) return
  finishReport()
  paused.value = true
}

function onTimeUpdate(event: Event) {
  const video = currentVideo(event)
  if (!video || restoring.value) return
  position.value = video.currentTime
}

function onEnded(event: Event) {
  if (!currentVideo(event)) return
  finishReport(true)
  audioSafety.stop()
  paused.value = true
  message.value = ''
}

function onError(event: Event) {
  if (!currentVideo(event)) return
  finishReport()
  audioSafety.stop()
  paused.value = true
  error.value = t('panelText.video.playbackFailed')
}

function togglePlay() {
  const video = videoEl.value
  if (!video || !ready.value) return
  if (video.paused) {
    if (video.ended) video.currentTime = 0
    message.value = ''
    void startVideo(video, true)
  } else {
    stop()
  }
}

async function toggleMute() {
  const video = videoEl.value
  if (!video) return
  if (!video.muted) {
    audioSafety.mute()
  } else if (!await audioSafety.unmute() && !disposed && video === videoEl.value) {
    message.value = t('panelText.video.audioUnknown')
  }
}

function onVolumeChange(event: Event) {
  const video = currentVideo(event)
  if (video) muted.value = video.muted
}

function cyclePlaybackRate() {
  const index = playbackRates.indexOf(playbackRate.value)
  playbackRate.value = playbackRates[(index + 1) % playbackRates.length]!
  if (videoEl.value) videoEl.value.playbackRate = playbackRate.value
}

function previewSeek(event: Event) {
  seekPreview.value = Number((event.target as HTMLInputElement).value)
}

function commitSeek(event: Event) {
  const video = videoEl.value
  const target = Number((event.target as HTMLInputElement).value)
  seekPreview.value = undefined
  if (!video || !ready.value || !Number.isFinite(target)) return
  video.currentTime = Math.min(Math.max(0, target), duration.value)
  position.value = video.currentTime
}

function retry() {
  if (!selected.value) {
    void loadParts(true)
    return
  }
  selectPart(selected.value, true)
}

function back() {
  if (overlay.value) {
    overlay.value = undefined
    return
  }
  stop()
  emit('back')
}

watch(() => props.hiddenForPlayback, audioSafety.prepareWindowHide, { flush: 'sync' })

useEventListener(document, 'visibilitychange', () => {
  void audioSafety.resumeAfterWindowHide(document.hidden && props.hiddenForPlayback)
})

onMounted(() => {
  // Subscribe before taking the first snapshot; revision guards cover races.
  void audioSafety.connect(changed => listen<AudioOutputState>(LISTEN_KEY.AUDIO_OUTPUT_CHANGED, event => changed(event.payload)))
  void loadParts()
  progressTimer = setInterval(() => {
    const video = videoEl.value
    if (video && !restoring.value) reporter.sample(video.currentTime, video.ended)
  }, 1000)
})
onBeforeUnmount(() => {
  stop()
  clearInterval(progressTimer)
  audioSafety.dispose()
  disposed = true
  generation += 1
  loadGeneration += 1
})
defineExpose({ stop })
</script>

<template>
  <div
    class="video-player"
    :class="{ 'overlay-open': overlay }"
  >
    <div class="player-heading">
      <button
        :aria-label="overlay ? t('panelText.video.backToPlayer') : t('panelText.video.backToList')"
        class="back"
        type="button"
        @click="back"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
        ><path d="m14 6-6 6 6 6" /></svg>
      </button>
      <span
        class="player-title"
        :title="overlay === 'info' ? undefined : videoTitle"
      >{{ overlay === 'info' ? t('panelText.video.info') : videoTitle }}</span>
      <button
        v-if="parts.length > 1"
        :aria-expanded="overlay === 'parts'"
        class="parts-button"
        type="button"
        @click="overlay = overlay === 'parts' ? undefined : 'parts'"
      >
        P{{ selected?.page }} / {{ parts.length }}
      </button>
      <button
        :aria-expanded="overlay === 'info'"
        :aria-label="t('panelText.video.info')"
        class="info-button"
        :title="t('panelText.video.info')"
        type="button"
        @click="toggleInfo"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
        >
          <circle
            cx="12"
            cy="12"
            r="9"
          />
          <path d="M12 11.5V16M12 8h.01" />
        </svg>
      </button>
    </div>
    <div class="video-surface">
      <video
        v-if="selected"
        :key="`${selected.cid}:${generation}`"
        :ref="mountVideo"
        :aria-label="`${videoTitle} P${selected.page}`"
        controlslist="nofullscreen noremoteplayback nodownload"
        disablepictureinpicture
        disableremoteplayback
        muted
        playsinline
        preload="metadata"
        @contextmenu.prevent
        @dblclick.prevent
        @ended="onEnded"
        @error="onError"
        @loadedmetadata="onMetadata"
        @pause="onPause"
        @playing="onPlaying"
        @seeked="onSeeked"
        @seeking="onSuspended"
        @timeupdate="onTimeUpdate"
        @volumechange="onVolumeChange"
        @waiting="onSuspended"
      />
      <div
        v-if="(loading || error) && overlay !== 'info'"
        class="player-status"
        :role="error ? 'alert' : 'status'"
      >
        <span>{{ loading ? t('panelText.video.loadingParts') : error }}</span>
        <button
          v-if="error"
          type="button"
          @click="retry"
        >
          {{ t('panelText.common.retry') }}
        </button>
      </div>
      <div
        v-if="overlay === 'parts'"
        :aria-label="t('panelText.video.parts')"
        class="player-overlay parts-list panel-scroll"
      >
        <button
          v-for="part in parts"
          :key="part.cid"
          :aria-current="selected?.cid === part.cid ? 'true' : undefined"
          :class="{ active: selected?.cid === part.cid }"
          type="button"
          @click="selected?.cid === part.cid ? overlay = undefined : selectPart(part, true)"
        >
          <span>P{{ part.page }} {{ part.title }}</span>
          <span class="part-duration">{{ formatVideoTime(part.durationSec) }}</span>
        </button>
      </div>
      <section
        v-else-if="overlay === 'info'"
        :aria-busy="loadingInfo"
        :aria-label="t('panelText.video.info')"
        class="player-overlay video-info panel-scroll"
        tabindex="0"
      >
        <h2>{{ videoTitle }}</h2>
        <div
          v-if="author || publishedAt"
          class="info-meta"
        >
          <span
            v-if="author"
            class="info-author"
          >
            <span class="up-label">UP</span>{{ author }}
          </span>
          <time v-if="publishedAt">{{ publishedAt }}</time>
        </div>
        <p
          v-if="info"
          class="info-description"
        >
          {{ info.description || t('panelText.video.noDescription') }}
        </p>
        <p
          v-else
          class="info-status"
          role="status"
        >
          {{ loadingInfo ? t('panelText.video.loadingInfo') : t('panelText.video.infoFailed') }}
          <button
            v-if="!loadingInfo"
            type="button"
            @click="loadInfo"
          >
            {{ t('panelText.common.retry') }}
          </button>
        </p>
      </section>
    </div>
    <p
      v-if="(message || syncMessage) && !overlay && !error"
      class="player-message"
      role="status"
    >
      {{ message || syncMessage }}
    </p>
    <div
      :aria-label="t('panelText.video.controls')"
      class="player-controls"
    >
      <button
        :aria-label="paused ? t('panelText.video.play') : t('panelText.video.pause')"
        :disabled="!ready || !!error || restoring"
        type="button"
        @click="togglePlay"
      >
        <svg
          v-if="paused"
          aria-hidden="true"
          viewBox="0 0 24 24"
        ><path d="m8 5 11 7-11 7Z" /></svg>
        <svg
          v-else
          aria-hidden="true"
          viewBox="0 0 24 24"
        ><path d="M8 5v14M16 5v14" /></svg>
      </button>
      <button
        :aria-label="muted ? t('panelText.video.unmute') : t('panelText.video.mute')"
        :aria-pressed="!muted"
        :disabled="!ready || !!error || restoring"
        type="button"
        @click="toggleMute"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
        >
          <path d="M10 5 5 9H2v6h3l5 4Z" />
          <path
            v-if="muted"
            d="m15 9 6 6m0-6-6 6"
          />
          <path
            v-else
            d="M15 8a7 7 0 0 1 0 8m3-11a11 11 0 0 1 0 14"
          />
        </svg>
      </button>
      <button
        :aria-label="t('panelText.video.speed', { rate: playbackRate })"
        class="playback-rate"
        type="button"
        @click="cyclePlaybackRate"
      >
        {{ playbackRate }}×
      </button>
      <input
        :aria-label="t('panelText.video.progress')"
        :aria-valuetext="`${formatVideoTime(seekPreview ?? position)} / ${formatVideoTime(duration)}`"
        :disabled="!ready || !!error || restoring"
        :max="duration || 1"
        min="0"
        step="0.1"
        type="range"
        :value="seekPreview ?? position"
        @blur="seekPreview = undefined"
        @change="commitSeek"
        @input="previewSeek"
        @pointercancel="seekPreview = undefined"
      >
      <span class="time">{{ formatVideoTime(seekPreview ?? position) }} / {{ formatVideoTime(duration) }}</span>
    </div>
  </div>
</template>

<style scoped>
.player-controls .playback-rate {
  min-width: 32px;
  height: 22px;
  padding: 0 3px;
  font-size: 10px;
}
.video-player {
  position: relative;
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  color: var(--panel-ink);
}
.player-heading {
  position: absolute;
  z-index: 2;
  top: 0;
  right: 0;
  left: 0;
  display: flex;
  height: 23px;
  align-items: center;
  gap: 3px;
  padding: 0 2px;
}
.player-heading,
.player-controls,
.video-info {
  background: rgb(0 0 0 / 65%);
}
.player-heading,
.player-controls {
  color: #fff;
  opacity: 0;
  pointer-events: none;
}
.video-player:hover .player-heading,
.video-player:hover .player-controls,
.video-player.overlay-open .player-heading,
.video-player.overlay-open .player-controls,
.video-player:has(:focus-visible) .player-heading,
.video-player:has(:focus-visible) .player-controls {
  opacity: 1;
  pointer-events: auto;
}
.video-player:has(.parts-list) .player-heading,
.video-player:has(.parts-list) .player-controls {
  background: #19191b;
}
button {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  padding: 3px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
}
button:hover {
  background: rgb(var(--panel-tint-rgb) / 9%);
}
button:disabled {
  cursor: default;
  opacity: 0.4;
}
button:focus-visible,
input:focus-visible,
select:focus-visible {
  outline: 2px solid var(--panel-muted);
  outline-offset: -1px;
}
svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 2;
}
.player-title {
  min-width: 0;
  overflow: hidden;
  flex: 1;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.parts-button {
  font-size: 10px;
  white-space: nowrap;
}
.player-heading button:hover,
.player-heading button[aria-expanded='true'] {
  background: rgb(255 255 255 / 18%);
}
.info-button svg {
  stroke-width: 2.2;
}
.video-surface {
  position: relative;
  display: flex;
  min-height: 0;
  flex: 1;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
video:only-child,
.video-surface:has(.video-info) {
  background: #101011;
}
video::-webkit-media-controls {
  display: none !important;
}
.player-status {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 8px;
  background: transparent;
  font-size: 11px;
  text-align: center;
}
.player-status button {
  background: rgb(var(--panel-tint-rgb) / 8%);
}
.player-overlay {
  --panel-tint-rgb: 255 255 255;

  position: absolute;
  z-index: 1;
  inset: 23px 0 26px;
  overflow-y: auto;
  color: #fff;
}
.video-info {
  padding: 8px 10px;
  font-size: 11px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
  user-select: text;
}
.video-info h2 {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.45;
  text-wrap: balance;
}
.info-meta,
.info-author {
  display: flex;
  align-items: center;
  gap: 5px;
}
.info-meta {
  flex-wrap: wrap;
  margin-top: 5px;
  color: rgb(255 255 255 / 84%);
  font-size: 10px;
}
.info-meta time {
  margin-left: auto;
  color: rgb(255 255 255 / 65%);
  font-variant-numeric: tabular-nums;
}
.up-label {
  padding: 1px 2px;
  border: 1px solid rgb(255 255 255 / 47%);
  border-radius: 3px;
  font-size: 8px;
  font-weight: 600;
  line-height: 1;
}
.info-description,
.info-status {
  margin: 7px 0 0;
  padding-top: 6px;
  border-top: 1px solid rgb(255 255 255 / 14%);
  color: rgb(255 255 255 / 83%);
}
.info-description {
  white-space: pre-wrap;
}
.info-status button {
  margin-left: 4px;
  padding: 1px 6px;
  background: rgb(255 255 255 / 13%);
}
.parts-list {
  background: rgb(0 0 0 / 82%);
}
.parts-list button {
  display: flex;
  width: 100%;
  justify-content: space-between;
  gap: 5px;
  padding: 6px;
  font-size: 11px;
  text-align: left;
}
.parts-list button > span:first-child {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.parts-list .active {
  background: rgb(255 255 255 / 18%);
}
.part-duration {
  flex-shrink: 0;
  font-size: 10px;
}
.player-message {
  position: absolute;
  z-index: 2;
  right: 0;
  bottom: 28px;
  left: 0;
  overflow: hidden;
  margin: 0;
  padding: 2px 4px;
  background: rgb(0 0 0 / 65%);
  color: #fff;
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.player-controls {
  position: absolute;
  z-index: 2;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  height: 26px;
  align-items: center;
  gap: 2px;
  padding: 0 3px;
}
.player-controls button {
  width: 23px;
  height: 23px;
}
input[type='range'] {
  width: 0;
  min-width: 24px;
  height: 18px;
  flex: 1;
  margin: 0 3px;
  accent-color: var(--panel-ink);
  cursor: pointer;
}
.time {
  flex-shrink: 0;
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
