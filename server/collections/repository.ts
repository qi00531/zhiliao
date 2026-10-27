import type { Pool, PoolClient } from 'pg'
import type { CollectionBatch } from './types'

export class CollectionRepository {
  constructor(private readonly pool: Pool, private readonly workspaceId = 'default') {}

  async ingest(batch: CollectionBatch) {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      const source = await client.query(
        `insert into collection_sources (workspace_id,platform,collection_kind,external_key,title,last_synced_at)
         values ($1,$2,$3,$4,$5,now()) on conflict (workspace_id,platform,collection_kind,external_key)
         do update set title=excluded.title,last_synced_at=now() returning id`,
        [this.workspaceId,batch.platform,batch.collectionKind,batch.externalKey,batch.title ?? ''],
      )
      let created = 0
      for (const item of batch.items) created += await this.upsertItem(client, source.rows[0].id, batch.platform, item)
      await client.query('commit')
      return { sourceId: source.rows[0].id as string, received: batch.items.length, created }
    } catch (error) { await client.query('rollback'); throw error } finally { client.release() }
  }

  private async upsertItem(client: PoolClient, sourceId: string, platform: string, item: CollectionBatch['items'][number]) {
    const result = await client.query(
      `insert into collection_items
       (workspace_id,platform,platform_item_id,creator_id,creator_name,title,description,source_url,published_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       on conflict (workspace_id,platform,platform_item_id) do update set
       creator_id=excluded.creator_id,creator_name=excluded.creator_name,title=excluded.title,
       description=excluded.description,source_url=excluded.source_url,published_at=excluded.published_at,last_seen_at=now()
       returning id,(xmax=0) as created`,
      [this.workspaceId,platform,item.platformItemId,item.creatorId ?? '',item.creatorName ?? '',item.title,
        item.description ?? '',item.sourceUrl,item.publishedAt ?? null],
    )
    await client.query(
      `insert into collection_source_items (source_id,item_id) values ($1,$2)
       on conflict (source_id,item_id) do update set last_seen_at=now()`, [sourceId,result.rows[0].id],
    )
    return result.rows[0].created ? 1 : 0
  }
}

