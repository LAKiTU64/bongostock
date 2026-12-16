import type { BiliIdentity } from './biliHistory'
import type { FeedItem } from './feedService'

import { GatewayError } from './gatewayTransport'

export type WatchLaterChange = { action: 'add', bvid: string } | { action: 'remove', aid: string }

export function watchLaterResult(value: unknown, identity: BiliIdentity) {
  const data = value as Record<string, unknown> | null
  if (!data || typeof data.mid !== 'string' || typeof data.revision !== 'string') throw new Error('稍后再看响应无效。')
  if (data.mid !== identity.mid || data.revision !== identity.revision) throw new GatewayError('账号已变化，请刷新稍后再看。', 409)
  return data
}

export function watchLaterPage(value: unknown, identity: BiliIdentity, page: number) {
  const data = watchLaterResult(value, identity)
  if (data.page !== page || !Array.isArray(data.items) || typeof data.hasMore !== 'boolean') throw new Error('稍后再看分页信息无效。')
  const items = data.items.map((row): FeedItem => {
    const bvid = row?.bvid
    if (typeof bvid !== 'string' || !/^BV[\dA-Za-z]{10}$/.test(bvid) || row.source !== 'watchLater' || row.id !== `watchLater:${bvid}`
      || typeof row.title !== 'string' || typeof row.aid !== 'string' || !/^[1-9]\d{0,19}$/.test(row.aid)
      || !Number.isSafeInteger(row.progressSec) || row.progressSec < -1) {
      throw new Error('稍后再看视频信息无效。')
    }
    return {
      id: row.id,
      source: 'watchLater',
      title: row.title,
      bvid,
      aid: row.aid,
      progressSec: row.progressSec,
      cover: `/v1/media/cover?bvid=${bvid}`,
      url: `https://www.bilibili.com/video/${bvid}`,
      author: typeof row.author === 'string' ? row.author : undefined,
      durationSec: Number.isSafeInteger(row.durationSec) && row.durationSec > 0 ? row.durationSec : undefined,
      cid: Number.isSafeInteger(row.cid) && row.cid > 0 ? row.cid : undefined,
    }
  })
  return { items, hasMore: data.hasMore }
}

// Never apply queue progress to a different part of a multi-part video.
export function watchLaterResume(item: FeedItem, cid: number) {
  if (item.source !== 'watchLater' || item.cid !== cid || item.progressSec === undefined) return undefined
  return { position: Math.max(0, item.progressSec), completed: item.progressSec === -1 }
}
