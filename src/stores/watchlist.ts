import { emit } from '@tauri-apps/api/event'
import { nanoid } from 'nanoid'
import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'

import type { PanelAppearanceSettings } from '@/utils/panelColors'

import { LISTEN_KEY } from '@/constants'
import { DEFAULT_WATCHLIST } from '@/market/defaults'
import { normalizePanelAppearance } from '@/utils/panelColors'

export interface WatchlistGroup {
  id: string
  name: string
  codes: string[]
}

export interface StockPanelSettings extends PanelAppearanceSettings {
  fadeDelaySeconds: number
  dimmedOpacity: number
  hiddenRetentionMinutes: number
  stateRetentionSeconds: number
}

const CODE_PATTERN = /^(?:SH|SZ)\d{6}$/
const DEFAULT_GROUP_NAME = '自选股'
export const MAX_WATCHLIST_SIZE = 300
export const MAX_WATCHLIST_GROUPS = 8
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

function cloneGroups(values: readonly WatchlistGroup[]) {
  return values.map(group => ({ ...group, codes: [...group.codes] }))
}

function sanitizeGroups(values: readonly WatchlistGroup[]) {
  const seenCodes = new Set<string>()
  const seenIds = new Set<string>()
  const result: WatchlistGroup[] = []

  for (const value of values.slice(0, MAX_WATCHLIST_GROUPS)) {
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

export const useWatchlistStore = defineStore('watchlist', () => {
  // Keep this field for migration from the original ungrouped persisted state.
  const codes = ref<string[]>([...DEFAULT_WATCHLIST])
  const groups = ref<WatchlistGroup[]>([])
  const panel = reactive<StockPanelSettings>({
    theme: 'cream',
    customPalette: null,
    fadeDelaySeconds: 2,
    dimmedOpacity: 28,
    hiddenRetentionMinutes: DEFAULT_HIDDEN_RETENTION_MINUTES,
    stateRetentionSeconds: 30,
  })
  // 云同步状态：lastSyncedAt 为上次与云端对齐的服务器时间戳，dirty 表示本地有未推送的变更。
  const lastSyncedAt = ref(0)
  const dirty = ref(false)
  const totalCodes = computed(() => codes.value.length)

  // 去重后的证券集合：同一只证券分在多个分组时只请求一次，也只占一个名额。
  function syncCodes() {
    codes.value = [...new Set(groups.value.flatMap(group => group.codes))]
  }

  /**
   * 更新自选分组。notify 控制是否广播 WATCHLIST_CHANGED（行情面板刷新）；
   * markDirty 控制是否标记"有待推送的本地变更"——用户操作应标记，
   * 同步拉取/初始化/事件回放不应标记（避免拉取→推送死循环）。
   */
  function setGroups(values: readonly WatchlistGroup[], notify = true, markDirty = true) {
    groups.value = sanitizeGroups(values)
    syncCodes()

    if (markDirty) dirty.value = true
    if (notify) void emit(LISTEN_KEY.WATCHLIST_CHANGED, cloneGroups(groups.value))
  }

  function init() {
    Object.assign(panel, sanitizePanelSettings(panel))
    if ('accentColor' in panel) Object.assign(panel, { accentColor: null })
    const hydratedGroups = sanitizeGroups(groups.value)

    if (hydratedGroups.length > 0) {
      setGroups(hydratedGroups, false, false)
      return
    }

    const legacyCodes = [...new Set(codes.value.map(normalizeCode).filter(isValidCode))]
      .slice(0, MAX_WATCHLIST_SIZE)

    const initialCodes = legacyCodes.length > 0 ? legacyCodes : [...DEFAULT_WATCHLIST]

    setGroups([{ id: 'default', name: DEFAULT_GROUP_NAME, codes: initialCodes }], false, false)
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

  /** 重排分组：fromIndex → toIndex（走 setGroups 自动触发同步推送）。 */
  function moveGroup(fromIndex: number, toIndex: number) {
    const next = [...groups.value]
    if (fromIndex < 0 || fromIndex >= next.length) return
    const [moved] = next.splice(fromIndex, 1)
    if (moved === undefined) return
    next.splice(Math.max(0, Math.min(toIndex, next.length)), 0, moved)
    setGroups(next)
  }

  function replaceFromEvent(values: readonly WatchlistGroup[] | readonly string[]) {
    if (values.length > 0 && typeof values[0] === 'string') {
      setGroups([{
        id: 'default',
        name: DEFAULT_GROUP_NAME,
        codes: values as readonly string[] as string[],
      }], false, false)
      return
    }

    setGroups(values as readonly WatchlistGroup[], false, false)
  }

  function updatePanelSettings(values: Partial<StockPanelSettings>) {
    Object.assign(panel, sanitizePanelSettings({ ...panel, ...values }))
  }

  /** 记录与云端对齐的时间戳并清除待推送标记（由同步逻辑调用）。 */
  function markSynced(updatedAt: number) {
    lastSyncedAt.value = updatedAt
    dirty.value = false
  }

  return {
    codes,
    groups,
    panel,
    totalCodes,
    lastSyncedAt,
    dirty,
    init,
    addGroup,
    renameGroup,
    removeGroup,
    addCode,
    removeCode,
    moveCode,
    moveGroup,
    replaceFromEvent,
    updatePanelSettings,
    setGroups,
    markSynced,
  }
})
