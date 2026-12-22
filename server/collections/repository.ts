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

  async status() {
    const result = await this.pool.query(
      `select count(distinct s.id)::int source_count,count(distinct i.id)::int item_count
       from collection_sources s
       left join collection_source_items si on si.source_id=s.id
       left join collection_items i on i.id=si.item_id and i.workspace_id=s.workspace_id
       where s.workspace_id=$1`,
      [this.workspaceId],
    )
    const sourceCount = Number(result.rows[0]?.source_count ?? 0)
    return {
      configured: sourceCount > 0,
      sourceCount,
      itemCount: Number(result.rows[0]?.item_count ?? 0),
    }
  }

  async listItems(limit = 50) {
    const result = await this.pool.query(
      `select i.id,i.platform,i.title,i.creator_name,i.source_url,i.image_url,i.published_at,i.description,
       array_agg(distinct s.collection_kind order by s.collection_kind) kinds
       from collection_items i
       join collection_source_items si on si.item_id=i.id
       join collection_sources s on s.id=si.source_id and s.workspace_id=i.workspace_id
       where i.workspace_id=$1 and s.collection_kind in ('favorites','likes')
       group by i.id order by i.last_seen_at desc,i.id limit $2`,
      [this.workspaceId, Math.min(100, Math.max(1, limit))],
    )
    return result.rows.map((row) => ({
      id: row.id as string,
      platform: row.platform as string,
      title: row.title as string,
      creatorName: row.creator_name as string,
      imageUrl: row.image_url as string | null,
      publishedAt: row.published_at as Date | null,
      description: row.description as string,
      sourceUrl: row.source_url as string,
      kinds: row.kinds as string[],
    }))
  }

  private async upsertItem(client: PoolClient, sourceId: string, platform: string, item: CollectionBatch['items'][number]) {
    const result = await client.query(
      `insert into collection_items
       (workspace_id,platform,platform_item_id,creator_id,creator_name,title,description,source_url,published_at,image_url)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (workspace_id,platform,platform_item_id) do update set
       creator_id=excluded.creator_id,creator_name=excluded.creator_name,title=excluded.title,
       image_url=coalesce(excluded.image_url,collection_items.image_url),
       description=excluded.description,source_url=excluded.source_url,published_at=excluded.published_at,last_seen_at=now()
       returning id,(xmax=0) as created`,
      [this.workspaceId,platform,item.platformItemId,item.creatorId ?? '',item.creatorName ?? '',item.title,
        item.description ?? '',item.sourceUrl,item.publishedAt ?? null,item.imageUrl ?? null],
    )
    await client.query(
      `insert into collection_source_items (source_id,item_id) values ($1,$2)
       on conflict (source_id,item_id) do update set last_seen_at=now()`, [sourceId,result.rows[0].id],
    )
    return result.rows[0].created ? 1 : 0
  }
}

