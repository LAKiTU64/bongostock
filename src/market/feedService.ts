import type { GatewayConnection } from './gatewayTransport'

import { requestGateway } from './gatewayRequest'

export const FEED_SOURCES = [
  { key: 'rcmd', label: '推荐' },
  { key: 'weekly', label: '每周必看' },
  { key: 'rank', label: '排行' },
  { key: 'dynamic', label: '关注' },
] as const

export type FeedSource = typeof FEED_SOURCES[number]['key']

export interface FeedItem {
  id: string
  source: string
  title: string
  url: string
  cover?: string
  author?: string
  stat?: string
  aid?: string
  progressSec?: number
  durationSec?: number
  publishedAt?: string
  bvid?: string
  cid?: number
}

export interface VideoPart {
  cid: number
  page: number
  title: string
  durationSec: number
}

export interface VideoParts {
  bvid: string
  parts: VideoPart[]
}

export interface VideoInfo {
  bvid: string
  title: string
  author?: string
  publishedAt?: string
  description: string
}

export async function fetchVideoInfo(bvid: string, connection: GatewayConnection): Promise<VideoInfo> {
  const info = await requestGateway<VideoInfo>(`/v1/bili/info?${new URLSearchParams({ bvid })}`, 'GET', null, connection)
  if (info?.bvid !== bvid || typeof info.title !== 'string' || !info.title.trim()
    || typeof info.description !== 'string' || (info.author != null && typeof info.author !== 'string')
    || (info.publishedAt != null && typeof info.publishedAt !== 'string')) {
    throw new Error('Invalid video information')
  }
  return info
}

export async function fetchVideoParts(bvid: string, connection?: GatewayConnection): Promise<VideoParts> {
  return requestGateway<VideoParts>(`/v1/bili/parts?${new URLSearchParams({ bvid })}`, 'GET', null, connection)
}

export interface FeedPage {
  items: FeedItem[]
  source: string
  page: number
  size: number
  hasMore: boolean
  nextCursor?: string
  notice?: string
  weeklyNumber?: number
  fallbackSource?: string
  cached: boolean
  retrievedAt: string
}

export async function fetchWeeklyIssues(connection: GatewayConnection, refresh = false): Promise<unknown> {
  return requestGateway(`/v1/feeds/weekly/issues${refresh ? '?refresh=1' : ''}`, 'GET', null, connection)
}

export async function fetchFeeds(source: FeedSource, page = 1, options: { cursor?: string, refresh?: boolean, weeklyNumber?: number } = {}, connection?: GatewayConnection): Promise<FeedPage> {
  const query = new URLSearchParams({ source, page: String(page), size: '20' })
  if (options.weeklyNumber !== undefined) query.set('weeklyNumber', String(options.weeklyNumber))
  if (options.cursor) query.set('cursor', options.cursor)
  if (options.refresh) query.set('refresh', '1')
  return requestGateway<FeedPage>(`/v1/feeds?${query}`, 'GET', null, connection)
}
