import type { BiliHistoryPage, BiliIdentity, BiliProgressReport, BiliSessionStatus } from './biliHistory'
import type { WatchLaterChange } from './biliWatchLater'
import type { GatewayConnection } from './gatewayTransport'

import { createBiliFavoritesClient } from './biliFavorites'
import { watchLaterPage, watchLaterResult } from './biliWatchLater'
import { requestGateway } from './gatewayRequest'

const favorites = createBiliFavoritesClient((path, connection) => requestGateway<unknown>(path, 'GET', null, connection))
export const fetchBiliFavoriteFolders = favorites.folders
export const fetchBiliFavoriteVideos = favorites.videos

export type { BiliSessionStatus } from './biliHistory'

export interface BiliQrcode {
  key: string
  url: string
}

export interface BiliPollResult {
  status: 'waiting' | 'scanned' | 'success' | 'expired'
  message?: string
}

export const fetchBiliStatus = (connection?: GatewayConnection) => requestGateway<BiliSessionStatus>('/v1/bili/status', 'GET', null, connection)
export const generateBiliQrcode = (connection?: GatewayConnection) => requestGateway<BiliQrcode>('/v1/bili/qrcode', 'GET', null, connection)
export const pollBiliQrcode = (key: string, connection?: GatewayConnection) => requestGateway<BiliPollResult>(`/v1/bili/qrcode/poll?key=${encodeURIComponent(key)}`, 'GET', null, connection)
export const logoutBili = (connection?: GatewayConnection) => requestGateway<{ ok: boolean }>('/v1/bili/session', 'DELETE', null, connection)

export async function fetchWatchLater(identity: BiliIdentity, connection: GatewayConnection, page: number) {
  const query = new URLSearchParams({ mid: identity.mid, revision: identity.revision, page: String(page) })
  const result = await requestGateway<unknown>(`/v1/bili/watch-later?${query}`, 'GET', null, connection)
  return watchLaterPage(result, identity, page)
}

export async function changeWatchLater(identity: BiliIdentity, connection: GatewayConnection, change: WatchLaterChange) {
  const result = await requestGateway<unknown>('/v1/bili/watch-later', 'POST', { ...identity, ...change }, connection)
  if (watchLaterResult(result, identity).ok !== true) throw new Error('未能更新稍后再看，请刷新列表。')
}

export function fetchBiliHistory(identity: BiliIdentity, connection: GatewayConnection, cursor?: string) {
  const query = new URLSearchParams({ mid: identity.mid, revision: identity.revision })
  if (cursor) query.set('cursor', cursor)
  return requestGateway<BiliHistoryPage>(`/v1/bili/history?${query}`, 'GET', null, connection)
}

export function reportBiliProgress(report: BiliProgressReport, connection: GatewayConnection) {
  return requestGateway<{ ok: true }>('/v1/bili/progress', 'POST', report, connection)
}
