import { z } from 'zod'
import type { BoardSource } from '../../src/board/types'
import { sourceImage } from '../information/image'
import { createFeedFetcher } from '../rss/fetch-feed'
import { parseFeed } from '../rss/parse-feed'
import { readOfficialNotifications } from '../wechat/official-account/reader'

export interface SourceRecord {
  source: BoardSource
  sourceKey: string
  externalId: string
  sourceLabel: string
  title: string
  description: string
  sourceUrl: string
  imageUrl: string | null
  publishedAt: string
}

const video = z.object({
  type: z.literal('DYNAMIC_TYPE_AV'),
  modules: z.object({
    module_author: z.object({ name: z.string().trim().min(1), mid: z.coerce.string(), pub_ts: z.coerce.number().int().positive() }),
    module_dynamic: z.object({ major: z.object({ archive: z.object({
      bvid: z.string().regex(/^BV[a-zA-Z0-9]{10}$/), title: z.string().trim().min(1),
      desc: z.string().optional(), cover: z.string().optional(),
    }) }) }),
  }),
})

export function parseSpace(value: unknown, mid: string): SourceRecord[] {
  const response = z.object({ code: z.number(), data: z.object({ items: z.array(z.unknown()) }).nullish() }).parse(value)
  if (response.code !== 0 || !response.data) throw Error('BILIBILI_RESPONSE_' + response.code)
  return response.data.items.flatMap(item => {
    const result = video.safeParse(item)
    if (!result.success || result.data.modules.module_author.mid !== mid) return []
    const author = result.data.modules.module_author
    const archive = result.data.modules.module_dynamic.major.archive
    return [{
      source: 'bilibili', sourceKey: mid, externalId: archive.bvid, sourceLabel: author.name,
      title: archive.title, description: archive.desc?.trim() ?? '',
      sourceUrl: 'https://www.bilibili.com/video/' + archive.bvid + '/',
      imageUrl: sourceImage(archive.cover?.replace(/^http:/, 'https:'), 'https://www.bilibili.com'),
      publishedAt: new Date(author.pub_ts * 1000).toISOString(),
    }]
  })
}

const options = { timeoutMs: 15000, maxBytes: 4 * 1024 * 1024 }
const fetchPublic = createFeedFetcher(options)
const fetchJson = createFeedFetcher({ ...options, request: (url, init) => fetch(url, { ...init, headers: { accept: 'application/json' } }) })

export async function fetchSpace(mid: string) {
  if (!/^\d{1,20}$/.test(mid)) throw Error('INVALID_AUTHOR')
  const result = await fetchJson('https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?host_mid=' + mid, {})
  if (result.kind !== 'fetched') throw Error('BILIBILI_EMPTY_RESPONSE')
  return parseSpace(JSON.parse(result.body), mid)
}

export async function fetchArticles(url: string): Promise<SourceRecord[]> {
  const response = await fetchPublic(url, {})
  if (response.kind !== 'fetched') throw Error('RSS_EMPTY_RESPONSE')
  return parseArticles(response.body, response.contentType, response.url)
}

export function parseArticles(body: string, type: string, base: string, url = base): SourceRecord[] {
  const feed = parseFeed(body, type, base)
  return feed.items.flatMap(item => item.publishedAt && item.url && /^https?:\/\//i.test(item.url) ? [{
    source: 'rss', sourceKey: url, externalId: item.externalId, sourceLabel: feed.title,
    title: item.title, description: item.summaryText, sourceUrl: item.url, imageUrl: item.imageUrl,
    publishedAt: item.publishedAt.toISOString(),
  }] : [])
}

// The account and baseline come from an explicitly selected official account.
export function readOfficialArticles(path: string, account: {
  id: string; label: string; baselineTime: number; baselineLocalId: number
}): SourceRecord[] {
  const baseline = { receivedAtSeconds: account.baselineTime, localId: account.baselineLocalId }
  const { notifications } = readOfficialNotifications({
    bizDbs: [path], accountIds: [account.id], cursors: new Map([[account.id, baseline]]),
    baselines: new Map([[account.id, baseline]]), lookbackSeconds: 0, limit: 1000,
  })
  return notifications.flatMap(n => n.articles.map(a => ({
    source: 'wechat' as const, sourceLabel: account.label, sourceKey: account.id, externalId: a.articleId,
    title: a.title, description: a.description ?? '', sourceUrl: a.sourceUrl, imageUrl: a.imageUrl ?? null,
    publishedAt: a.publishedAt.toISOString(),
  })))
}
