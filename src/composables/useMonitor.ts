import { emit } from '@tauri-apps/api/event'
import { computed, onScopeDispose, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { MonitorHead, MonitorSnapshot } from '@/market/monitor'

import { requestGateway } from '@/market/gatewayRequest'
import { GatewayError } from '@/market/gatewayTransport'
import { exchangeStamp } from '@/market/monitor'
import { pushPending } from '@/market/watchlistSync'
import { useMarketStore } from '@/stores/market'
import { useWatchlistStore } from '@/stores/watchlist'

import { useTauriListen } from './useTauriListen'

const path = '/v1/watchlist/monitor'
const changed = 'monitor-changed'

export function useMonitor(active: () => boolean, brief = false) {
  const list = useWatchlistStore()
  const market = useMarketStore()
  const { locale } = useI18n({ useScope: 'global' })
  const zh = computed(() => locale.value === 'zh-CN')
  const data = shallowRef<MonitorSnapshot>()
  const head = shallowRef<MonitorHead>()
  const error = ref('')
  const busy = ref(false)
  const loading = ref(false)
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending = false
  let disposed = false
  const unstar = ref('')
  let resetConfirm: ReturnType<typeof setTimeout> | undefined
  const enabled = () => !disposed && active() && !!list.scope && !!market.bearerToken.trim()

  function schedule(delay = 12_000) {
    clearTimeout(timer)
    if (enabled()) timer = setTimeout(refresh, delay)
  }

  function report(reason: unknown) {
    if (reason instanceof GatewayError) {
      if ([404, 405, 501].includes(reason.status)) return zh.value ? '请升级网关以使用盯盘' : 'Update the gateway to enable alerts'
      if (reason.status === 401) return zh.value ? '请检查网关 token' : 'Check your gateway token'
      if (reason.status < 500) return reason.message
    }
    return zh.value ? '无法连接盯盘服务' : 'Alerts are unavailable'
  }

  async function refresh() {
    if (!enabled()) return
    if (loading.value || busy.value) {
      pending = true
      return
    }
    const request = generation
    clearTimeout(timer)
    loading.value = true
    try {
      const query = brief ? '?brief=1' : `?since=${data.value?.seq ?? -1}`
      const result = await requestGateway<MonitorSnapshot>(path + query)
      if (request !== generation) return
      if (!Number.isSafeInteger(result.seq)) throw new Error('Invalid response')
      error.value = ''
      head.value = result
      if (!brief) {
        const cached = data.value
        const events = result.events ?? cached?.events ?? []
        data.value = {
          ...result,
          events: result.oldestDay && result.oldestDay !== cached?.oldestDay
            ? events.filter(e => exchangeStamp(e.at).slice(0, 10) >= result.oldestDay!)
            : events,
        }
      }
    } catch (reason) {
      if (request === generation) error.value = report(reason)
    } finally {
      if (request === generation) {
        loading.value = false
        schedule(pending ? 0 : error.value ? 60_000 : brief && !head.value?.count ? 45_000 : 12_000)
        pending = false
      }
    }
  }

  async function change(body: Record<string, unknown>) {
    if (busy.value || !enabled() || brief) return false
    const request = ++generation
    busy.value = true
    loading.value = false
    clearTimeout(timer)
    try {
      if (body.action === 'star' && body.value && list.dirty) {
        await pushPending()
        if (generation !== request) return false
        if (list.dirty) throw new GatewayError(zh.value ? '请先同步自选股' : 'Sync your watchlist first', 409)
      }
      const result = await requestGateway<MonitorSnapshot>(path, 'POST', body)
      if (request !== generation) return false
      head.value = data.value = result
      error.value = ''
      void emit(changed).catch(() => {})
      return true
    } catch (reason) {
      if (request === generation) error.value = report(reason)
      return false
    } finally {
      if (request === generation) {
        busy.value = false
        schedule(pending ? 0 : undefined)
        pending = false
      }
    }
  }

  watch([() => list.scope, () => market.bearerToken, () => market.external.baseUrl], () => {
    generation++
    unstar.value = ''
    data.value = head.value = undefined
    pending = busy.value = loading.value = false
    error.value = ''
    schedule(0)
  }, { immediate: true, flush: 'sync' })
  watch(active, () => schedule(0))
  watch(() => list.lastSyncedAt, () => schedule(300))
  useTauriListen(changed, () => schedule(0))
  onScopeDispose(() => {
    clearTimeout(resetConfirm)
    disposed = true
    generation++
    clearTimeout(timer)
  })
  const stars = computed(() => data.value?.stars ?? [])
  // A quote-only refresh must not invalidate an in-progress watchlist drag.
  const starredCodes = computed<string[]>((previous) => {
    const codes = stars.value.map(star => star.code).filter(code => list.codes.includes(code))
    return previous && previous.length === codes.length && codes.every((code, i) => previous[i] === code) ? previous : codes
  })
  const groupsWithStars = computed(() => list.groupsWithStarred(zh.value ? '星标' : 'Starred', starredCodes.value))
  const byCode = computed(() => new Map(stars.value.map(s => [s.code, s])))
  const events = computed(() => [...data.value?.events ?? []].sort((a, b) => b.at - a.at || b.id - a.id))
  const unread = computed(() => (head.value?.seq ?? 0) > (head.value?.read ?? 0))
  const notice = computed(() => !market.bearerToken.trim() ? (zh.value ? '请先连接网关' : 'Connect to a gateway first') : unstar.value ? (zh.value ? '再点一次取消星标并移除到价提醒' : 'Click again to unstar and remove price alerts') : error.value)
  async function toggleStar(code: string) {
    const star = byCode.value.get(code)
    clearTimeout(resetConfirm)
    if (star?.targets.length && unstar.value !== code) {
      unstar.value = code
      resetConfirm = setTimeout(() => {
        unstar.value = ''
      }, 4000)
      return
    }
    unstar.value = ''
    await change({ action: 'star', code, value: !star })
  }
  return reactive({ data, head, busy, loading, notice, zh, stars, groupsWithStars, byCode, events, unread, refresh, change, toggleStar })
}

export type MonitorView = ReturnType<typeof useMonitor>
