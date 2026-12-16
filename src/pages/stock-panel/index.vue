<script setup lang="ts">
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebviewWindow, WebviewWindow } from '@tauri-apps/api/webviewWindow'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { StockPanelCloseReason } from '@/composables/useStockPanel'
import type { IntradayPoint, StockKline, StockQuote, TrendSeries } from '@/market/marketService'
import type { Alert } from '@/market/monitor'
import type { MarketSettingsSnapshot } from '@/stores/market'
import type { StockPanelSettings } from '@/stores/watchlist'

import MonitorStar from '@/components/MonitorStar.vue'
import PriceTargets from '@/components/PriceTargets.vue'
import { useMonitor } from '@/composables/useMonitor'
import { positionStockPanelNearPet } from '@/composables/useStockPanel'
import { useTauriListen } from '@/composables/useTauriListen'
import { LISTEN_KEY, WINDOW_LABEL } from '@/constants'
import { fetchDailyKlines, fetchQuotes, fetchTrendSeries } from '@/market/marketService'
import { exchangeStamp, priceText } from '@/market/monitor'
import { priceDigits, trendAxis, trendQuote } from '@/market/trendAxis'
import { barAt, dailyBars, detailVolume, SESSION_MINUTES, sessionMinuteOffset, trendBars, VolumeBaselines, volumeSummary } from '@/market/volume'
import { hidePanelWithRetention, hideWindow, showWindow } from '@/plugins/window'
import { installPanelRecovery, logWindowError, recoveringPanel } from '@/plugins/windowRecovery'
import { useMarketStore } from '@/stores/market'
import { useWatchlistStore } from '@/stores/watchlist'
import { resolvePanelTheme } from '@/utils/panelColors'
import { fitPanelSize, panelScreen, rememberPanelResize } from '@/utils/panelWindow'
import { isMac } from '@/utils/platform'
import { ensureWindowOnScreen, windowPositionQueue } from '@/utils/windowPlacement'

import FunPanel from './FunPanel.vue'
import MonitorPanel from './MonitorPanel.vue'
import NewsPanel from './NewsPanel.vue'
import '@/assets/css/widgetTheme.css'

const { locale, t } = useI18n()

const appWindow = getCurrentWebviewWindow()
const marketStore = useMarketStore()
const watchlistStore = useWatchlistStore()
const palette = computed(() => resolvePanelTheme(watchlistStore.panel))
const quotes = ref<StockQuote[]>([])
const loading = ref(false)
const errorMessage = ref('')
const groupStrip = ref<HTMLElement>()
const activeGroupId = ref('')
const isDimmed = ref(false)
const pinMode = ref<PinMode>('normal')
const isPinned = computed(() => pinMode.value !== 'normal')
const isOpaque = computed(() => pinMode.value === 'pinned-opaque')
const pinButtonLabel = computed(() => {
  if (pinMode.value === 'normal') return t('panelText.panel.plainPin')
  if (pinMode.value === 'pinned') return t('panelText.panel.dimmedPin')
  return t('panelText.panel.opaquePin')
})
const selectedQuote = ref<StockQuote>()
const detailMode = ref<DetailMode>('intraday')
const detailLoading = ref(false)
const intradaySeries = ref<TrendSeries>()
const trendSeries = ref<TrendSeries>()
const volumeBaselines = new VolumeBaselines()
let nextHistoryRetry = 0
const dailyKlines = ref<StockKline[]>([])
const chartHover = ref<ChartHoverState>()
const volumeChart = ref<SVGSVGElement>()
const volumeX = ref<number>()
const intradayError = ref('')
const trendError = ref('')
const klineError = ref('')
const panelMode = ref<'market' | 'monitor' | 'news' | 'fun'>('market')
const showingDetail = computed(() => !!selectedQuote.value && (panelMode.value === 'market' || panelMode.value === 'monitor'))
/** 摸鱼面板对外只暴露一个 refresh，工具栏的刷新键复用它。 */
const funPanelRef = ref<{ refresh: () => void, pause: () => void } | null>(null)
const newsLoading = ref(false)
const detailNews = ref(false)
const newsPanel = ref<InstanceType<typeof NewsPanel>>()
const showingNews = computed(() => panelMode.value === 'news' || detailNews.value)
const newsRefreshToken = ref(0)
const refreshing = computed(() => showingNews.value ? newsLoading.value : loading.value || detailLoading.value)
const refreshLabel = computed(() => {
  if (showingNews.value) return t('panelText.panel.refreshNews')
  if (panelMode.value === 'fun') return t('panelText.panel.refreshVideos')
  return selectedQuote.value ? t('panelText.panel.refreshDetails') : t('panelText.panel.refreshMarket')
})
let idleFadeTimer: ReturnType<typeof setTimeout> | undefined
let autoRefreshTimer: ReturnType<typeof setTimeout> | undefined
let autoRefreshToken = 0
let detailAbortController: AbortController | undefined
let detailRequestId = 0
let quoteRequestId = 0
let dragPointerStart: { id: number, x: number, y: number, toolbar: boolean } | undefined
let suppressToolbarClick = false
let groupTabsDrag: {
  pointerId: number
  startX: number
  startScrollLeft: number
  moved: boolean
  groupId?: string
} | undefined
let suppressGroupTabClick = false
let unlistenShow: (() => void) | undefined
let focusCheckTimer: ReturnType<typeof setTimeout> | undefined
let unlistenFocus: (() => void) | undefined
let unlistenClose: (() => void) | undefined
let unlistenRecovery: (() => void) | undefined
let retainedStateUntil = 0
const panelLifecycle = ref<'active' | 'reclaimed' | 'retained' | 'hidden'>('reclaimed')
const monitor = useMonitor(() => panelLifecycle.value === 'active')
const editingPrice = ref(false)
const priceButton = ref<HTMLButtonElement>()
const priceEditor = ref<HTMLElement>()
const focusAlert = ref<Alert>()
const detailStar = computed(() => monitor.byCode.get(selectedQuote.value?.code ?? ''))
const detailNewsLabel = computed(() => monitor.zh ? '个股资讯' : 'Security news')
const hiddenForPlayback = computed(() => panelLifecycle.value === 'hidden')
let dismissRevision = 0
let closeInProgress = false

function closePriceEditor() {
  editingPrice.value = false
}

watch([() => detailStar.value?.code, panelMode, panelLifecycle, detailNews], closePriceEditor)
useEventListener(document, ['pointerdown', 'focusin'], (event) => {
  if (!editingPrice.value || !(event.target instanceof Node)) return
  if (!priceButton.value?.contains(event.target) && !priceEditor.value?.contains(event.target)) closePriceEditor()
}, { capture: true })
useEventListener(window, 'blur', closePriceEditor)
watch(editingPrice, (open) => {
  if (!open) return
  clearChartHover()
  priceEditor.value?.querySelector('input')?.focus({ preventScroll: true })
}, { flush: 'post' })

const DRAG_THRESHOLD = 4
const CHART_WIDTH = 248
const CHART_HEIGHT = 74
const CHART_PADDING_X = 4
const CHART_PADDING_Y = 5
const resizeCorners = ['NorthWest', 'NorthEast', 'SouthWest', 'SouthEast'] as const
const nameTip = ref<{ text: string, left: number, top: number }>()
const nameTipElement = ref<HTMLElement>()

async function showNameTip(event: MouseEvent) {
  const label = event.currentTarget as HTMLElement
  if (label.scrollWidth <= label.clientWidth) return
  const rect = label.getBoundingClientRect()
  const left = rect.left - 2
  nameTip.value = {
    text: label.textContent ?? '',
    left,
    top: rect.top + rect.height / 2,
  }
  await nextTick()
  const tip = nameTipElement.value
  if (!tip || !nameTip.value) return
  const inset = tip.offsetHeight / 2 + 4
  nameTip.value.left = Math.max(6, Math.min(left, window.innerWidth - tip.offsetWidth - 6))
  nameTip.value.top = Math.max(inset, Math.min(nameTip.value.top, window.innerHeight - inset))
}

function hideNameTip() {
  nameTip.value = undefined
}

watch([panelLifecycle, panelMode, activeGroupId, () => selectedQuote.value?.code], hideNameTip)
useEventListener(window, ['blur', 'resize'], hideNameTip)
const MORNING_OPEN_MINUTES = 9 * 60 + 30
const MORNING_CLOSE_MINUTES = 11 * 60 + 30
const AFTERNOON_OPEN_MINUTES = 13 * 60
const AFTERNOON_CLOSE_MINUTES = 15 * 60
const MORNING_SESSION_MINUTES = MORNING_CLOSE_MINUTES - MORNING_OPEN_MINUTES
// Level-1 快照约每 3 秒一笔，详情页对齐该节奏；列表页整组扫一眼，5 秒足够。
const QUOTE_REFRESH_MS = 5_000
const DETAIL_REFRESH_MS = 3_000
const REFRESH_JITTER_RATIO = 0.1
// 收盘后多留一分钟，等最后一笔快照落地。
const SESSION_TAIL_MINUTES = 1

type PinMode = 'normal' | 'pinned' | 'pinned-opaque'
type DetailMode = 'intraday' | 'five-day' | 'day-k'
interface ChartHoverState {
  left: number
  top: number
  alignRight: boolean
  title: string
  detail: string
}
const detailTabs: readonly { mode: DetailMode, label: string }[] = [
  { mode: 'intraday', label: 'panelText.panel.intraday' },
  { mode: 'five-day', label: 'panelText.panel.fiveDay' },
  { mode: 'day-k', label: 'panelText.panel.daily' },
]

const panelGroups = computed(() => watchlistStore.panel.showStarredTab ? monitor.groupsWithStars : watchlistStore.groups)
const activeGroup = computed(() => panelGroups.value.find(group => group.id === activeGroupId.value) ?? panelGroups.value[0])
const viewingStars = computed(() => activeGroup.value?.id === watchlistStore.starredGroupId)
const emptyStarsLabel = computed(() => {
  if (monitor.notice) return monitor.notice
  if (!monitor.data && monitor.loading) return monitor.zh ? '加载中…' : 'Loading…'
  return monitor.zh ? '暂无星标' : 'No starred securities'
})

const displayQuotes = computed(() => {
  const quoteByCode = new Map(quotes.value.map(quote => [quote.code.toUpperCase(), quote]))

  return (activeGroup.value?.codes ?? []).map(code => quoteByCode.get(code) ?? createPlaceholderQuote(code))
})

const detailSeries = computed(() => detailMode.value === 'five-day'
  ? trendSeries.value
  : intradaySeries.value ?? trendSeries.value)
const detailQuote = computed(() => trendQuote(detailSeries.value, dailyKlines.value, selectedQuote.value))
const detailDigits = computed(() => priceDigits(selectedQuote.value))
const detailPoints = computed(() => {
  const points = detailSeries.value?.points ?? []

  if (detailMode.value === 'five-day') return points

  const lastDate = points.at(-1)?.date
  return lastDate ? points.filter(point => point.date === lastDate) : []
})

const volumeHistory = computed(() => detailMode.value === 'intraday'
  ? detailVolume(detailSeries.value, trendSeries.value, volumeBaselines)
  : undefined)
const volumeStats = computed(() => volumeSummary(volumeHistory.value, monitor.zh))
const detailChart = computed(() => buildTrendChart(detailPoints.value, detailMode.value))
const klineChart = computed(() => buildKlineChart(dailyKlines.value))
const activeChart = computed(() => detailMode.value === 'day-k' ? klineChart.value : detailChart.value)
const volumeHover = computed(() => {
  const chart = activeChart.value
  if (!chart || volumeX.value === undefined) return
  const bar = barAt(chart.bars, volumeX.value)
  if (!bar) return
  const key = detailMode.value === 'five-day' ? 'panelText.panel.fiveMinuteVolume' : 'panelText.panel.volumeValue'
  return {
    bar,
    x: bar.priceX / CHART_WIDTH * 100,
    y: chart.toY(bar.close) / CHART_HEIGHT * 100,
    label: t(key, { lots: bar.volume.toLocaleString('en-US') }),
    typical: bar.typicalLots?.toLocaleString('en-US'),
    stamp: bar.time ? `${formatChartDate(bar.date)} ${bar.time}` : bar.date,
  }
})
const detailError = computed(() => {
  if (detailMode.value === 'day-k') return klineError.value
  return detailMode.value === 'intraday' ? intradayError.value : trendError.value
})
const detailReady = computed(() => detailMode.value === 'day-k'
  ? dailyKlines.value.length > 0
  : detailMode.value === 'intraday'
    ? Boolean(intradaySeries.value?.points.length || trendSeries.value?.points.length)
    : Boolean(trendSeries.value?.points.length))
const detailTabLabel = computed(() => {
  if (detailMode.value === 'intraday') return t('panelText.panel.intraday')
  if (detailMode.value === 'five-day') return t('panelText.panel.fiveDay')
  return t('panelText.panel.daily')
})
const detailProvider = computed(() => {
  if (detailMode.value === 'day-k') return dailyKlines.value.at(-1)?.source
  return detailSeries.value?.source
})
const detailSourceLabel = computed(() => {
  if (detailMode.value === 'day-k' && detailProvider.value === 'tencent' && dailyKlines.value.at(-1)?.adjust === 'none') {
    return t('panelText.panel.sourceTencentUnadjusted')
  }
  return detailProvider.value === 'fqkline'
    ? 'fqkline'
    : detailProvider.value === 'tencent'
      ? t('panelText.panel.sourceTencent')
      : detailProvider.value === 'eastmoney'
        ? t('panelText.panel.sourceEastMoney')
        : detailProvider.value === 'sina' ? t('panelText.panel.sourceSina') : ''
})
const detailSourceTitle = computed(() => t('panelText.panel.source', { source: detailSourceLabel.value }))

function selectFirstGroup() {
  activeGroupId.value = panelGroups.value[0]?.id ?? ''
  if (groupStrip.value) groupStrip.value.scrollLeft = 0
}

watch([() => watchlistStore.scope, panelGroups], ([scope, groups], previous) => {
  const [oldScope, oldGroups] = previous
  const followingFirst = activeGroupId.value === oldGroups?.[0]?.id && !selectedQuote.value && !hiddenForPlayback.value
  if (scope === oldScope && groups.some(group => group.id === activeGroupId.value) && !followingFirst) return
  if (activeGroupId.value === groups[0]?.id) return
  selectFirstGroup()
  if (oldGroups && panelLifecycle.value === 'active') void refreshIfVisible()
}, { immediate: true })

watch(activeGroupId, resetIdleFade)
watch(() => monitor.stars.map(s => s.code).join(','), () => {
  if (viewingStars.value) void refreshIfVisible()
})
watch(() => [
  watchlistStore.panel.fadeDelaySeconds,
  watchlistStore.panel.dimmedOpacity,
], resetIdleFade)

function handleShowRequest(payload: string) {
  if (payload !== WINDOW_LABEL.STOCK_PANEL) return

  const wasDeliberatelyHidden = hiddenForPlayback.value
  if (recoveringPanel.value && !wasDeliberatelyHidden) return
  void windowPositionQueue(async () => {
    if (recoveringPanel.value && !wasDeliberatelyHidden) return
    if (wasDeliberatelyHidden && !hiddenForPlayback.value) return
    if (hiddenForPlayback.value) {
      // Native code shows the same window only before its deadline. A late
      // notification from before the hide must not reveal a hidden session.
      if (!await appWindow.isVisible()) return
      await fitRetainedPanel()
      panelLifecycle.value = 'active'
      resetIdleFade()
      startAutoRefresh()
      scheduleFocusCheck()
      return
    }
    if (panelLifecycle.value === 'active') return
    const restoreState = panelLifecycle.value === 'retained'
      && watchlistStore.panel.stateRetentionSeconds > 0
      && Date.now() <= retainedStateUntil
    retainedStateUntil = 0
    if (!restoreState) {
      setPanelMode('market')
      closeDetail()
      await positionStockPanelNearPet().catch(error => logWindowError('position panel near pet', error))
    } else {
      await fitRetainedPanel()
    }
    // A fresh list starts with the first visible tab. Restoring a hidden
    // window or a retained detail, news or video page keeps its context.
    if (panelMode.value === 'market' && !selectedQuote.value) selectFirstGroup()
    setPinMode('normal')
    await showWindow()
    panelLifecycle.value = 'active'
    resetIdleFade()
    void refreshQuotes()
    startAutoRefresh()
    scheduleFocusCheck()
  }).catch(error => logWindowError('open stock panel', error))
}

// AppKit also reports movement over the visible panel while another app has focus.
useTauriListen('stock-panel-pointer-activity', () => {
  if (panelLifecycle.value === 'active' && !closeInProgress) resetIdleFade()
})

useTauriListen('stock-panel-dismiss-unpinned', dismissUnpinnedPanel)

useTauriListen<StockPanelCloseReason>(LISTEN_KEY.CLOSE_STOCK_PANEL, ({ payload }) => {
  if (payload === 'boss') {
    funPanelRef.value?.pause()
    void appWindow.emitTo(WINDOW_LABEL.STOCK_PANEL, 'stock-panel-playback-stopped')
  } else if (payload === 'blur') {
    scheduleFocusCheck()
  } else if (payload === 'pet-click') {
    dismissUnpinnedPanel()
  } else {
    void closePanel(payload === 'retain')
  }
})

watch(() => JSON.stringify([watchlistStore.scope, watchlistStore.groups]), () => {
  quoteRequestId += 1
  loading.value = false
  closeDetail()
  quotes.value = []
  errorMessage.value = ''
  resetIdleFade()
  void refreshIfVisible()
})

useTauriListen<StockPanelSettings>(LISTEN_KEY.STOCK_PANEL_SETTINGS_CHANGED, ({ payload }) => {
  watchlistStore.updatePanelSettings(payload)
  resetIdleFade()
})

useTauriListen<MarketSettingsSnapshot>(LISTEN_KEY.MARKET_SETTINGS_CHANGED, ({ payload }) => {
  volumeBaselines.clear()
  marketStore.replaceFromEvent(payload)
  closeDetail()
  quotes.value = []
  errorMessage.value = ''
  void refreshIfVisible()
})

useEventListener(window, 'resize', () => {
  rememberPanelResize({ width: window.innerWidth, height: window.innerHeight }, window.devicePixelRatio)
})

useEventListener('keydown', (event) => {
  resetIdleFade()

  if (event.key !== 'Escape') return

  event.preventDefault()
  if (editingPrice.value) {
    editingPrice.value = false
    priceButton.value?.focus({ preventScroll: true })
    return
  }
  void closePanel(false)
})

function canDismissUnpinnedPanel() {
  return panelLifecycle.value === 'active'
    && !isPinned.value && !recoveringPanel.value && !closeInProgress
}

function dismissUnpinnedPanel() {
  const revision = dismissRevision
  void windowPositionQueue(async () => {
    if (revision === dismissRevision && canDismissUnpinnedPanel()) await performClosePanel(true)
  }).catch(error => logWindowError('dismiss unpinned stock panel', error))
}

// Recheck focus after reveal and blur on platforms that use it for dismissal.
function scheduleFocusCheck() {
  // On macOS the nonactivating pet and floating panel can both lack key
  // status during a click. AppKit reports outside input separately.
  if (isMac) return
  clearTimeout(focusCheckTimer)
  const revision = ++dismissRevision
  const eligible = () => revision === dismissRevision && canDismissUnpinnedPanel()

  if (!eligible()) return
  focusCheckTimer = setTimeout(() => {
    void windowPositionQueue(async () => {
      if (!eligible()) return
      const main = await WebviewWindow.getByLabel(WINDOW_LABEL.MAIN)
      const [visible, mainFocused, panelFocused] = await Promise.all([
        appWindow.isVisible(),
        main?.isFocused() ?? false,
        appWindow.isFocused(),
      ])
      if (eligible() && visible && !mainFocused && !panelFocused) await performClosePanel(true)
    }).catch(error => logWindowError('check panel focus', error))
  }, 80)
}

onMounted(async () => {
  if (!isMac) {
    unlistenFocus = await appWindow.onFocusChanged(({ payload: focused }) => {
      if (focused) {
        dismissRevision += 1
        clearTimeout(focusCheckTimer)
      } else {
        scheduleFocusCheck()
      }
    })
  }
  unlistenClose = await appWindow.onCloseRequested(() => {
    void closePanel(false)
  })
  unlistenShow = await listen<string>(LISTEN_KEY.SHOW_WINDOW, ({ payload }) => handleShowRequest(payload))
  unlistenRecovery = await installPanelRecovery()
  await showWindow(WINDOW_LABEL.STOCK_PANEL)
  resetIdleFade()

  if (await appWindow.isVisible()) {
    void refreshQuotes()
    startAutoRefresh()
  }
})

onUnmounted(() => {
  dismissRevision += 1
  clearTimeout(focusCheckTimer)
  unlistenShow?.()
  clearTimeout(idleFadeTimer)
  stopAutoRefresh()
  detailAbortController?.abort()
  unlistenFocus?.()
  unlistenClose?.()
  unlistenRecovery?.()
})

// 列表页与详情页节奏不同，切换后立即按新节奏重排下一次刷新。
watch([selectedQuote, panelMode], () => {
  if (autoRefreshTimer) startAutoRefresh()
})

function resetIdleFade() {
  isDimmed.value = false
  clearTimeout(idleFadeTimer)
  idleFadeTimer = undefined
  if (isOpaque.value || closeInProgress || panelLifecycle.value !== 'active') return

  idleFadeTimer = setTimeout(() => {
    isDimmed.value = true
  }, watchlistStore.panel.fadeDelaySeconds * 1000)
}

/**
 * Auto refresh only runs while the panel is on screen, and only for what the
 * user is actually looking at: the open group's quotes, or the open stock's
 * detail — never both. A closed panel polls nothing.
 */
function startAutoRefresh() {
  stopAutoRefresh()
  scheduleAutoRefresh(autoRefreshToken)
}

function stopAutoRefresh() {
  autoRefreshToken += 1
  clearTimeout(autoRefreshTimer)
  autoRefreshTimer = undefined
}

function scheduleAutoRefresh(token: number) {
  const interval = selectedQuote.value ? DETAIL_REFRESH_MS : QUOTE_REFRESH_MS
  // 抖动避免固定节拍撞上游限流窗口。
  const spread = interval * REFRESH_JITTER_RATIO
  const delay = Math.round(interval - spread + Math.random() * spread * 2)

  autoRefreshTimer = setTimeout(async () => {
    if (token !== autoRefreshToken) return

    await runAutoRefresh()

    if (token !== autoRefreshToken) return

    scheduleAutoRefresh(token)
  }, delay)
}

async function runAutoRefresh() {
  if (showingNews.value || (panelMode.value !== 'market' && !showingDetail.value) || !isTradingSession()) return
  if (!await appWindow.isVisible()) return

  const quote = selectedQuote.value

  if (!quote) {
    await refreshQuotes(true)
    return
  }

  if (!detailLoading.value) await refreshDetailInPlace(quote)
}

/**
 * Weekday session hours only. Exchange holidays are not modelled: on those
 * days the upstream simply returns an unchanged snapshot.
 */
function isTradingSession(now = new Date()) {
  const weekday = now.getDay()

  if (weekday === 0 || weekday === 6) return false

  const minutes = now.getHours() * 60 + now.getMinutes()

  return (minutes >= MORNING_OPEN_MINUTES && minutes <= MORNING_CLOSE_MINUTES + SESSION_TAIL_MINUTES)
    || (minutes >= AFTERNOON_OPEN_MINUTES && minutes <= AFTERNOON_CLOSE_MINUTES + SESSION_TAIL_MINUTES)
}

function handleDragPointerDown(event: PointerEvent, toolbar = false) {
  if (event.button !== 0 || !event.isPrimary) return

  if (toolbar) {
    suppressToolbarClick = false
    // Capture on the pressed button so an ordinary click still reaches it.
    const origin = (event.target as Element).closest('button') ?? event.currentTarget as HTMLElement
    origin.setPointerCapture(event.pointerId)
  }
  dragPointerStart = { id: event.pointerId, x: event.screenX, y: event.screenY, toolbar }
  resetIdleFade()
}

function handleDragPointerMove(event: PointerEvent) {
  if (dragPointerStart?.id !== event.pointerId || (event.buttons & 1) === 0) return

  const distance = Math.hypot(
    event.screenX - dragPointerStart.x,
    event.screenY - dragPointerStart.y,
  )

  if (distance < DRAG_THRESHOLD) return

  if (dragPointerStart.toolbar) suppressToolbarClick = true
  dragPointerStart = undefined
  void appWindow.startDragging().catch(error => logWindowError('drag stock panel', error))
}

function handleDragPointerEnd(event: PointerEvent) {
  if (dragPointerStart?.id === event.pointerId) dragPointerStart = undefined
}

function handleToolbarClick(event: MouseEvent) {
  // Native dragging can consume pointerup or click. A fresh press starts
  // clean, and keyboard/assistive activation (detail 0) always passes through.
  if (!suppressToolbarClick || event.detail === 0) return
  suppressToolbarClick = false
  event.preventDefault()
  event.stopPropagation()
}

/**
 * A silent refresh is driven by the timer, not the user: it must not show a
 * spinner, must not reset the idle fade timer (that would keep the panel awake
 * forever), and must keep the last good quotes on a transient failure.
 */
async function refreshQuotes(silent = false) {
  const requestId = ++quoteRequestId
  const activeCodes = activeGroup.value?.codes ?? []

  if (activeCodes.length === 0) {
    quotes.value = []
    loading.value = false
    errorMessage.value = ''
    return
  }

  if (!silent) {
    loading.value = true
    errorMessage.value = ''
    resetIdleFade()
  }

  try {
    const nextQuotes = await fetchQuotes(activeCodes)

    if (requestId !== quoteRequestId) return

    quotes.value = nextQuotes
    errorMessage.value = ''
  } catch (error) {
    if (requestId !== quoteRequestId || silent) return

    errorMessage.value = t('panelText.panel.requestFailed', { error: error instanceof Error ? error.message : String(error) })
  } finally {
    if (requestId === quoteRequestId && !silent) loading.value = false
  }
}

function applyHistory(series: TrendSeries) {
  volumeBaselines.remember(series)
  trendSeries.value = series
  trendError.value = ''
}

// A silent price refresh must not clear a usable chart. Only retry missing
// history after the gateway's 30-second cache, not on every quote tick.
async function refreshDetailInPlace(quote: StockQuote) {
  const requestId = detailRequestId
  const mode = detailMode.value
  const isStale = () => requestId !== detailRequestId
    || selectedQuote.value?.code !== quote.code
    || detailMode.value !== mode

  try {
    if (mode === 'day-k') {
      const klines = await fetchDailyKlines(quote.code, 30, true)

      if (isStale()) return

      dailyKlines.value = klines
      klineError.value = ''
      return
    }

    const days = mode === 'intraday' ? 1 : 5
    const series = await fetchTrendSeries(quote.code, days, undefined, true)

    if (isStale()) return

    if (days === 1) {
      intradaySeries.value = series
      intradayError.value = ''
      if (volumeHistory.value?.ratio === undefined && Date.now() >= nextHistoryRetry) {
        nextHistoryRetry = Date.now() + 30_000
        const history = await fetchTrendSeries(quote.code, 5, undefined, true)
        if (!isStale()) applyHistory(history)
      }
    } else {
      applyHistory(series)
    }
  } catch {
    // 静默刷新失败时保留上一次的曲线，不打断正在看盘的用户。
  }
}

async function refreshIfVisible() {
  if (await appWindow.isVisible()) void refreshQuotes()
}

function selectGroup(id: string) {
  if (id === activeGroupId.value) return

  closeDetail()
  activeGroupId.value = id
  resetIdleFade()
  // 新分组的代码还没有行情，不立刻拉一次的话整屏都是「等待行情」；
  // 自动刷新只在交易时段运行，收盘后光等是等不到的。
  void refreshQuotes()
  if (autoRefreshTimer) startAutoRefresh()
}

function handleGroupTabsWheel(event: WheelEvent) {
  const tabs = groupStrip.value
  if (!tabs) return
  const maxScrollLeft = tabs.scrollWidth - tabs.clientWidth
  if (maxScrollLeft <= 0) return

  const dominantDelta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
    ? event.deltaX
    : event.deltaY
  const multiplier = event.deltaMode === WheelEvent.DOM_DELTA_LINE
    ? 16
    : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? tabs.clientWidth : 1

  tabs.scrollLeft = Math.max(0, Math.min(maxScrollLeft, tabs.scrollLeft + dominantDelta * multiplier))
  event.preventDefault()
  resetIdleFade()
}

function handleGroupTabsPointerDown(event: PointerEvent) {
  if (event.button !== 0) return

  const tabs = groupStrip.value
  if (!tabs || tabs.scrollWidth <= tabs.clientWidth) return

  const groupButton = (event.target as Element).closest<HTMLButtonElement>('.group-tab')

  suppressGroupTabClick = false
  groupTabsDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startScrollLeft: tabs.scrollLeft,
    moved: false,
    groupId: groupButton?.dataset.groupId,
  }
  const nav = event.currentTarget as HTMLElement
  nav.setPointerCapture(event.pointerId)
}

function handleGroupTabsPointerMove(event: PointerEvent) {
  if (!groupTabsDrag || groupTabsDrag.pointerId !== event.pointerId) return

  const tabs = groupStrip.value
  if (!tabs) return
  const distance = event.clientX - groupTabsDrag.startX
  if (!groupTabsDrag.moved && Math.abs(distance) < DRAG_THRESHOLD) return

  groupTabsDrag.moved = true
  tabs.scrollLeft = groupTabsDrag.startScrollLeft - distance
  event.preventDefault()
  resetIdleFade()
}

function handleGroupTabsPointerEnd(event: PointerEvent) {
  if (!groupTabsDrag || groupTabsDrag.pointerId !== event.pointerId) return

  const tabs = event.currentTarget as HTMLElement
  const completedClick = event.type === 'pointerup' && !groupTabsDrag.moved && groupTabsDrag.groupId
  suppressGroupTabClick = event.type === 'pointerup'
  if (completedClick) selectGroup(completedClick)
  groupTabsDrag = undefined
  if (tabs.hasPointerCapture(event.pointerId)) tabs.releasePointerCapture(event.pointerId)
}

function handleGroupTabsClick(event: MouseEvent) {
  if (!suppressGroupTabClick) return

  suppressGroupTabClick = false
  event.preventDefault()
  event.stopPropagation()
}

function togglePinned() {
  setPinMode(pinMode.value === 'normal' ? 'pinned' : pinMode.value === 'pinned' ? 'pinned-opaque' : 'normal')
}

function setPanelMode(mode: 'market' | 'monitor' | 'news' | 'fun') {
  if (mode !== panelMode.value) closeDetail()
  panelMode.value = mode
  resetIdleFade()
}

function goBack() {
  if (detailNews.value) {
    if (!newsPanel.value?.backToResults()) detailNews.value = false
    return
  }
  closeDetail()
}

async function fitRetainedPanel() {
  try {
    await fitPanelSize(appWindow, await panelScreen(appWindow))
    await ensureWindowOnScreen(appWindow)
  } catch (error) {
    await logWindowError('fit retained panel to desktop', error)
  }
}

function startCornerResize(event: PointerEvent, corner: typeof resizeCorners[number]) {
  if (!event.isPrimary || event.button !== 0) return
  resetIdleFade()
  // On macOS an AppKit mouse monitor handles the same hit areas.
  if (!isMac) void appWindow.startResizeDragging(corner).catch(error => logWindowError('resize stock panel', error))
}

function handleRefresh() {
  if (panelMode.value === 'monitor' && !selectedQuote.value) {
    void monitor.refresh()
    return
  }
  if (panelMode.value === 'fun') {
    funPanelRef.value?.refresh()
    return
  }
  if (showingNews.value) {
    newsRefreshToken.value += 1
    return
  }
  if (selectedQuote.value) {
    reloadDetail()
    return
  }

  void refreshQuotes()
}

function hidePanel() {
  return windowPositionQueue(async () => {
    if (recoveringPanel.value || panelLifecycle.value !== 'active') return
    dismissRevision += 1
    panelLifecycle.value = 'hidden'
    resetIdleFade()
    stopAutoRefresh()
    // Deliver the prop before hiding causes WebKit's visibilitychange.
    await nextTick()
    try {
      await hidePanelWithRetention(watchlistStore.panel.hiddenRetentionMinutes)
    } catch (error) {
      if (await appWindow.isVisible().catch(() => false)) {
        panelLifecycle.value = 'active'
        resetIdleFade()
        startAutoRefresh()
      } else {
        await performClosePanel(false)
      }
      throw error
    }
  }).catch(error => logWindowError('hide stock panel', error))
}

function canClosePanel(retainState: boolean) {
  if (hiddenForPlayback.value) return !retainState
  return !recoveringPanel.value && (!retainState || panelLifecycle.value === 'active')
}

function closePanel(retainState: boolean) {
  if (!canClosePanel(retainState)) return Promise.resolve()
  return windowPositionQueue(() => performClosePanel(retainState)).catch(error => logWindowError('close stock panel', error))
}

async function performClosePanel(retainState: boolean) {
  if (closeInProgress || !canClosePanel(retainState)) return

  dismissRevision += 1
  closeInProgress = true
  clearTimeout(idleFadeTimer)
  idleFadeTimer = undefined
  funPanelRef.value?.pause()
  stopAutoRefresh()
  const retentionSeconds = watchlistStore.panel.stateRetentionSeconds
  const shouldRetain = retainState && retentionSeconds > 0

  if (!shouldRetain) closeDetail()
  setPinMode('normal')

  try {
    await hideWindow()
  } finally {
    if (shouldRetain) {
      panelLifecycle.value = 'retained'
      retainedStateUntil = Date.now() + retentionSeconds * 1000
    } else {
      panelLifecycle.value = 'reclaimed'
      retainedStateUntil = 0
    }
    closeInProgress = false
  }
}

function setPinMode(value: PinMode) {
  pinMode.value = value
  resetIdleFade()
}

function closeDetail() {
  detailNews.value = false
  editingPrice.value = false
  focusAlert.value = undefined
  detailRequestId += 1
  detailAbortController?.abort()
  detailAbortController = undefined
  selectedQuote.value = undefined
  trendSeries.value = undefined
  intradaySeries.value = undefined
  dailyKlines.value = []
  intradayError.value = ''
  trendError.value = ''
  klineError.value = ''
  clearChartHover()
  detailLoading.value = false
  detailMode.value = 'intraday'
}

function openAlert(event: Alert) {
  const star = monitor.byCode.get(event.code)
  const price = star?.price || event.price
  const prev = star?.prev || event.price / (1 + event.percent / 100)
  openDetail({ code: event.code, name: event.name, now: price, high: price, low: price, yesterday: prev, percent: price / prev - 1 })
  focusAlert.value = event
  if (exchangeStamp(event.at).slice(0, 10) !== exchangeStamp(Date.now()).slice(0, 10)) detailMode.value = 'five-day'
}

function openDetail(quote: StockQuote) {
  if (!quote.code || quote.name === '等待行情') return

  selectedQuote.value = quote
  detailMode.value = 'intraday'
  void loadDetail(quote)
}

async function loadDetail(quote: StockQuote, force = false) {
  detailRequestId += 1
  const requestId = detailRequestId
  detailAbortController?.abort()
  const controller = new AbortController()
  detailAbortController = controller
  trendSeries.value = undefined
  intradaySeries.value = undefined
  dailyKlines.value = []
  intradayError.value = ''
  trendError.value = ''
  klineError.value = ''
  clearChartHover()
  detailLoading.value = true
  resetIdleFade()

  const [intradayResult, trendResult, klineResult] = await Promise.allSettled([
    fetchTrendSeries(quote.code, 1, controller.signal, force),
    fetchTrendSeries(quote.code, 5, controller.signal, force),
    fetchDailyKlines(quote.code, 30, force),
  ])

  if (requestId !== detailRequestId || selectedQuote.value?.code !== quote.code) return

  if (intradayResult.status === 'fulfilled') intradaySeries.value = intradayResult.value
  else if (!isAbortError(intradayResult.reason)) intradayError.value = formatDetailError(intradayResult.reason)

  nextHistoryRetry = Date.now() + (trendResult.status === 'fulfilled' ? 30_000 : 0)
  if (trendResult.status === 'fulfilled') applyHistory(trendResult.value)
  else if (!isAbortError(trendResult.reason)) trendError.value = formatDetailError(trendResult.reason)

  if (klineResult.status === 'fulfilled') dailyKlines.value = klineResult.value
  else klineError.value = formatDetailError(klineResult.reason)

  detailLoading.value = false
  detailAbortController = undefined
}

function reloadDetail() {
  if (!selectedQuote.value || detailLoading.value) return

  void loadDetail(selectedQuote.value, true)
}

function selectDetailMode(mode: DetailMode) {
  detailMode.value = mode
  clearChartHover()
  resetIdleFade()
}

function handleChartPointerMove(event: PointerEvent) {
  if (editingPrice.value) return
  const chartBox = event.currentTarget

  if (!(chartBox instanceof HTMLElement)) return

  const rect = chartBox.getBoundingClientRect()
  const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left))
  const y = Math.max(0, Math.min(rect.height, event.clientY - rect.top))
  const volumeRect = volumeChart.value?.getBoundingClientRect()
  if (volumeRect && event.clientY >= volumeRect.top) {
    chartHover.value = undefined
    volumeX.value = event.clientY <= volumeRect.bottom ? x / rect.width * CHART_WIDTH : undefined
    return
  }

  volumeX.value = undefined
  const alignRight = x > rect.width * 0.68

  if (detailMode.value === 'day-k') {
    const visible = dailyKlines.value.slice(-30)
    const index = chartIndexAt(x, rect.width, visible.length, 'slot')

    if (index < 0) {
      clearChartHover()
      return
    }

    const kline = visible[index]

    if (!kline) return

    chartHover.value = {
      left: x,
      top: Math.max(3, y - 32),
      alignRight,
      title: kline.date,
      detail: t('panelText.panel.candleValues', { open: formatChartPrice(kline.open), high: formatChartPrice(kline.high), low: formatChartPrice(kline.low), close: formatChartPrice(kline.close) }),
    }
    return
  }

  const points = detailPoints.value
  const index = trendIndexAt(x, rect.width)

  if (index < 0) {
    clearChartHover()
    return
  }

  const point = points[index]

  if (!point) return

  chartHover.value = {
    left: x,
    top: Math.max(3, y - 29),
    alignRight,
    title: point.timestamp,
    detail: t('panelText.panel.priceValues', { price: formatChartPrice(point.close), average: formatChartPrice(point.average) }),
  }
}

/**
 * Map a pointer x (element pixels) to a data index in chart coordinates.
 * The SVG only draws data between CHART_PADDING_X and CHART_WIDTH -
 * CHART_PADDING_X, so positions inside the padding return -1 (no hover)
 * instead of snapping to the first/last point like a naive full-width
 * mapping would.
 */
function chartIndexAt(x: number, width: number, length: number, mode: 'nearest' | 'slot') {
  if (length <= 0 || width <= 0) return -1

  const viewX = x / width * CHART_WIDTH

  if (viewX < CHART_PADDING_X || viewX > CHART_WIDTH - CHART_PADDING_X) return -1

  const innerWidth = CHART_WIDTH - CHART_PADDING_X * 2
  const ratio = (viewX - CHART_PADDING_X) / innerWidth

  if (mode === 'slot') return Math.min(length - 1, Math.floor(ratio * length))

  return Math.max(0, Math.min(length - 1, Math.round(ratio * (length - 1))))
}

/**
 * Trend points sit on a time axis, so hover has to match against the x each
 * point was actually drawn at rather than interpolating over the index range.
 */
function trendIndexAt(x: number, width: number) {
  const pointXs = detailChart.value?.pointXs

  if (!pointXs?.length || width <= 0) return -1

  const viewX = x / width * CHART_WIDTH

  if (viewX < CHART_PADDING_X || viewX > CHART_WIDTH - CHART_PADDING_X) return -1

  let nearest = 0

  for (let index = 1; index < pointXs.length; index += 1) {
    if (Math.abs(pointXs[index]! - viewX) >= Math.abs(pointXs[nearest]! - viewX)) continue

    nearest = index
  }

  return nearest
}

function clearChartHover() {
  chartHover.value = undefined
  volumeX.value = undefined
}

function createPlaceholderQuote(code: string): StockQuote {
  return { code, name: '等待行情', now: 0, low: 0, high: 0, percent: 0, yesterday: 0 }
}

function formatPrice(value: number) {
  return Number.isFinite(value) && value > 0 ? value.toFixed(2) : '--'
}

function formatChartPrice(value: number) {
  return Number.isFinite(value) && value > 0 ? value.toFixed(detailDigits.value) : '--'
}

function formatChartDate(value: string) {
  const normalized = /^\d{8}$/.test(value)
    ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`
    : value
  const [, month = '', day = ''] = normalized.split('-')
  return month && day ? `${month}-${day}` : value
}

function formatPercent(value: number, showPlus = true) {
  if (!Number.isFinite(value)) return '--'

  const percent = value * 100
  return `${showPlus && percent >= 0 ? '+' : ''}${percent.toFixed(2)}%`
}

function quoteClass(percent = 0) {
  if (percent > 0) return 'up'
  if (percent < 0) return 'down'
  return 'flat'
}

function formatDetailError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)

  if (/failed to fetch|fetch failed|socket|连接/i.test(message)) {
    return t('panelText.panel.networkError')
  }

  return message || t('panelText.panel.loadError')
}

function isAbortError(error: unknown) {
  return (error instanceof DOMException || error instanceof Error) && error.name === 'AbortError'
}

/**
 * The x axis is a clock, not a list of samples. Positioning by array index
 * would stretch a partial session across the full width, so a chart opened at
 * 14:18 would draw a line all the way to the 15:00 edge.
 */
function buildTrendChart(points: IntradayPoint[], mode: DetailMode) {
  const axis = trendAxis(points, dailyKlines.value, detailQuote.value.yesterday, detailDigits.value)
  if (!axis) return undefined

  const innerWidth = CHART_WIDTH - CHART_PADDING_X * 2
  const innerHeight = CHART_HEIGHT - CHART_PADDING_Y * 2
  const dates = [...new Set(points.map(point => point.date))]
  const dayIndexByDate = new Map(dates.map((date, index) => [date, index]))
  const totalMinutes = Math.max(dates.length, 1) * SESSION_MINUTES
  const minuteToX = (dayIndex: number, offset: number) =>
    CHART_PADDING_X + (dayIndex * SESSION_MINUTES + offset) / totalMinutes * innerWidth
  const toX = (point: IntradayPoint) =>
    minuteToX(dayIndexByDate.get(point.date) ?? 0, sessionMinuteOffset(point.time))
  const toY = (value: number) => CHART_PADDING_Y + axis.position(value) * innerHeight
  const pointXs = points.map(toX)
  const marks = new Map(points.map((point, i) => [`${point.date} ${point.time.slice(0, 5)}`, i]))
  const markers = monitor.events.flatMap((event) => {
    if (event.code !== selectedQuote.value?.code) return []
    const index = marks.get(exchangeStamp(event.at))
    if (index === undefined) return []
    return [{ id: event.id, x: pointXs[index]!, y: toY(points[index]!.close), active: event.id === focusAlert.value?.id }]
  })
  const buildPath = (selector: (point: IntradayPoint) => number) => {
    const path = points
      .map((point, index) => `${index === 0 ? 'M' : 'L'} ${pointXs[index]!.toFixed(2)} ${toY(selector(point)).toFixed(2)}`)
      .join(' ')
    return points.length === 1 ? `${path} l 0 0` : path
  }

  const dividerX = minuteToX(0, MORNING_SESSION_MINUTES)
  const dividers = mode === 'intraday' ? [dividerX] : dates.slice(1).map((_, i) => minuteToX(i + 1, 0))
  const timeLabels = mode === 'intraday'
    ? [
        { label: '09:30', x: CHART_PADDING_X, align: 'left' },
        { label: '11:30', x: Math.max(CHART_PADDING_X, dividerX - 2), align: 'right' },
        { label: '13:00', x: Math.min(CHART_WIDTH - CHART_PADDING_X, dividerX + 2), align: 'left' },
        { label: '15:00', x: CHART_WIDTH - CHART_PADDING_X, align: 'right' },
      ] as const
    : []

  const bars = trendBars(points, mode === 'five-day', detailQuote.value.yesterday || 0, pointXs, innerWidth / totalMinutes, volumeHistory.value?.reference)
  return {
    markers,
    closePath: buildPath(point => point.close),
    averagePath: buildPath(point => point.average),
    ticks: axis.ticks,
    firstDate: points[0]?.date ?? '',
    lastDate: points.at(-1)?.date ?? '',
    pointXs,
    dividers,
    toY,
    bars,
    timeLabels,
  }
}

function buildKlineChart(klines: StockKline[]) {
  const visible = klines.slice(-30)
  if (visible.length === 0) return undefined

  const values = visible.flatMap(kline => [kline.high, kline.low]).filter(Number.isFinite)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || Math.max(Math.abs(max) * 0.01, 0.01)
  const innerWidth = CHART_WIDTH - CHART_PADDING_X * 2
  const innerHeight = CHART_HEIGHT - CHART_PADDING_Y * 2
  const slotWidth = innerWidth / visible.length
  const centers = visible.map((_, i) => CHART_PADDING_X + slotWidth * (i + 0.5))
  const candleWidth = Math.max(2, Math.min(7, slotWidth * 0.58))
  const toY = (value: number) => CHART_PADDING_Y + (max - value) / range * innerHeight

  return {
    min,
    max,
    firstDate: visible[0]?.date ?? '',
    lastDate: visible.at(-1)?.date ?? '',
    dividers: [],
    markers: [],
    toY,
    bars: dailyBars(visible, centers, slotWidth, candleWidth),
    candles: visible.map((kline, index) => {
      const center = centers[index]!
      const open = toY(kline.open)
      const close = toY(kline.close)

      return {
        key: kline.date,
        x: center,
        bodyX: center - candleWidth / 2,
        bodyY: Math.min(open, close),
        bodyHeight: Math.max(1, Math.abs(close - open)),
        highY: toY(kline.high),
        lowY: toY(kline.low),
        width: candleWidth,
        rising: kline.close >= kline.open,
      }
    }),
  }
}
</script>

<template>
  <main
    class="stock-panel widget-theme"
    :class="{ 'is-dimmed': isDimmed, 'is-opaque': isOpaque }"
    :data-theme="palette.preset"
    :style="{
      ...palette.style,
      '--dimmed-background-opacity': watchlistStore.panel.dimmedOpacity * 0.97 / 100,
      '--dimmed-opacity': watchlistStore.panel.dimmedOpacity / 100,
    }"
    @pointerdown="resetIdleFade"
    @pointerdown.capture="hideNameTip"
    @pointerenter="resetIdleFade"
    @pointermove.capture.passive="resetIdleFade"
    @scroll.capture="hideNameTip"
    @wheel.passive="resetIdleFade"
  >
    <nav
      :aria-label="t('panelText.panel.tabs')"
      class="mode-tabs"
      :class="{ 'detail-toolbar': showingDetail }"
      @click.capture="handleToolbarClick"
      @lostpointercapture="handleDragPointerEnd"
      @pointercancel="handleDragPointerEnd"
      @pointerdown="handleDragPointerDown($event, true)"
      @pointermove="handleDragPointerMove"
      @pointerup="handleDragPointerEnd"
    >
      <template v-if="showingDetail && selectedQuote">
        <div
          class="detail-title"
          :class="{ 'showing-name': nameTip }"
        >
          <button
            :aria-label="t('panelText.news.back')"
            class="detail-back"
            type="button"
            @click.stop="goBack"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
            >
              <path d="m15 6-6 6 6 6" />
            </svg>
          </button>
          <button
            v-if="monitor.data && watchlistStore.codes.includes(selectedQuote.code)"
            :aria-label="monitor.zh ? '星标盯盘' : 'Star for alerts'"
            :aria-pressed="!!detailStar"
            class="monitor-action star"
            :disabled="monitor.busy"
            type="button"
            @click.stop="monitor.toggleStar(selectedQuote.code)"
          >
            <MonitorStar />
          </button>
          <strong
            @mouseenter="showNameTip"
            @mouseleave="hideNameTip"
          >{{ selectedQuote.name }}</strong>
          <span>{{ selectedQuote.code }}</span>
        </div>
        <button
          :aria-label="detailNewsLabel"
          :aria-pressed="detailNews"
          class="toolbar-action security-news"
          :class="{ active: detailNews }"
          :title="detailNewsLabel"
          type="button"
          @click.stop="detailNews = !detailNews"
        >
          <svg
            aria-hidden="true"
            class="toolbar-icon"
            fill="none"
            stroke="currentColor"
            stroke-linecap="round"
            viewBox="0 0 12 12"
          >
            <rect
              height="9"
              rx="1.25"
              width="9"
              x="1.5"
              y="1.5"
            />
            <path d="M3.5 4.5h5M3.5 7.5h3" />
          </svg>
        </button>
      </template>
      <template v-else>
        <button
          :class="{ active: panelMode === 'market' }"
          type="button"
          @click.stop="setPanelMode('market')"
        >
          {{ t('panelText.panel.market') }}
        </button>
        <button
          :class="{ active: panelMode === 'monitor', unread: monitor.unread }"
          type="button"
          @click.stop="setPanelMode('monitor')"
        >
          {{ monitor.zh ? '盯盘' : 'Alerts' }}
        </button>
        <button
          :class="{ active: panelMode === 'news' }"
          type="button"
          @click.stop="setPanelMode('news')"
        >
          {{ t('panelText.panel.news') }}
        </button>
        <button
          :class="{ active: panelMode === 'fun' }"
          type="button"
          @click.stop="setPanelMode('fun')"
        >
          {{ t('panelText.panel.videos') }}
        </button>
      </template>
      <button
        :aria-label="pinButtonLabel"
        :aria-pressed="isPinned"
        class="toolbar-action pin-button"
        :class="{ active: isPinned }"
        :title="pinButtonLabel"
        type="button"
        @click.stop="togglePinned"
      >
        <span
          aria-hidden="true"
          class="toolbar-icon"
          :class="isOpaque ? 'i-lucide-lock-keyhole' : 'i-lucide-pin'"
        />
      </button>
      <button
        :aria-busy="refreshing"
        :aria-label="refreshLabel"
        class="toolbar-action refresh-button"
        :disabled="refreshing"
        :title="refreshLabel"
        type="button"
        @click.stop="handleRefresh"
      >
        <span
          aria-hidden="true"
          class="toolbar-icon i-lucide-rotate-cw"
        />
      </button>
      <button
        :aria-label="t('panelText.panel.hide')"
        class="toolbar-action hide-button"
        :title="t('panelText.panel.hide')"
        type="button"
        @click.stop="hidePanel"
      >
        <span
          aria-hidden="true"
          class="toolbar-icon i-lucide-eye-off"
        />
      </button>
    </nav>

    <header
      v-if="panelMode === 'market'"
      v-show="!selectedQuote"
      class="panel-bar"
      data-tauri-drag-region
      @pointercancel="handleDragPointerEnd"
      @pointerdown="handleDragPointerDown"
      @pointermove="handleDragPointerMove"
      @pointerup="handleDragPointerEnd"
    >
      <nav
        :aria-label="t('panelText.panel.watchlist')"
        class="group-tabs"
        role="tablist"
        @click.capture="handleGroupTabsClick"
        @pointercancel.stop="handleGroupTabsPointerEnd"
        @pointerdown.stop="handleGroupTabsPointerDown"
        @pointermove.stop="handleGroupTabsPointerMove"
        @pointerup.stop="handleGroupTabsPointerEnd"
        @wheel.stop="handleGroupTabsWheel"
      >
        <div
          ref="groupStrip"
          class="group-strip"
        >
          <button
            v-for="group in panelGroups"
            :key="group.id"
            :aria-label="group.name"
            :aria-selected="activeGroup?.id === group.id"
            class="group-tab"
            :class="{ 'active': activeGroup?.id === group.id, 'starred-tab': group.id === watchlistStore.starredGroupId }"
            :data-group-id="group.id"
            role="tab"
            type="button"
            @click.stop="selectGroup(group.id)"
          >
            <MonitorStar v-if="group.id === watchlistStore.starredGroupId" />
            <template v-else>
              {{ group.name }}
            </template>
          </button>
        </div>
      </nav>
    </header>

    <MonitorPanel
      v-if="panelMode === 'monitor'"
      v-show="!selectedQuote"
      :key="watchlistStore.scope"
      :active="panelLifecycle === 'active' && !selectedQuote"
      :monitor="monitor"
      @detail="openAlert"
    />
    <section
      v-if="showingNews"
      class="news-view"
    >
      <div
        v-if="detailNews && monitor.notice && monitor.data"
        class="detail-notice"
        role="status"
      >
        {{ monitor.notice }}
      </div>
      <NewsPanel
        :key="watchlistStore.scope"
        ref="newsPanel"
        :active-group-id="activeGroupId"
        :quotes="quotes"
        :refresh-token="newsRefreshToken"
        :security="detailNews && selectedQuote ? { code: selectedQuote.code, name: selectedQuote.name } : undefined"
        @activity="resetIdleFade"
        @group-change="selectGroup"
        @loading="newsLoading = $event"
      />
    </section>

    <section
      v-else-if="panelMode === 'fun'"
      class="fun-view"
    >
      <FunPanel
        ref="funPanelRef"
        :hidden-for-playback="hiddenForPlayback"
      />
    </section>

    <section
      v-else-if="selectedQuote"
      class="detail-view"
      @click.stop
      @pointerdown="resetIdleFade"
      @pointerenter="resetIdleFade"
      @wheel.passive="resetIdleFade"
    >
      <div
        class="detail-summary"
        :lang="locale"
      >
        <div class="detail-price">
          <strong>{{ formatChartPrice(detailQuote.price) }}</strong>
          <span
            class="detail-change"
            :class="quoteClass(detailQuote.percent)"
          >{{ formatPercent(detailQuote.percent) }}</span>
        </div>
        <button
          v-if="detailStar"
          ref="priceButton"
          :aria-controls="editingPrice ? 'price-editor' : undefined"
          :aria-expanded="editingPrice"
          :aria-label="monitor.zh ? '到价提醒' : 'Price alerts'"
          class="monitor-action bell"
          type="button"
          @click="editingPrice = !editingPrice"
        >
          <i class="i-lucide:bell" />
          <span v-if="detailStar.targets.length">{{ detailStar.targets.length }}</span>
        </button>
        <span
          v-if="detailSourceLabel && !editingPrice"
          class="detail-source"
          :title="detailSourceTitle"
        >{{ detailSourceLabel }}</span>
        <div
          v-if="editingPrice && detailStar"
          id="price-editor"
          ref="priceEditor"
          class="price-editor"
        >
          <PriceTargets
            :key="detailStar.code"
            :code="detailStar.code"
            compact
            :monitor="monitor"
          />
        </div>
        <nav
          v-else
          :aria-label="t('panelText.panel.chartPeriod')"
          class="detail-tabs detail-segment"
          role="tablist"
        >
          <button
            v-for="tab in detailTabs"
            :key="tab.mode"
            :aria-selected="detailMode === tab.mode"
            class="detail-tab"
            :class="{ active: detailMode === tab.mode }"
            role="tab"
            type="button"
            @click.stop="selectDetailMode(tab.mode)"
          >
            {{ t(tab.label) }}
          </button>
        </nav>
        <div
          v-if="monitor.notice && monitor.data"
          class="detail-notice"
          role="status"
        >
          {{ monitor.notice }}
        </div>
      </div>
      <div
        v-if="detailLoading && !detailReady"
        class="detail-status"
      >
        {{ t('panelText.panel.loadingDetails') }}
      </div>
      <div
        v-else-if="detailError && !detailReady"
        class="detail-status error"
      >
        {{ detailError }}
        <button
          type="button"
          @click.stop="reloadDetail"
          @pointerdown.stop
        >
          {{ t('panelText.common.retry') }}
        </button>
      </div>
      <div
        v-else-if="activeChart"
        class="chart-box"
        :class="{ 'has-volume-stats': volumeStats.length }"
        @pointerleave="clearChartHover"
        @pointermove="handleChartPointerMove"
      >
        <svg
          v-if="detailMode !== 'day-k' && detailChart"
          :aria-label="t('panelText.panel.intradayChart')"
          class="price-chart"
          :class="quoteClass(detailQuote.percent)"
          preserveAspectRatio="none"
          role="img"
          :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`"
        >
          <line
            v-for="divider in detailChart.dividers"
            :key="divider"
            class="chart-session-divider"
            :x1="divider"
            :x2="divider"
            :y1="CHART_PADDING_Y"
            :y2="CHART_HEIGHT - CHART_PADDING_Y"
          />
          <path
            class="average-line"
            :d="detailChart.averagePath"
          />
          <path
            class="close-line"
            :d="detailChart.closePath"
          />
        </svg>
        <svg
          v-else-if="klineChart"
          :aria-label="t('panelText.panel.dailyChart')"
          class="price-chart"
          preserveAspectRatio="none"
          role="img"
          :viewBox="`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`"
        >
          <line
            class="chart-grid"
            :x1="CHART_PADDING_X"
            :x2="CHART_WIDTH - CHART_PADDING_X"
            :y1="CHART_HEIGHT / 2"
            :y2="CHART_HEIGHT / 2"
          />
          <g
            v-for="candle in klineChart.candles"
            :key="candle.key"
          >
            <line
              class="candle-wick"
              :class="{ rising: candle.rising }"
              :x1="candle.x"
              :x2="candle.x"
              :y1="candle.highY"
              :y2="candle.lowY"
            />
            <rect
              class="candle-body"
              :class="{ rising: candle.rising }"
              :height="candle.bodyHeight"
              :width="candle.width"
              :x="candle.bodyX"
              :y="candle.bodyY"
            />
          </g>
        </svg>
        <div
          v-if="volumeStats.length"
          class="volume-stats"
          @pointerenter="clearChartHover"
          @pointermove.stop
        >
          <span
            v-for="stat in volumeStats"
            :key="stat.label"
          >
            {{ stat.label }} <b>{{ stat.value }}</b>
          </span>
        </div>
        <svg
          ref="volumeChart"
          :aria-label="t('panelText.panel.volumeChart')"
          class="volume-chart"
          preserveAspectRatio="none"
          role="img"
          :viewBox="`0 0 ${CHART_WIDTH} 100`"
        >
          <line
            v-for="divider in activeChart.dividers"
            :key="divider"
            class="chart-session-divider"
            :x1="divider"
            :x2="divider"
            y1="2"
            y2="100"
          />
          <g opacity=".69">
            <rect
              v-for="bar in activeChart.bars"
              :key="bar.x"
              :class="bar.direction"
              :height="bar.height"
              :width="bar.width"
              :x="bar.x - bar.width / 2"
              :y="100 - bar.height"
            />
          </g>
          <rect
            v-if="volumeHover"
            class="volume-highlight"
            :height="volumeHover.bar.height"
            :width="volumeHover.bar.width"
            :x="volumeHover.bar.x - volumeHover.bar.width / 2"
            :y="100 - volumeHover.bar.height"
          />
        </svg>
        <div
          v-if="volumeHover"
          class="volume-guide"
          :style="{ left: `${volumeHover.x}%` }"
        />
        <div class="chart-marks">
          <i
            v-for="mark in activeChart.markers"
            :key="mark.id"
            :class="{ active: mark.active }"
            :style="{ left: `${mark.x / CHART_WIDTH * 100}%`, top: `${mark.y / CHART_HEIGHT * 100}%` }"
          />
          <i
            v-if="volumeHover"
            :style="{ left: `${volumeHover.x}%`, top: `${volumeHover.y}%` }"
          />
        </div>
        <div
          v-if="detailMode === 'day-k' && klineChart"
          class="chart-labels"
        >
          <span>{{ formatChartPrice(klineChart.max) }}</span>
          <span>{{ formatChartPrice(klineChart.min) }}</span>
        </div>
        <div
          v-else-if="detailChart"
          class="trend-scale"
        >
          <div
            v-for="tick in detailChart.ticks"
            :key="tick.price"
            class="trend-tick"
            :class="quoteClass(tick.percent)"
          >
            <span>{{ formatChartPrice(tick.price) }}</span>
            <i
              v-if="tick.percent === 0"
              aria-hidden="true"
              class="chart-reference"
            />
            <span v-else-if="tick.percent !== undefined">{{ formatPercent(tick.percent, false) }}</span>
          </div>
        </div>
        <span
          v-if="focusAlert && !editingPrice"
          class="event-time"
        >{{ exchangeStamp(focusAlert.at).slice(5) }} · {{ priceText(focusAlert.price) }}</span>
        <div
          v-if="detailMode === 'intraday' && detailChart"
          class="trend-time-axis"
        >
          <span
            v-for="timeLabel in detailChart.timeLabels"
            :key="timeLabel.label"
            class="axis-label"
            :class="`align-${timeLabel.align}`"
            :style="{ left: `${timeLabel.x / CHART_WIDTH * 100}%` }"
          >
            {{ timeLabel.label }}
          </span>
        </div>
        <div
          v-else
          class="chart-axis"
        >
          <span>{{ formatChartDate(activeChart.firstDate) }}</span>
          <span>{{ formatChartDate(activeChart.lastDate) }}</span>
        </div>
        <div
          v-if="volumeHover"
          class="chart-tooltip volume-tooltip"
          :class="{ 'align-right': volumeHover.x >= 50 }"
          :style="{ left: `${volumeHover.x}%` }"
        >
          <strong>{{ volumeHover.label }}</strong>
          <span v-if="volumeHover.typical">{{ monitor.zh ? '同期中位数' : 'Median' }} {{ volumeHover.typical }} {{ monitor.zh ? '手' : 'lots' }}</span>
          <span>{{ volumeHover.stamp }} · {{ formatChartPrice(volumeHover.bar.close) }}</span>
        </div>
        <div
          v-else-if="chartHover"
          class="chart-tooltip"
          :class="{ 'align-right': chartHover.alignRight }"
          :style="{ left: `${chartHover.left}px`, top: `${chartHover.top}px` }"
        >
          <strong>{{ chartHover.detail }}</strong>
          <span>{{ chartHover.title }}</span>
        </div>
      </div>
      <div
        v-else
        class="detail-status"
      >
        {{ t('panelText.panel.emptyChart', { period: detailTabLabel }) }}
      </div>
    </section>

    <template v-if="panelMode === 'market'">
      <section
        v-if="activeGroup?.codes.length"
        v-show="!selectedQuote"
        aria-live="polite"
        class="quote-list panel-scroll"
      >
        <button
          v-for="quote in displayQuotes"
          :key="quote.code"
          class="quote-row"
          :disabled="quote.name === '等待行情'"
          type="button"
          @click.stop="openDetail(quote)"
          @pointerdown.stop
        >
          <div class="quote-name">
            <strong>{{ quote.name === '---' ? t('panelText.panel.notFound') : quote.name === '等待行情' ? t('panelText.panel.waitingQuote') : quote.name }}</strong>
            <span>{{ quote.code }}</span>
          </div>
          <div class="quote-price">
            <strong>{{ formatPrice(quote.now) }}</strong>
            <span :class="quoteClass(quote.percent)">{{ formatPercent(quote.percent) }}</span>
          </div>
        </button>
      </section>
      <section
        v-else-if="!selectedQuote && viewingStars"
        class="empty-state"
      >
        {{ emptyStarsLabel }}
      </section>
      <section
        v-else-if="!selectedQuote && watchlistStore.totalCodes === 0"
        class="empty-state"
      >
        {{ t('panelText.panel.emptyWatchlist') }}
        <span>{{ t('panelText.panel.addWatchlist') }}</span>
      </section>

      <section
        v-else-if="!selectedQuote"
        class="empty-state"
      >
        {{ t('panelText.panel.emptyGroup', { group: activeGroup?.name }) }}
        <span>{{ t('panelText.panel.addGroup') }}</span>
      </section>
    </template>
    <span
      v-if="nameTip"
      ref="nameTipElement"
      aria-hidden="true"
      class="name-tip"
      :style="{ left: `${nameTip.left}px`, top: `${nameTip.top}px` }"
    >{{ nameTip.text }}</span>
    <span
      v-for="corner in resizeCorners"
      :key="corner"
      aria-hidden="true"
      class="panel-resize-corner"
      :data-corner="corner"
      @pointerdown.stop.prevent="startCornerResize($event, corner)"
    />
  </main>
</template>

<style scoped>
:global(html),
:global(body),
:global(#app) {
  width: 100%;
  height: 100%;
  margin: 0;
  overflow: hidden;
  background: transparent !important;
  background-color: transparent !important;
}

.stock-panel {
  --tab-gap: 2px;

  position: relative;
  display: flex;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  flex-direction: column;
  padding: 6px;
  overflow: hidden;
  border: 0;
  border-radius: 12px;
  background: rgb(var(--panel-base-rgb) / 97%);
  color: var(--panel-ink);
  font-family: var(--font-ui);
  transition: background-color 500ms ease;
}

.panel-resize-corner {
  position: absolute;
  z-index: 10;
  width: 12px;
  height: 12px;
  touch-action: none;
  clip-path: polygon(0 0, 100% 0, 100% 50%, 50% 50%, 50% 100%, 0 100%);
}

.panel-resize-corner[data-corner='NorthEast'] {
  transform: rotate(90deg);
}
.panel-resize-corner[data-corner='SouthEast'] {
  transform: rotate(180deg);
}
.panel-resize-corner[data-corner='SouthWest'] {
  transform: rotate(270deg);
}
.panel-resize-corner[data-corner^='North'] {
  top: 0;
}
.panel-resize-corner[data-corner^='South'] {
  bottom: 0;
}
.panel-resize-corner[data-corner$='West'] {
  left: 0;
}
.panel-resize-corner[data-corner$='East'] {
  right: 0;
}
.panel-resize-corner[data-corner='NorthWest'],
.panel-resize-corner[data-corner='SouthEast'] {
  cursor: nwse-resize;
}
.panel-resize-corner[data-corner='NorthEast'],
.panel-resize-corner[data-corner='SouthWest'] {
  cursor: nesw-resize;
}

.stock-panel.is-dimmed {
  background: rgb(var(--panel-base-rgb) / var(--dimmed-background-opacity));
}

.stock-panel > * {
  opacity: 1;
  transition: opacity 500ms ease;
}

.stock-panel.is-dimmed > * {
  opacity: var(--dimmed-opacity);
}

.stock-panel.is-opaque {
  background: var(--panel-surface);
  transition: none;
}

.stock-panel.is-opaque > * {
  opacity: 1;
  transition: none;
}

.mode-tabs {
  display: grid;
  box-sizing: border-box;
  height: 26px;
  min-height: 26px;
  flex: none;
  grid-template-columns: repeat(4, minmax(0, 1fr)) repeat(3, 24px);
  gap: var(--tab-gap);
  padding-top: 1px;
  padding-bottom: 3px;
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.mode-tabs .unread {
  position: relative;
}
.mode-tabs .unread::after {
  content: '';
  position: absolute;
  top: 3px;
  right: 4px;
  width: 4px;
  height: 4px;
  pointer-events: none;
  border-radius: 50%;
  background: currentColor;
}
.monitor-action {
  display: inline-flex;
  flex: none;
  gap: 2px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  color: var(--panel-caption);
}
.monitor-action.star svg,
.starred-tab svg {
  display: block;
  font-size: 11px;
}
.monitor-action.bell {
  position: relative;
  width: var(--detail-control);
  height: var(--detail-control);
  border-radius: 6px;
}
.bell i {
  display: block;
  font-size: 12px;
}
.bell span {
  position: absolute;
  top: -1px;
  right: -1px;
  padding: 0 1px;
  border-radius: 3px;
  background: var(--panel-surface);
  font-size: 7px;
  line-height: 9px;
  font-weight: 600;
}
.monitor-action.star {
  color: var(--panel-selected);
}
.bell:is(:hover, [aria-expanded='true']) {
  background: rgb(var(--panel-tint-rgb) / 9%);
  color: var(--panel-selected);
}
.event-time {
  position: absolute;
  inset: 0 48px auto;
  line-height: 11px;
  text-align: center;
  pointer-events: none;
  font-size: 8px;
  color: var(--panel-caption);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.price-editor {
  margin-left: auto;
  min-width: 0;
  flex: 0 1 154px;
  font-size: 9.5px;
}
.detail-notice {
  position: absolute;
  z-index: 2;
  top: calc(100% + 2px);
  inset-inline: 0;
  background: var(--panel-surface);
  color: var(--panel-danger);
  text-align: center;
  font-size: 9px;
  line-height: 14px;
}
.mode-tabs:active {
  cursor: grabbing;
}

.mode-tabs > button {
  overflow: hidden;
  padding: 2px 2px;
  border: 0;
  border-radius: 7px;
  background: rgb(var(--panel-tint-rgb) / 7%);
  color: var(--panel-muted);
  cursor: pointer;
  font: inherit;
  font-size: 9.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mode-tabs button.active {
  background: var(--panel-selected);
  color: var(--panel-on-selected);
  font-weight: 650;
}

.mode-tabs button:disabled {
  pointer-events: none;
}

.news-view .detail-notice {
  top: 0;
}
.news-view {
  position: relative;
  display: flex;
  min-height: 0;
  flex: 1;
  overflow: hidden;
}

.fun-view {
  display: flex;
  min-height: 0;
  flex: 1;
  overflow: hidden;
}

.mode-tabs.detail-toolbar {
  height: 25px;
  min-height: 25px;
  padding-bottom: 2px;
  grid-template-columns: minmax(0, 1fr) repeat(4, 24px);
}
.detail-title {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 2px;
  white-space: nowrap;
}
.detail-title button {
  display: grid;
  flex: none;
  height: 22px;
  width: 15px;
  place-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.detail-title .detail-back {
  width: 19px;
  color: inherit;
}
.detail-back svg {
  display: block;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 2.5;
}
.detail-title .star svg {
  /* Keep the SVG box on whole pixels, then optically center the five points. */
  height: 12px;
  transform: translateY(-0.5px);
}
.detail-title strong {
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  font-weight: 650;
  line-height: 22px;
  text-overflow: ellipsis;
}
.detail-title > span {
  flex: none;
  margin: 0 3px;
  color: var(--panel-caption);
  font-variant-numeric: tabular-nums;
  font-size: 8px;
  line-height: 22px;
}
.detail-title.showing-name > span {
  visibility: hidden;
}
.detail-view {
  --detail-control: 22px;

  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  overflow: hidden;
}
.detail-summary {
  position: relative;
  display: flex;
  height: 32px;
  flex: none;
  align-items: center;
  gap: 4px;
  padding-left: 4px;
}
.detail-price {
  display: flex;
  align-items: baseline;
  gap: 6px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
}
.detail-price strong {
  font-size: 15.5px;
  letter-spacing: -0.2px;
}
.detail-change {
  font-size: 10px;
}
.detail-source {
  min-width: 0;
  margin-left: auto;
  margin-right: 2px;
  overflow: hidden;
  padding: 0 3px;
  border-radius: 3px;
  background: rgb(var(--panel-tint-rgb) / 6%);
  color: var(--panel-muted);
  font-size: 8px;
  line-height: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.detail-tabs {
  min-width: 102px;
  margin-left: auto;
}
.detail-source + .detail-tabs {
  margin-left: 0;
}
.detail-tabs:lang(en) {
  grid-template-columns: 1.4fr 1.1fr 1fr;
}
@media (max-width: 360px) {
  .detail-summary:lang(en) {
    padding-left: 2px;
    gap: 2px;
  }
  .detail-summary .detail-source:lang(en) {
    margin-right: 0;
    padding-inline: 2px;
    font-size: 7.5px;
    letter-spacing: -0.2px;
  }
}
.detail-summary :deep(.detail-segment) {
  display: grid;
  box-sizing: border-box;
  height: var(--detail-control);
  flex: none;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  padding: 2px;
  border-radius: 6px;
  background: rgb(var(--panel-tint-rgb) / 7%);
}
.detail-summary :deep(.detail-segment button) {
  display: grid;
  place-items: center;
  border: 0;
  padding: 0 4px;
  border-radius: 4px;
  background: transparent;
  color: var(--panel-muted);
  cursor: pointer;
  font: inherit;
  font-size: 9.5px;
  line-height: 18px;
  white-space: nowrap;
}
.detail-summary :deep(.detail-segment button:is(.active, [aria-pressed='true'])) {
  background: var(--panel-selected);
  color: var(--panel-on-selected);
  font-weight: 650;
}
@media (max-width: 320px) {
  .detail-summary {
    gap: 3px;
  }
  .detail-price {
    gap: 4px;
  }
  .detail-price strong {
    font-size: 14px;
  }
  .detail-change {
    font-size: 9px;
  }
  .detail-source {
    font-size: 7.5px;
    line-height: 13px;
  }
  .detail-summary :deep(.detail-segment button) {
    padding-inline: 2px;
    font-size: 9px;
  }
}

.detail-status {
  display: grid;
  min-height: 0;
  flex: 1;
  place-content: center;
  gap: 5px;
  color: var(--panel-muted);
  font-size: 10px;
  text-align: center;
}

.detail-status.error {
  color: var(--panel-detail-error);
}

.detail-status button {
  justify-self: center;
  padding: 3px 8px;
  border: 0;
  border-radius: 5px;
  background: rgb(var(--panel-tint-rgb) / 10%);
  color: var(--panel-ink);
  cursor: pointer;
  font: inherit;
  font-size: 9px;
}

.chart-box {
  --volume-height: clamp(26px, 20%, 56px);
  --volume-header: 0px;
  --volume-bottom: 13px;
  --price-top: 10px;
  --price-height: calc(100% - var(--price-top) - 20px - var(--volume-height) - var(--volume-header));

  position: relative;
  min-height: 0;
  flex: 1;
  margin-inline: 1px;
}

.chart-box.has-volume-stats {
  --volume-header: 13px;
  --volume-height: clamp(22px, 17%, 54px);
}

.chart-box::before {
  content: '';
  position: absolute;
  inset-inline: 2px;
  bottom: calc(var(--volume-bottom) - 2px);
  height: calc(var(--volume-height) + var(--volume-header) + 2px);
  border-radius: 3px;
  background: rgb(var(--panel-tint-rgb) / 5.4%);
  pointer-events: none;
}

.chart-marks {
  pointer-events: none;
  position: absolute;
  inset: var(--price-top) 0 auto;
  height: var(--price-height);
}
.chart-marks i {
  position: absolute;
  transform: translate(-50%, -50%);
  width: 4px;
  height: 4px;
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--panel-surface);
  background: var(--panel-selected);
}
.chart-marks i.active {
  width: 6px;
  height: 6px;
  z-index: 1;
}
.price-chart,
.volume-chart {
  position: absolute;
  left: 0;
  display: block;
  width: 100%;
  overflow: visible;
  pointer-events: none;
}
.price-chart {
  top: var(--price-top);
  height: var(--price-height);
}
.volume-chart {
  bottom: var(--volume-bottom);
  height: var(--volume-height);
}
.volume-stats {
  position: absolute;
  inset-inline: 5px;
  bottom: calc(var(--volume-bottom) + var(--volume-height));
  height: var(--volume-header);
  display: flex;
  gap: 3px;
  align-items: center;
  justify-content: space-between;
  font-variant-numeric: tabular-nums;
  color: var(--panel-muted);
  font-size: 8.5px;
  line-height: 1.2;
}
.volume-stats span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.volume-stats b {
  font-weight: 550;
  color: var(--panel-ink);
}
.volume-chart .up {
  fill: var(--panel-rise);
}
.volume-chart .down {
  fill: var(--panel-fall);
}
.volume-chart .flat {
  fill: var(--panel-caption);
  opacity: 0.55;
}
.volume-highlight {
  fill: var(--panel-selected);
}
.volume-guide {
  position: absolute;
  top: 14px;
  bottom: var(--volume-bottom);
  border-left: 1px dashed rgb(var(--panel-tint-rgb) / 33%);
  pointer-events: none;
}

.volume-chart line,
.price-chart :is(line, path, rect) {
  vector-effect: non-scaling-stroke;
}

.chart-grid {
  stroke: rgb(var(--panel-tint-rgb) / 12%);
  stroke-dasharray: 2 3;
  stroke-width: 0.7;
}

.chart-reference {
  flex: 1;
  margin-left: 3px;
  height: 1px;
  background: repeating-linear-gradient(to right, rgb(var(--panel-tint-rgb) / 24%) 0 3px, transparent 3px 6px);
}

/* Use the price plot's midpoint, not the full chart including volume. */
.trend-scale {
  position: absolute;
  inset: 4px 4px auto;
  height: calc(var(--price-height) + 2 * (var(--price-top) - 4px));
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  font-size: 8px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 11px;
  pointer-events: none;
}
.trend-tick {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.trend-tick.flat {
  color: var(--panel-caption);
}
.trend-tick.flat span {
  paint-order: stroke fill;
  -webkit-text-stroke: 1.5px var(--panel-surface);
}

.chart-session-divider {
  stroke: rgb(var(--panel-tint-rgb) / 18%);
  stroke-dasharray: 1.5 2.5;
  stroke-width: 0.7;
}

.close-line {
  stroke: currentColor;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.5;
}

.average-line {
  fill: none;
  stroke: rgb(var(--panel-average-rgb) / 65%);
  stroke-dasharray: 2 2;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 0.8;
}

.candle-wick {
  stroke: var(--panel-fall);
  stroke-width: 0.9;
}

.candle-wick.rising {
  stroke: var(--panel-rise);
}

.candle-body {
  fill: var(--panel-fall);
  stroke: var(--panel-fall);
  stroke-width: 0.7;
}

.candle-body.rising {
  fill: var(--panel-rise);
  stroke: var(--panel-rise);
}

.chart-labels {
  position: absolute;
  inset: 3px 3px calc(18px + var(--volume-height) + var(--volume-header));
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  color: var(--panel-axis);
  font-size: 8px;
  line-height: 1;
  text-align: right;
  pointer-events: none;
}
.chart-axis {
  position: absolute;
  right: 4px;
  bottom: 0;
  left: 4px;
  display: flex;
  justify-content: space-between;
  color: var(--panel-axis);
  font-size: 8px;
  line-height: 1;
  pointer-events: none;
}

.trend-time-axis {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 10px;
  color: var(--panel-axis);
  font-size: 8px;
  line-height: 1;
  pointer-events: none;
}

.trend-time-axis .axis-label {
  position: absolute;
  top: 0;
  white-space: nowrap;
}

.trend-time-axis .align-right {
  transform: translateX(-100%);
}

.name-tip {
  position: absolute;
  z-index: 5;
  box-sizing: border-box;
  width: max-content;
  max-width: calc(100% - 12px);
  padding: 3px 6px;
  border: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 12%));
  border-radius: 5px;
  background: var(--panel-surface);
  box-shadow: 0 2px 7px rgb(var(--panel-tint-rgb) / 12%);
  color: var(--panel-ink);
  font-size: 11px;
  font-weight: 600;
  line-height: 15px;
  overflow-wrap: anywhere;
  pointer-events: none;
  transform: translateY(-50%);
}

.chart-tooltip {
  position: absolute;
  z-index: 2;
  display: flex;
  max-width: calc(100% - 8px);
  flex-direction: column;
  gap: 2px;
  padding: 3px 5px;
  border: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 12%));
  border-radius: 5px;
  background: rgb(var(--panel-base-rgb) / 96%);
  box-shadow: 0 2px 7px rgb(var(--panel-tint-rgb) / 12%);
  color: var(--panel-ink);
  pointer-events: none;
  transform: translateY(-100%);
  white-space: nowrap;
}

.chart-tooltip.align-right {
  transform: translate(-100%, -100%);
}

.chart-tooltip.volume-tooltip {
  top: 4px;
  max-width: calc(50% - 6px);
  padding: 5px 7px;
  gap: 3px;
  transform: translateX(6px);
}
.volume-tooltip.align-right {
  transform: translateX(calc(-100% - 6px));
}

.chart-tooltip strong {
  overflow: hidden;
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
  text-overflow: ellipsis;
}

.chart-tooltip span {
  color: var(--panel-caption);
  font-size: 8px;
  line-height: 1.1;
}

.panel-bar {
  display: flex;
  box-sizing: border-box;
  height: 26px;
  min-height: 26px;
  flex: none;
  align-items: center;
  gap: 3px;
  border-bottom: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 9%));
  cursor: grab;
}

.panel-bar:active {
  cursor: grabbing;
}

.group-tabs,
.group-strip {
  display: flex;
  min-width: 0;
  flex: 1;
  gap: var(--tab-gap);
}

.group-tabs {
  touch-action: none;
  user-select: none;
}

.starred-tab {
  display: grid;
  place-items: center;
}

.group-strip {
  overflow-x: auto;
  overscroll-behavior-x: contain;
  -ms-overflow-style: none;
  scrollbar-width: none;
}

.group-strip::-webkit-scrollbar {
  display: none;
}

:deep(.group-tab) {
  box-sizing: border-box;
  height: 19px;
  flex: none;
  padding: 4px 7px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--panel-muted);
  cursor: pointer;
  font: inherit;
  font-size: 10px;
  line-height: 1.1;
  white-space: nowrap;
}

:deep(.group-tab.active) {
  background: var(--panel-selected);
  color: var(--panel-on-selected);
  font-weight: 650;
}

.mode-tabs .toolbar-action {
  display: grid;
  width: 24px;
  height: 22px;
  flex: none;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: rgb(var(--panel-tint-rgb) / 9%);
  color: var(--panel-ink);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
}

.toolbar-icon {
  display: block;
  width: 12px;
  height: 12px;
}

@media (prefers-reduced-motion: no-preference) {
  .refresh-button[aria-busy='true'] .toolbar-icon {
    animation: toolbar-refresh 1s linear infinite;
  }
}

@keyframes toolbar-refresh {
  to {
    transform: rotate(360deg);
  }
}

.pin-button.active {
  background: var(--panel-selected);
  color: var(--panel-on-selected);
}

.refresh-button:disabled {
  cursor: default;
  opacity: 0.5;
}

.quote-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  min-height: 0;
  flex: 1;
  align-content: start;
  gap: 3px;
  margin-top: 4px;
  padding-right: 1px;
  overflow-x: hidden;
  overflow-y: auto;
}

@media (min-width: 456px) {
  .quote-list {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (min-width: 640px) {
  .quote-list {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

:deep(.panel-scroll::-webkit-scrollbar),
:deep(.monitor .filter-options::-webkit-scrollbar) {
  width: 4px;
}

:deep(.panel-scroll::-webkit-scrollbar-track),
:deep(.monitor .filter-options::-webkit-scrollbar-track) {
  background: transparent;
}

:deep(.panel-scroll::-webkit-scrollbar-thumb),
:deep(.monitor .filter-options::-webkit-scrollbar-thumb) {
  border-radius: 999px;
  background: rgb(var(--panel-tint-rgb) / 18%);
}

.quote-row {
  display: flex;
  width: 100%;
  min-height: 36px;
  align-items: center;
  justify-content: space-between;
  padding: 2px 5px;
  border: 1px solid var(--panel-divider, rgb(var(--panel-tint-rgb) / 8%));
  border-radius: 7px;
  background: rgb(var(--panel-card-rgb) / 58%);
  color: inherit;
  cursor: pointer;
  font: inherit;
  text-align: left;
}

.quote-row:hover:not(:disabled) {
  background: rgb(var(--panel-card-rgb) / 86%);
}

.quote-row:disabled {
  cursor: default;
}

.quote-name,
.quote-price {
  display: flex;
  flex-direction: column;
  gap: 0;
}

.quote-name {
  min-width: 0;
}

.quote-name strong {
  overflow: hidden;
  font-size: 11px;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quote-name span {
  color: var(--panel-caption);
  font-size: 8.5px;
  line-height: 1.2;
}

.quote-price {
  align-items: flex-end;
  margin-left: 2px;
}

.quote-price strong {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.quote-price span {
  font-size: 8.5px;
  line-height: 1.2;
}

.empty-state {
  display: grid;
  flex: 1;
  place-content: center;
  gap: 4px;
  color: var(--panel-secondary);
  font-size: 12px;
  text-align: center;
}

.empty-state span {
  color: var(--panel-quiet);
  font-size: 10px;
}

.up {
  color: var(--panel-rise);
}

.down {
  color: var(--panel-fall);
}

.flat {
  color: var(--panel-muted);
}
</style>
