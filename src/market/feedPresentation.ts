import type { FeedItem } from './feedService'

/** Only a stat explicitly labelled 播放 is a view count, never a history P/progress. */
export function playCountLabel(item: Pick<FeedItem, 'source' | 'stat'>): string | undefined {
  if (item.source === 'history' || typeof item.stat !== 'string') return undefined
  const match = /^(\d+(?:\.\d+)?)(?:\s*([万亿w]))?\s*播放$/.exec(item.stat.trim())
  if (!match) return undefined
  const count = Number(match[1]) * (match[2] === '亿' ? 100_000_000 : match[2] ? 10_000 : 1)
  if (!Number.isFinite(count) || count < 0) return undefined
  return count < 10_000 ? String(Math.floor(count)) : `${Number((count / 10_000).toFixed(1))}w`
}

/** Size the grid from its content box, excluding toolbars and navigation. */
export function fitVideoGrid(width: number, height: number) {
  const gap = 6
  const metadataHeight = 50 // Two 14px title lines, 12px author, gaps and bottom padding.
  const titleLine = 14
  const maxWidth = Math.min(180, Math.max(1, (height - metadataHeight + titleLine) * 16 / 9))
  const columns = Math.max(2, Math.ceil((width + gap) / (maxWidth + gap)))
  const coverHeight = Math.ceil((width - (columns - 1) * gap) / columns * 9 / 16)
  const fullHeight = coverHeight + metadataHeight
  const compact = fullHeight > height
  const rows = Math.max(1, Math.floor((height + gap) / (fullHeight + gap)))
  return { columns, rows, compact }
}
