import type { Pool, PoolClient } from 'pg'
import type { WechatContextAnalysis, WechatContextInput, WechatContextMessage } from './context-types'

export interface ClaimedWechatBatch {
  batchId: string
  sessionId: string
}

export interface WechatInsightSummary {
  id: string
  kind: 'action' | 'notice'
  title: string
  detail: string
  group: string
  createdAt: Date
  sourceCount: number
}

export interface WechatInsightSourceView {
  snapshotId: string
  senderId: string
  sentAt: Date
  text: string
  locator: string
}

export interface WechatInsightDetail {
  id: string
  kind: 'action' | 'notice'
  title: string
  detail: string
  group: string
  sources: WechatInsightSourceView[]
}

export interface WechatLatestBatch {
  status: string
  model: string | null
  errorCode: string | null
  errorMessage: string | null
  completedAt: Date | null
}

interface MemberRow {
  snapshot_id: string
  role: 'current' | 'context'
  sent_at: Date
  sender_id: string
  content_text: string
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
         select $1,$2,$3::timestamptz,$3::timestamptz,$3::timestamptz + interval '60 seconds'
         where not exists (select 1 from selected)
         on conflict (workspace_id, session_id) where status='open' do nothing
         returning id
       ), batch as (
         select id from selected union all select id from created
       ), extended as (
         update wechat_context_batches b set
           last_message_at=greatest(b.last_message_at,$3::timestamptz),
           quiet_until=greatest(b.last_message_at,$3::timestamptz) + interval '60 seconds',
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
           last_message_at=greatest(b.last_message_at,$3::timestamptz),
           quiet_until=greatest(b.last_message_at,$3::timestamptz) + interval '60 seconds',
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
           and quiet_until <= $2::timestamptz
           and (status <> 'not_configured' or updated_at <= $2::timestamptz - interval '60 seconds')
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

  /**
   * Freezes the historical window on first load and returns the batch input in
   * ascending time order. Retries reuse the frozen membership rows.
   */
  async loadInput(batchId: string): Promise<WechatContextInput | null> {
    await this.pool.query(
      `with remaining as (
         select greatest(50 - count(*), 0)::int as capacity
         from wechat_context_batch_messages
         where workspace_id=$1 and batch_id=$2 and role='current'
       ), candidates as (
         select m.snapshot_id,
                row_number() over (order by m.sent_at desc, m.local_id desc) as position
         from wechat_context_batches b
         join wechat_seen_messages m
           on m.workspace_id=b.workspace_id and m.session_id=b.session_id
          and m.ingest_status='ingested' and m.snapshot_id is not null
          and m.sent_at >= b.first_message_at - interval '30 minutes'
          and m.sent_at < b.first_message_at
         where b.workspace_id=$1 and b.id=$2
       )
       insert into wechat_context_batch_messages
         (workspace_id,batch_id,snapshot_id,role,position)
       select $1,$2,c.snapshot_id,'context',c.position
       from candidates c, remaining r
       where c.position <= r.capacity
         and not exists (
           select 1 from wechat_context_batch_messages x
           where x.workspace_id=$1 and x.batch_id=$2 and x.role='context'
         )
       on conflict (workspace_id,batch_id,snapshot_id) do nothing`,
      [this.workspaceId, batchId],
    )

    const batch = await this.pool.query<{ id: string; group_name: string }>(
      `select b.id, coalesce(a.display_name, b.session_id) as group_name
       from wechat_context_batches b
       left join wechat_authorized_sessions a
         on a.workspace_id=b.workspace_id and a.session_id=b.session_id
       where b.workspace_id=$1 and b.id=$2`,
      [this.workspaceId, batchId],
    )
    const header = batch.rows[0]
    if (!header) return null

    const members = await this.pool.query<MemberRow>(
      `select m.snapshot_id, m.role, s.sent_at, s.sender_id, snap.content_text
       from wechat_context_batch_messages m
       join wechat_seen_messages s
         on s.workspace_id=m.workspace_id and s.snapshot_id=m.snapshot_id
       join information_snapshots snap on snap.id=m.snapshot_id
       where m.workspace_id=$1 and m.batch_id=$2
         and (m.role='current' or s.sent_at >= (
           select b.first_message_at - interval '30 minutes'
           from wechat_context_batches b where b.workspace_id=$1 and b.id=$2))
       order by s.sent_at asc, s.local_id asc
       limit 50`,
      [this.workspaceId, batchId],
    )

    const messages: WechatContextMessage[] = members.rows
      .map((row) => ({
        snapshotId: row.snapshot_id,
        sentAt: row.sent_at,
        senderId: row.sender_id,
        text: row.content_text,
        role: row.role,
      }))
      .sort((left, right) => left.sentAt.getTime() - right.sentAt.getTime())

    return { batchId, group: header.group_name, messages }
  }

  async complete(batchId: string, result: WechatContextAnalysis): Promise<void> {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      for (const item of result.items) {
        const inserted = await client.query<{ id: string }>(
          `insert into wechat_insights
             (workspace_id,batch_id,session_id,kind,title,detail,normalized_key,model)
           select $1,b.id,b.session_id,$2,$3,$4,$5,$6
           from wechat_context_batches b
           where b.workspace_id=$1 and b.id=$7
           on conflict (workspace_id,batch_id,normalized_key) do nothing
           returning id`,
          [this.workspaceId, item.kind, item.title, item.detail, item.normalizedKey, result.model, batchId],
        )
        let insightId = inserted.rows[0]?.id
        if (!insightId) {
          const existing = await client.query<{ id: string }>(
            `select id from wechat_insights
             where workspace_id=$1 and batch_id=$2 and normalized_key=$3`,
            [this.workspaceId, batchId, item.normalizedKey],
          )
          insightId = existing.rows[0]?.id
        }
        if (!insightId) continue
        for (const [position, snapshotId] of item.sourceMessageIds.entries()) {
          await client.query(
            `insert into wechat_insight_sources
               (workspace_id,insight_id,snapshot_id,position)
             values ($1,$2,$3,$4)
             on conflict (workspace_id, insight_id, snapshot_id) do nothing`,
            [this.workspaceId, insightId, snapshotId, position],
          )
        }
      }
      const status = result.items.length > 0 ? 'completed' : 'empty'
      await client.query(
        `update wechat_context_batches set
           status='${status}', model=$3, completed_at=now(), claimed_at=null,
           last_error_code=null, last_error_message=null, updated_at=now()
         where workspace_id=$1 and id=$2`,
        [this.workspaceId, batchId, result.model],
      )
      await client.query('commit')
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  }

  async markNotConfigured(batchId: string): Promise<void> {
    await this.pool.query(
      `update wechat_context_batches set
         status='not_configured', claimed_at=null,
         last_error_code='AI_NOT_CONFIGURED', last_error_message='模型尚未配置',
         updated_at=now()
       where workspace_id=$1 and id=$2`,
      [this.workspaceId, batchId],
    )
  }

  async markFailure(batchId: string, code: string, message: string, retryable: boolean): Promise<void> {
    await this.pool.query(
      `update wechat_context_batches set
         status=case when $4 and attempt_count < 3 then 'retryable' else 'failed' end,
         claimed_at=null,
         last_error_code=$2,
         last_error_message=$3,
         updated_at=now()
       where workspace_id=$1 and id=$5`,
      [this.workspaceId, code, message.slice(0, 500), retryable, batchId],
    )
  }

  async recoverStaleClaims(now = new Date()): Promise<number> {
    const result = await this.pool.query(
      `update wechat_context_batches set
         status='retryable', claimed_at=null, updated_at=now()
       where workspace_id=$1 and status='processing'
         and claimed_at < $2::timestamptz - interval '10 minutes'`,
      [this.workspaceId, now],
    )
    return result.rowCount ?? 0
  }

  async listInsights(limit = 20): Promise<WechatInsightSummary[]> {
    const result = await this.pool.query<{
      id: string
      kind: 'action' | 'notice'
      title: string
      detail: string
      group_name: string
      created_at: Date
      source_count: string | number
    }>(
      `select i.id, i.kind, i.title, i.detail,
              a.display_name as group_name,
              i.created_at,
              (select count(*) from wechat_insight_sources s
               where s.workspace_id=i.workspace_id and s.insight_id=i.id) as source_count
       from wechat_insights i
       join wechat_authorized_sessions a
         on a.workspace_id=i.workspace_id and a.session_id=i.session_id and a.enabled
       where i.workspace_id=$1
       order by i.created_at desc, i.kind, i.title, i.detail, i.id
       limit $2`,
      [this.workspaceId, Math.min(Math.max(limit, 1), 50)],
    )
    return result.rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      detail: row.detail,
      group: row.group_name,
      createdAt: row.created_at,
      sourceCount: Number(row.source_count),
    }))
  }

  async getInsight(id: string): Promise<WechatInsightDetail | null> {
    const insight = await this.pool.query<{
      id: string
      kind: 'action' | 'notice'
      title: string
      detail: string
      group_name: string
    }>(
      `select i.id, i.kind, i.title, i.detail, a.display_name as group_name
       from wechat_insights i
       join wechat_authorized_sessions a
         on a.workspace_id=i.workspace_id and a.session_id=i.session_id and a.enabled
       where i.workspace_id=$1 and i.id=$2`,
      [this.workspaceId, id],
    )
    const header = insight.rows[0]
    if (!header) return null

    const sources = await this.pool.query<{
      snapshot_id: string
      sender_id: string
      sent_at: Date
      content_text: string
      locator: string | null
    }>(
      `select src.snapshot_id, s.sender_id, s.sent_at, snap.content_text,
              (select e.locator from information_evidence e
               where e.snapshot_id=src.snapshot_id limit 1) as locator
       from wechat_insight_sources src
       join wechat_seen_messages s
         on s.workspace_id=src.workspace_id and s.snapshot_id=src.snapshot_id
       join information_snapshots snap on snap.id=src.snapshot_id
       where src.workspace_id=$1 and src.insight_id=$2
       order by s.sent_at asc, s.local_id asc`,
      [this.workspaceId, id],
    )

    return {
      id: header.id,
      kind: header.kind,
      title: header.title,
      detail: header.detail,
      group: header.group_name,
      sources: sources.rows.map((row) => ({
        snapshotId: row.snapshot_id,
        senderId: row.sender_id,
        sentAt: row.sent_at,
        text: row.content_text,
        locator: row.locator ?? '',
      })),
    }
  }

  async latestBatch(): Promise<WechatLatestBatch | null> {
    const result = await this.pool.query<{
      status: string
      model: string | null
      last_error_code: string | null
      last_error_message: string | null
      completed_at: Date | null
    }>(
      `select status, model, last_error_code, last_error_message, completed_at
       from wechat_context_batches
       where workspace_id=$1
       order by created_at desc, id desc
       limit 1`,
      [this.workspaceId],
    )
    const row = result.rows[0]
    return row ? {
      status: row.status,
      model: row.model,
      errorCode: row.last_error_code,
      errorMessage: row.last_error_message,
      completedAt: row.completed_at,
    } : null
  }
}
