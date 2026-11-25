import type { Pool, PoolClient } from 'pg'

export interface ClaimedWechatBatch {
  batchId: string
  sessionId: string
}

/**
 * Durable WeChat context batches. Batch formation and claim are transactional so
 * concurrent sync workers converge on one open batch per authorized group.
 */
export class WechatContextRepository {
  constructor(readonly pool: Pool, readonly workspaceId = 'default') {}

  async addCurrentMessage(client: PoolClient, input: {
    sessionId: string
    snapshotId: string
    sentAt: Date
  }): Promise<void> {
    const extended = await client.query<{ id: string }>(
      `with selected as (
         select id from wechat_context_batches
         where workspace_id=$1 and session_id=$2 and status='open'
         for update
       ), created as (
         insert into wechat_context_batches
           (workspace_id,session_id,first_message_at,last_message_at,quiet_until)
         select $1,$2,$3,$3,$3 + interval '60 seconds'
         where not exists (select 1 from selected)
         on conflict (workspace_id, session_id) where status='open' do nothing
         returning id
       ), batch as (
         select id from selected union all select id from created
       ), extended as (
         update wechat_context_batches b set
           last_message_at=greatest(b.last_message_at,$3),
           quiet_until=greatest(b.last_message_at,$3) + interval '60 seconds',
           updated_at=now()
         from batch where b.id=batch.id returning b.id
       )
       select id from extended`,
      [this.workspaceId, input.sessionId, input.sentAt],
    )

    let batchId = extended.rows[0]?.id
    if (!batchId) {
      // Another transaction won the partial unique index. Attach to its batch.
      const winner = await client.query<{ id: string }>(
        `select id from wechat_context_batches
         where workspace_id=$1 and session_id=$2 and status='open' limit 1`,
        [this.workspaceId, input.sessionId],
      )
      batchId = winner.rows[0]?.id
      if (!batchId) throw new Error('WECHAT_CONTEXT_BATCH_UNAVAILABLE')
      await client.query(
        `update wechat_context_batches b set
           last_message_at=greatest(b.last_message_at,$3),
           quiet_until=greatest(b.last_message_at,$3) + interval '60 seconds',
           updated_at=now()
         where b.workspace_id=$1 and b.id=$2`,
        [this.workspaceId, batchId, input.sentAt],
      )
    }

    await client.query(
      `insert into wechat_context_batch_messages
         (workspace_id,batch_id,snapshot_id,role,position)
       values ($1,$2,$3,'current',
         coalesce((select max(position)+1 from wechat_context_batch_messages
                   where workspace_id=$1 and batch_id=$2), 0))
       on conflict (workspace_id, batch_id, snapshot_id) do nothing`,
      [this.workspaceId, batchId, input.snapshotId],
    )
  }

  async claimNext(now = new Date()): Promise<ClaimedWechatBatch | null> {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      const due = await client.query<{ id: string; session_id: string }>(
        `select id, session_id from wechat_context_batches
         where workspace_id=$1
           and status in ('open','retryable','not_configured')
           and quiet_until <= $2
           and (status <> 'not_configured' or updated_at <= $2 - interval '60 seconds')
         order by quiet_until, created_at
         for update skip locked
         limit 1`,
        [this.workspaceId, now],
      )
      const row = due.rows[0]
      if (!row) {
        await client.query('commit')
        return null
      }
      await client.query(
        `update wechat_context_batches set
           status='processing',
           claimed_at=$2,
           attempt_count=attempt_count + case when status='not_configured' then 0 else 1 end,
           updated_at=now()
         where workspace_id=$1 and id=$3`,
        [this.workspaceId, now, row.id],
      )
      await client.query('commit')
      return { batchId: row.id, sessionId: row.session_id }
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  }
}
