import { nanoid } from 'nanoid'
import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef, toRefs, watch } from 'vue'

import type { PanelAppearanceSettings } from '@/utils/panelColors'

import { DEFAULT_WATCHLIST } from '@/market/defaults'
import { localWatchlistKey } from '@/market/watchlistProfile'
import { useMarketStore } from '@/stores/market'
import { normalizePanelAppearance } from '@/utils/panelColors'

export interface WatchlistGroup {
  id: string
  name: string
  codes: string[]
}

export interface StockPanelSettings extends PanelAppearanceSettings {
  showStarredTab: boolean
  fadeDelaySeconds: number
  dimmedOpacity: number
  hiddenRetentionMinutes: number
  stateRetentionSeconds: number
}

const CODE_PATTERN = /^(?:SH|SZ)\d{6}$/
const DEFAULT_GROUP_NAME = '自选股'
export const MAX_WATCHLIST_GROUPS = 50
export const MAX_WATCHLIST_SIZE = 300
export const MIN_FADE_DELAY_SECONDS = 1
export const MAX_FADE_DELAY_SECONDS = 300
export const MIN_DIMMED_OPACITY = 10
export const MAX_DIMMED_OPACITY = 100
export const DEFAULT_HIDDEN_RETENTION_MINUTES = 60
export const MIN_HIDDEN_RETENTION_MINUTES = 1
export const MAX_HIDDEN_RETENTION_MINUTES = 1440
export const MIN_STATE_RETENTION_SECONDS = 0
export const MAX_STATE_RETENTION_SECONDS = 300

function normalizeCode(value: string) {
  const code = value.trim().toUpperCase()

  if (!/^\d{6}$/.test(code)) return code
  if (/^[56]/.test(code)) return `SH${code}`
  if (/^[0-3]/.test(code)) return `SZ${code}`

  return code
}

function normalizeGroupName(value: string) {
  return value.trim().slice(0, 20)
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function sanitizePanelSettings(values: Partial<StockPanelSettings> & { accentColor?: unknown }): StockPanelSettings {
  return {
    ...normalizePanelAppearance(values),
    showStarredTab: values.showStarredTab !== false,
    fadeDelaySeconds: clamp(
      Number.isFinite(values.fadeDelaySeconds) ? Number(values.fadeDelaySeconds) : 2,
      MIN_FADE_DELAY_SECONDS,
      MAX_FADE_DELAY_SECONDS,
    ),
    dimmedOpacity: clamp(
      Number.isFinite(values.dimmedOpacity) ? Number(values.dimmedOpacity) : 28,
      MIN_DIMMED_OPACITY,
      MAX_DIMMED_OPACITY,
    ),
    hiddenRetentionMinutes: clamp(
      Number.isFinite(values.hiddenRetentionMinutes) ? Math.round(Number(values.hiddenRetentionMinutes)) : DEFAULT_HIDDEN_RETENTION_MINUTES,
      MIN_HIDDEN_RETENTION_MINUTES,
      MAX_HIDDEN_RETENTION_MINUTES,
    ),
    stateRetentionSeconds: clamp(
      Number.isFinite(values.stateRetentionSeconds) ? Number(values.stateRetentionSeconds) : 30,
      MIN_STATE_RETENTION_SECONDS,
      MAX_STATE_RETENTION_SECONDS,
    ),
  }
}

function sanitizeGroups(values: readonly WatchlistGroup[]) {
  const seenCodes = new Set<string>()
  const seenIds = new Set<string>()
  const result: WatchlistGroup[] = []

  for (const value of values) {
    const id = value.id && !seenIds.has(value.id) ? value.id : nanoid(8)
    const name = normalizeGroupName(value.name) || DEFAULT_GROUP_NAME
    const codes: string[] = []

    seenIds.add(id)

    const groupCodes = new Set<string>()

    for (const rawCode of value.codes ?? []) {
      const code = normalizeCode(rawCode)

      // 同一只证券可以分在多个分组，但同一分组内不重复。
      if (!isValidCode(code) || groupCodes.has(code)) continue
      // 上限按去重后的证券数计算：一只股票加进三个分组仍然只占一个名额。
      if (!seenCodes.has(code) && seenCodes.size >= MAX_WATCHLIST_SIZE) continue

      groupCodes.add(code)
      seenCodes.add(code)
      codes.push(code)
    }

    result.push({ id, name, codes })
  }

  return result
}

export function isValidCode(value: string) {
  return CODE_PATTERN.test(normalizeCode(value))
}

function initialData() {
  return { codes: [] as string[], groups: [] as WatchlistGroup[], starredIndex: 0, lastSyncedAt: 0, dirty: false }
}

// The existing file stays attached to the connection used at upgrade. Window
// appearance remains device-wide regardless of which watchlist is selected.
const useDeviceWatchlist = defineStore('watchlist', () => {
  const initialScope = ref('')
  const panel = reactive<StockPanelSettings>({
    theme: 'cream',
    customPalette: null,
    showStarredTab: true,
    fadeDelaySeconds: 2,
    dimmedOpacity: 28,
    hiddenRetentionMinutes: DEFAULT_HIDDEN_RETENTION_MINUTES,
    stateRetentionSeconds: 30,
  })
  return { initialScope, panel, ...toRefs(reactive({ ...initialData(), codes: [...DEFAULT_WATCHLIST] as string[] })) }
})

export const useWatchlistStore = defineStore('activeWatchlist', () => {
  const device = useDeviceWatchlist()
  const market = useMarketStore()
  const panel = device.panel
  const scope = ref('')
  const active = shallowRef<ReturnType<typeof initialData>>(initialData())
  const groups = computed(() => active.value.groups)
  // Stars are owned by the monitor. Only their position belongs to this
  // local profile; never include this virtual row in the cloud watchlist.
  const starredGroupId = computed(() => {
    let id = '__monitor-stars'
    while (groups.value.some(group => group.id === id)) id += '_'
    return id
  })
  const starredIndex = computed(() => Number.isInteger(active.value.starredIndex)
    ? clamp(active.value.starredIndex, 0, groups.value.length)
    : 0)
  const codes = computed(() => active.value.codes)
  const dirty = computed(() => active.value.dirty)
  const lastSyncedAt = computed(() => active.value.lastSyncedAt)
  const totalCodes = computed(() => codes.value.length)
  const profiles = new Map<string, Promise<ReturnType<typeof initialData>>>()
  let revision = 0

  async function selectProfile(address: string, token: string) {
    const request = ++revision
    scope.value = ''
    active.value = initialData()
    const key = await localWatchlistKey(address, token)
    if (request !== revision) return
    if (!device.initialScope) device.initialScope = key
    if (key === device.initialScope) {
      active.value = device
    } else {
      // A second selection can arrive while Tauri is loading the same file.
      let pending = profiles.get(key)
      if (!pending) {
        const stored = defineStore(`watchlist-${key}`, { state: initialData })()
        pending = stored.$tauri.start().then(() => stored)
        profiles.set(key, pending)
      }
      const profile = await pending
      if (request !== revision) return
      active.value = profile
    }
    initializeGroups()
    scope.value = key
  }

  async function start() {
    await device.$tauri.start()
    Object.assign(panel, sanitizePanelSettings(panel))
    if ('accentColor' in panel) Object.assign(panel, { accentColor: null })
    let selected = Promise.resolve()
    watch([() => market.external.baseUrl, () => market.bearerToken.trim()], ([url, token]) => {
      selected = selectProfile(url, token)
    }, { flush: 'sync', immediate: true })
    await selected
  }

  // 去重后的证券集合：同一只证券分在多个分组时只请求一次，也只占一个名额。
  function syncCodes() {
    active.value.codes = [...new Set(groups.value.flatMap(group => group.codes))]
  }

  function setGroups(values: readonly WatchlistGroup[], markDirty = true) {
    active.value.groups = sanitizeGroups(values)
    syncCodes()

    if (markDirty) active.value.dirty = true
  }

  function initializeGroups() {
    if (groups.value.length > 0) {
      setGroups(groups.value, false)
      return
    }

    const legacyCodes = [...new Set(codes.value.map(normalizeCode).filter(isValidCode))]
      .slice(0, MAX_WATCHLIST_SIZE)

    if (legacyCodes.length) {
      setGroups([{ id: 'default', name: DEFAULT_GROUP_NAME, codes: legacyCodes }], false)
    }
  }

  function addGroup(value: string) {
    const name = normalizeGroupName(value)

    if (!name) return '请输入分组名称'
    if (groups.value.length >= MAX_WATCHLIST_GROUPS) return `最多创建 ${MAX_WATCHLIST_GROUPS} 个分组`
    if (groups.value.some(group => group.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      return '已经有同名分组'
    }

    setGroups([...groups.value, { id: nanoid(8), name, codes: [] }])
    return ''
  }

  function renameGroup(id: string, value: string) {
    const name = normalizeGroupName(value)

    if (!name) return '分组名称不能为空'
    if (groups.value.some(group => group.id !== id && group.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      return '已经有同名分组'
    }

    setGroups(groups.value.map(group => group.id === id ? { ...group, name } : group))
    return ''
  }

  function removeGroup(id: string) {
    if (groups.value.length <= 1) return '至少保留一个分组'

    const index = groups.value.findIndex(group => group.id === id)
    if (index >= 0 && index < starredIndex.value) active.value.starredIndex = starredIndex.value - 1
    setGroups(groups.value.filter(group => group.id !== id))
    return ''
  }

  function addCode(value: string, groupId: string) {
    const code = normalizeCode(value)

    const targetGroup = groups.value.find(group => group.id === groupId)

    if (!isValidCode(code)) return '请输入 6 位代码，或 SH600036 / SZ000858'
    if (!targetGroup) return '请选择一个分组'
    if (targetGroup.codes.includes(code)) return '这个代码已经在当前分组中'
    if (!codes.value.includes(code) && codes.value.length >= MAX_WATCHLIST_SIZE)
      return `自选列表最多保存 ${MAX_WATCHLIST_SIZE} 只股票或基金`

    setGroups(groups.value.map(group => group.id === groupId
      ? { ...group, codes: [...group.codes, code] }
      : group))
    return ''
  }

  function removeCode(groupId: string, code: string) {
    const normalizedCode = normalizeCode(code)

    setGroups(groups.value.map(group => group.id === groupId
      ? { ...group, codes: group.codes.filter(item => item !== normalizedCode) }
      : group))
  }

  /** 重排组内股票：fromIndex → toIndex（走 setGroups 自动触发同步推送）。 */
  function moveCode(groupId: string, fromIndex: number, toIndex: number) {
    setGroups(groups.value.map((group) => {
      if (group.id !== groupId) return group
      const codes = [...group.codes]
      if (fromIndex < 0 || fromIndex >= codes.length) return group
      const [moved] = codes.splice(fromIndex, 1)
      if (moved === undefined) return group
      codes.splice(Math.max(0, Math.min(toIndex, codes.length)), 0, moved)
      return { ...group, codes }
    }))
  }

  function groupsWithStarred(name: string, codes: string[]) {
    const result = [...groups.value]
    result.splice(starredIndex.value, 0, { id: starredGroupId.value, name, codes })
    return result
  }

  /** Drag indices in settings include the virtual row; cloud indices do not. */
  function moveGroup(fromIndex: number, toIndex: number, includeStarred = false) {
    const next = includeStarred ? groupsWithStarred('', []) : [...groups.value]
    if (fromIndex < 0 || fromIndex >= next.length) return
    const [moved] = next.splice(fromIndex, 1)
    if (moved === undefined) return
    next.splice(Math.max(0, Math.min(toIndex, next.length)), 0, moved)
    if (includeStarred) {
      const index = next.findIndex(group => group.id === starredGroupId.value)
      active.value.starredIndex = index
      next.splice(index, 1)
    }
    if (next.some((group, i) => group.id !== groups.value[i]?.id)) setGroups(next)
  }

  function updatePanelSettings(values: Partial<StockPanelSettings>) {
    Object.assign(panel, sanitizePanelSettings({ ...panel, ...values }))
  }

  /** 记录与云端对齐的时间戳并清除待推送标记（由同步逻辑调用）。 */
  function markSynced(updatedAt: number, clearDirty = true) {
    active.value.lastSyncedAt = updatedAt
    if (clearDirty) active.value.dirty = false
  }

  return {
    codes,
    groups,
    groupsWithStarred,
    starredGroupId,
    panel,
    totalCodes,
    lastSyncedAt,
    dirty,
    scope,
    start,
    addGroup,
    renameGroup,
    removeGroup,
    addCode,
    removeCode,
    moveCode,
    moveGroup,
    updatePanelSettings,
    setGroups,
    markSynced,
  }
}, { tauri: { autoStart: false, save: false, sync: false } })
