import { parseFeed } from './parse-feed'
import { RssRepository } from './repository'
import type { InformationRepository } from '../information/repository'

type FetchResult =
  | { kind: 'not-modified'; status: 304 }
  | { kind: 'fetched'; status: number; url: string; body: string; contentType: string; etag: string | null; lastModified: string | null }
type FetchFeed = (url: string, conditional: { etag?: string | null; lastModified?: string | null }) => Promise<FetchResult>

export function createRssIngestionService({ repository, fetchFeed, information }: {
  repository: RssRepository
  fetchFeed: FetchFeed
  information: Pick<InformationRepository, 'saveRssSnapshot'>
}) {
  async function saveItemSnapshot(client: Parameters<InformationRepository['saveRssSnapshot']>[0], sourceId: string, itemId: string, item: ReturnType<typeof parseFeed>['items'][number]) {
    const stored = await information.saveRssSnapshot(client, {
      kind: 'rss', canonicalKey: `rss-source:${sourceId}`, stableKey: `rss-item:${item.externalId}`,
      title: item.title, mimeType: 'text/plain', contentText: `${item.title}\n\n${item.summaryText}`.trim(),
      contentBytes: null, contentSha256: item.contentHash, sourceUrl: item.url,
      locator: 'RSS 条目', excerpt: item.summaryText.slice(0, 1_000),
    })
    await repository.setItemSnapshot(client, itemId, stored.snapshotId)
  }

  async function connectFeed(url: string, initialMode: 'latest-20' | 'from-now') {
    const response = await fetchFeed(url, {})
    if (response.kind !== 'fetched') throw new Error('UNSUPPORTED_FEED')
    const feed = parseFeed(response.body, response.contentType, response.url)
    const items = [...feed.items]
      .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))
      .slice(0, 20)

    return repository.transaction(async (client) => {
      const source = await repository.createSource(client, {
        url,
        canonicalUrl: url,
        title: feed.title,
        siteUrl: feed.siteUrl,
        etag: response.etag,
        lastModified: response.lastModified,
      })
      await repository.markSeen(client, source.id, feed.items.map((item) => item.externalId))
      for (const [index, item] of items.entries()) {
        const itemId = await repository.insertItem(client, source.id, item, true, initialMode === 'latest-20' && index < 3)
        if (itemId) await saveItemSnapshot(client, source.id, itemId, item)
      }
      await repository.markSuccess(client, source.id, response.etag, response.lastModified, items.length)
      return source
    })
  }

  async function refreshSource(sourceId: string) {
    const source = await repository.getSource(sourceId)
    if (!source) throw new Error('SOURCE_NOT_FOUND')
    let response: FetchResult
    try {
      response = await fetchFeed(source.url, { etag: source.etag, lastModified: source.lastModified })
    } catch (error) {
      const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : 'FETCH_FAILED'
      await repository.markFailure(sourceId, code, error instanceof Error ? error.message : '抓取失败')
      throw error
    }
    if (response.kind === 'not-modified') {
      await repository.markNotModified(sourceId)
      return { added: 0, revised: 0 }
    }
    const feed = parseFeed(response.body, response.contentType, response.url)
    return repository.transaction(async (client) => {
      await repository.lockSource(sourceId, client)
      let added = 0
      let revised = 0
      for (const item of feed.items) {
        const existing = await repository.findItem(client, sourceId, item.externalId)
        if (!existing) {
          if (await repository.hasSeen(client, sourceId, item.externalId)) continue
          await repository.markSeen(client, sourceId, [item.externalId])
          const itemId = await repository.insertItem(client, sourceId, item, false, true)
          if (itemId) await saveItemSnapshot(client, sourceId, itemId, item)
          added += 1
        } else if (existing.current_content_hash !== item.contentHash) {
          await repository.updateItem(client, existing.id, sourceId, item)
          await saveItemSnapshot(client, sourceId, existing.id, item)
          revised += 1
        } else if (existing.image_url !== item.imageUrl) {
          await repository.setImage(client, existing.id, item.imageUrl)
        }
      }
      await repository.markSuccess(client, sourceId, response.etag, response.lastModified, feed.items.length)
      return { added, revised }
    })
  }

  return { connectFeed, refreshSource }
}
