import type { Pool } from 'pg'
import type { CreatorPostsBatch, FollowingAccountsBatch } from './types'

export class FollowingRepository {
  constructor(private readonly pool: Pool, private readonly workspaceId = 'default') {}

  async ingestAccounts(batch: FollowingAccountsBatch) {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      let created = 0
      for (const account of batch.accounts) {
        const result = await client.query(
          `insert into followed_creators (workspace_id,platform,creator_id,creator_name,profile_url)
           values ($1,$2,$3,$4,$5) on conflict (workspace_id,platform,creator_id) do update set
           creator_name=excluded.creator_name,profile_url=excluded.profile_url,last_seen_at=now()
           returning (xmax=0) as created`,
          [this.workspaceId,batch.platform,account.creatorId,account.creatorName,account.profileUrl],
        )
        if (result.rows[0].created) created += 1
      }
      await client.query(
        `insert into following_sync_state (workspace_id,platform,complete,completed_at)
         values ($1,$2,$3,case when $3 then now() else null end)
         on conflict (workspace_id,platform) do update set
         complete=excluded.complete,
         last_synced_at=now(),completed_at=case when excluded.complete then now() else null end`,
        [this.workspaceId,batch.platform,batch.complete],
      )
      await client.query('commit')
      return { received: batch.accounts.length, created, complete: batch.complete }
    } catch (error) { await client.query('rollback'); throw error } finally { client.release() }
  }

  async ingestPosts(batch: CreatorPostsBatch) {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      const found = await client.query(
        `select id,baseline_complete from followed_creators where workspace_id=$1 and platform=$2 and creator_id=$3 for update`,
        [this.workspaceId,batch.platform,batch.creatorId],
      )
      if (!found.rowCount) throw new Error('CREATOR_NOT_FOLLOWED')
      const creator = found.rows[0]
      let created = 0, updates = 0
      for (const item of batch.items) {
        const stored = await client.query(
          `insert into collection_items
           (workspace_id,platform,platform_item_id,creator_id,creator_name,title,description,source_url,published_at,image_url)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           on conflict (workspace_id,platform,platform_item_id) do update set
           creator_id=excluded.creator_id,creator_name=excluded.creator_name,title=excluded.title,
           image_url=coalesce(excluded.image_url,collection_items.image_url),
           description=excluded.description,source_url=excluded.source_url,published_at=excluded.published_at,last_seen_at=now()
           returning id,(xmax=0) as created`,
          [this.workspaceId,batch.platform,item.platformItemId,batch.creatorId,item.creatorName ?? '',item.title,
            item.description ?? '',item.sourceUrl,item.publishedAt ?? null,item.imageUrl ?? null],
        )
        const relation = await client.query(
          `insert into followed_creator_posts (creator_id,item_id,is_update) values ($1,$2,$3)
           on conflict (creator_id,item_id) do nothing returning is_update`,
          [creator.id,stored.rows[0].id,creator.baseline_complete],
        )
        if (stored.rows[0].created) created += 1
        if (relation.rows[0]?.is_update) updates += 1
      }
      await client.query(
        `update followed_creators set baseline_complete=baseline_complete or $2,last_checked_at=now() where id=$1`,
        [creator.id,batch.complete],
      )
      await client.query('commit')
      return { received: batch.items.length, created, updates, baselineComplete: Boolean(creator.baseline_complete || batch.complete) }
    } catch (error) { await client.query('rollback'); throw error } finally { client.release() }
  }

  async listCreators(platform?: string) {
    const result = await this.pool.query(
      `select id,platform,creator_id,creator_name,profile_url,baseline_complete,last_checked_at
       from followed_creators where workspace_id=$1 and ($2::text is null or platform=$2)
       order by last_seen_at desc`, [this.workspaceId,platform ?? null],
    )
    return result.rows
  }

  async listUpdates(limit = 50) {
    const result = await this.pool.query(
      `select c.platform,c.creator_id,c.creator_name,i.platform_item_id,i.title,i.source_url,i.image_url,i.description,
       i.published_at,p.first_seen_at from followed_creator_posts p
       join followed_creators c on c.id=p.creator_id join collection_items i on i.id=p.item_id
       where c.workspace_id=$1 and p.is_update order by p.first_seen_at desc limit $2`, [this.workspaceId,limit],
    )
    return result.rows
  }
}
