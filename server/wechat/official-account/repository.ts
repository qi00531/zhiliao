import { createHash, randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { InformationRepository } from '../../information/repository'
import type {
  OfficialAccountCandidate,
  OfficialAccountCursor,
  OfficialAccountNotification,
} from './types'

export interface OfficialArticleBatchItem {
  articleId: string
  role: 'current' | 'context'
  accountId: string
  accountName: string
  title: string
  publishedAt: Date
  sourceUrl: string
}

export interface OfficialArticleBatchInput {
  batchId: string
  goals: Array<{ id: string; title: string }>
  articles: OfficialArticleBatchItem[]
}

export interface OfficialInsightCandidate {
  title: string
  detail: string
  sourceArticleIds: string[]
  normalizedKey: string
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

export class OfficialAccountRepository {
  constructor(
    private readonly pool: Pool,
    private readonly information: Pick<InformationRepository, 'saveSnapshotInTransaction'>,
    private readonly workspaceId = 'default',
  ) {}

  async upsertDiscoveredAccounts(accounts: OfficialAccountCandidate[]) {
    for (const account of accounts) {
      await this.pool.query(
        `insert into wechat_official_accounts(workspace_id,account_id,display_name)
         values($1,$2,$3)
         on conflict (workspace_id,account_id) do update set display_name=excluded.display_name,updated_at=now()`,
        [this.workspaceId, account.accountId, account.displayName],
      )
    }
  }

  async listAccounts() {
    const result = await this.pool.query(
      `select account_id,display_name,selected,selected_at
       from wechat_official_accounts where workspace_id=$1 order by display_name,account_id`,
      [this.workspaceId],
    )
    return result.rows.map((row) => ({
      accountId: row.account_id as string,
      displayName: row.display_name as string,
      selected: Boolean(row.selected),
      selectedAt: row.selected_at as Date | null,
    }))
  }

  async setSelected(accountId: string, selected: boolean, baseline: OfficialAccountCursor | null) {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      const updated = await client.query(
        `update wechat_official_accounts set selected=$3,
         baseline_time=$4,baseline_local_id=$5,selected_at=case when $3 then now() else selected_at end,updated_at=now()
         where workspace_id=$1 and account_id=$2`,
        [this.workspaceId, accountId, selected, baseline?.receivedAtSeconds ?? null, baseline?.localId ?? null],
      )
      if (!updated.rowCount) throw new Error('OFFICIAL_ACCOUNT_NOT_FOUND')
      if (selected && baseline) {
        await client.query(
          `insert into wechat_official_sync_state(workspace_id,account_id,cursor_time,cursor_local_id)
           values($1,$2,$3,$4)
           on conflict (workspace_id,account_id) do update set
             cursor_time=excluded.cursor_time,cursor_local_id=excluded.cursor_local_id,last_error=null,updated_at=now()`,
          [this.workspaceId, accountId, baseline.receivedAtSeconds, baseline.localId],
        )
      }
      await client.query('commit')
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  }

  async getSelectedWithCursors() {
    const result = await this.pool.query(
      `select a.account_id,a.display_name,a.baseline_time,a.baseline_local_id,s.cursor_time,s.cursor_local_id
       from wechat_official_accounts a
       left join wechat_official_sync_state s
         on s.workspace_id=a.workspace_id and s.account_id=a.account_id
       where a.workspace_id=$1 and a.selected order by a.account_id`,
      [this.workspaceId],
    )
    return result.rows.map((row) => ({
      accountId: row.account_id as string,
      displayName: row.display_name as string,
      baseline: row.baseline_time === null ? null : {
        receivedAtSeconds: Number(row.baseline_time),
        localId: Number(row.baseline_local_id),
      },
      cursor: row.cursor_time === null ? null : {
        receivedAtSeconds: Number(row.cursor_time),
        localId: Number(row.cursor_local_id),
      },
    }))
  }

  async ingestNotifications(
    notifications: OfficialAccountNotification[],
    nextCursors: Map<string, OfficialAccountCursor>,
    now = new Date(),
  ) {
    const client = await this.pool.connect()
    let inserted = 0
    try {
      await client.query('begin')
      for (const notification of notifications) {
        const account = await client.query(
          `select display_name from wechat_official_accounts
           where workspace_id=$1 and account_id=$2 and selected for update`,
          [this.workspaceId, notification.accountId],
        )
        if (!account.rowCount) continue
        const displayName = account.rows[0].display_name as string
        for (const article of notification.articles) {
          const exists = await client.query(
            `select id from wechat_official_articles where workspace_id=$1 and account_id=$2 and article_id=$3`,
            [this.workspaceId, article.accountId, article.articleId],
          )
          if (exists.rowCount) {
            if (article.imageUrl) await client.query(
              'update wechat_official_articles set image_url=$4 where workspace_id=$1 and account_id=$2 and article_id=$3 and image_url is distinct from $4',
              [this.workspaceId, article.accountId, article.articleId, article.imageUrl],
            )
            continue
          }
          const metadata = JSON.stringify({
            account: displayName,
            title: article.title,
            publishedAt: article.publishedAt.toISOString(),
            sourceUrl: article.sourceUrl,
          })
          const stored = await this.information.saveSnapshotInTransaction(client, {
            kind: 'wechat',
            canonicalKey: `wechat-official:${article.accountId}`,
            stableKey: `article:${article.articleId}`,
            title: article.title,
            mimeType: 'application/vnd.zhiliao.wechat-official-article+json',
            contentText: metadata,
            contentBytes: null,
            contentSha256: sha256(JSON.stringify({
              accountId: article.accountId,
              articleId: article.articleId,
              title: article.title,
              publishedAt: article.publishedAt.toISOString(),
              sourceUrl: article.sourceUrl,
            })),
            sourceUrl: article.sourceUrl,
            locator: `微信公众号 · ${displayName}`,
            excerpt: article.title,
          }, { enqueueAnalysis: false })
          const articleRow = await client.query(
            `insert into wechat_official_articles(
               workspace_id,account_id,article_id,notification_id,position,title,source_url,
               published_at,received_at,source_table,source_local_id,snapshot_id,image_url)
             values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
             on conflict (workspace_id,account_id,article_id) do nothing returning id`,
            [this.workspaceId, article.accountId, article.articleId, article.notificationId, article.position,
              article.title, article.sourceUrl, article.publishedAt, article.receivedAt, article.sourceTable,
              article.sourceLocalId, stored.snapshotId, article.imageUrl ?? null],
          )
          if (!articleRow.rowCount) continue
          inserted += 1
          await this.addArticleToOpenBatch(client, articleRow.rows[0].id as string, article.receivedAt)
        }
      }
      for (const [accountId, cursor] of nextCursors) {
        await client.query(
          `update wechat_official_sync_state set cursor_time=$3,cursor_local_id=$4,
           last_polled_at=$5,last_error=null,updated_at=$5
           where workspace_id=$1 and account_id=$2`,
          [this.workspaceId, accountId, cursor.receivedAtSeconds, cursor.localId, now],
        )
      }
      await client.query('commit')
      return { inserted }
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  }

  private async addArticleToOpenBatch(client: PoolClient, articleId: string, receivedAt: Date) {
    let batch = await client.query(
      `select id from wechat_official_batches where workspace_id=$1 and status='open' for update`,
      [this.workspaceId],
    )
    if (!batch.rowCount) {
      batch = await client.query(
        `insert into wechat_official_batches(workspace_id,first_article_at,last_article_at,quiet_until)
         values($1,$2::timestamptz,$2::timestamptz,$2::timestamptz+interval '60 seconds') returning id`,
        [this.workspaceId, receivedAt],
      )
    } else {
      await client.query(
        `update wechat_official_batches set last_article_at=greatest(last_article_at,$3),
         quiet_until=greatest(last_article_at,$3)+interval '60 seconds',updated_at=now()
         where workspace_id=$1 and id=$2`,
        [this.workspaceId, batch.rows[0].id, receivedAt],
      )
    }
    await client.query(
      `insert into wechat_official_batch_articles(workspace_id,batch_id,article_id,role,position)
       values($1,$2,$3,'current',
         coalesce((select max(position)+1 from wechat_official_batch_articles where workspace_id=$1 and batch_id=$2),0))
       on conflict do nothing`,
      [this.workspaceId, batch.rows[0].id, articleId],
    )
  }

  async recordPoll(input: {
    status: string; accountsSeen?: number; notificationsSeen?: number; articlesIngested?: number
    decryptMode?: string | null; walFrames?: number; walCommitted?: number; error?: string | null
  }) {
    await this.pool.query(
      `insert into wechat_official_poll_runs(
         workspace_id,status,accounts_seen,notifications_seen,articles_ingested,decrypt_mode,wal_frames,wal_committed,error)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [this.workspaceId, input.status, input.accountsSeen ?? 0, input.notificationsSeen ?? 0,
        input.articlesIngested ?? 0, input.decryptMode ?? null, input.walFrames ?? 0,
        input.walCommitted ?? 0, input.error?.slice(0, 500) ?? null],
    )
  }

  async latestStatus() {
    const [run, selected, success] = await Promise.all([
      this.pool.query(
        `select status,finished_at,error,decrypt_mode,wal_frames,wal_committed
         from wechat_official_poll_runs where workspace_id=$1 order by finished_at desc limit 1`,
        [this.workspaceId],
      ),
      this.pool.query(`select count(*)::int count from wechat_official_accounts where workspace_id=$1 and selected`, [this.workspaceId]),
      this.pool.query(
        `select max(finished_at) last_success_at from wechat_official_poll_runs
         where workspace_id=$1 and status in ('awaiting_selection','baselined','idle','ingested')`,
        [this.workspaceId],
      ),
    ])
    return {
      lastRun: run.rows[0] ?? null,
      selectedCount: Number(selected.rows[0]?.count ?? 0),
      lastSuccessAt: success.rows[0]?.last_success_at as Date | null ?? null,
    }
  }

  async listArticles(options: { accountId?: string; limit?: number; before?: Date } = {}) {
    const limit = Math.min(100, Math.max(1, options.limit ?? 50))
    const result = await this.pool.query(
      `select a.id,a.account_id,o.display_name,a.article_id,a.title,a.source_url,a.image_url,a.published_at,a.received_at,a.position
       from wechat_official_articles a join wechat_official_accounts o
         on o.workspace_id=a.workspace_id and o.account_id=a.account_id
       where a.workspace_id=$1 and ($2::text is null or a.account_id=$2)
         and ($3::timestamptz is null or a.received_at<$3)
       order by a.received_at desc,a.id desc limit $4`,
      [this.workspaceId, options.accountId ?? null, options.before ?? null, limit],
    )
    return result.rows
  }

  async claimBatch(now = new Date()) {
    const result = await this.pool.query(
      `update wechat_official_batches set status='processing',claimed_at=$2,attempt_count=attempt_count+1,updated_at=$2
       where id=(select id from wechat_official_batches
         where workspace_id=$1 and status in ('open','retryable','not_configured') and quiet_until<=$2
         order by created_at for update skip locked limit 1)
       returning id`,
      [this.workspaceId, now],
    )
    return result.rows[0]?.id as string | undefined ?? null
  }

  async loadBatchInput(batchId: string, goals: Array<{ id: string; title: string }>): Promise<OfficialArticleBatchInput> {
    const result = await this.pool.query(
      `select a.id article_id,ba.role,a.account_id,o.display_name account_name,a.title,a.published_at,a.source_url
       from wechat_official_batch_articles ba
       join wechat_official_articles a on a.id=ba.article_id and a.workspace_id=ba.workspace_id
       join wechat_official_accounts o on o.workspace_id=a.workspace_id and o.account_id=a.account_id
       where ba.workspace_id=$1 and ba.batch_id=$2 order by ba.position`,
      [this.workspaceId, batchId],
    )
    return {
      batchId,
      goals,
      articles: result.rows.map((row) => ({
        articleId: row.article_id as string,
        role: row.role as 'current' | 'context',
        accountId: row.account_id as string,
        accountName: row.account_name as string,
        title: row.title as string,
        publishedAt: row.published_at as Date,
        sourceUrl: row.source_url as string,
      })),
    }
  }

  async completeBatch(batchId: string, items: OfficialInsightCandidate[], model: string) {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      for (const item of items) {
        const insightId = randomUUID()
        const inserted = await client.query(
          `insert into wechat_official_insights(id,workspace_id,batch_id,title,detail,normalized_key,model)
           values($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning id`,
          [insightId, this.workspaceId, batchId, item.title, item.detail, item.normalizedKey, model],
        )
        if (!inserted.rowCount) continue
        for (const [position, articleId] of item.sourceArticleIds.entries()) {
          await client.query(
            `insert into wechat_official_insight_sources(workspace_id,insight_id,article_id,position)
             select $1,$2,a.id,$4 from wechat_official_articles a
             join wechat_official_batch_articles ba on ba.article_id=a.id and ba.workspace_id=a.workspace_id
             where a.workspace_id=$1 and a.id=$3 and ba.batch_id=$5 on conflict do nothing`,
            [this.workspaceId, insightId, articleId, position, batchId],
          )
        }
      }
      await client.query(
        `update wechat_official_batches set status=$3,model=$4,completed_at=now(),updated_at=now()
         where workspace_id=$1 and id=$2`,
        [this.workspaceId, batchId, items.length ? 'completed' : 'empty', model],
      )
      await client.query('commit')
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally { client.release() }
  }

  async markBatchFailure(batchId: string, code: string, message: string, retryable: boolean) {
    await this.pool.query(
      `update wechat_official_batches set status=$3,last_error_code=$4,last_error_message=$5,
       quiet_until=case when $4='AI_NOT_CONFIGURED' then now()+interval '60 seconds' else quiet_until end,
       claimed_at=null,updated_at=now()
       where workspace_id=$1 and id=$2`,
      [this.workspaceId, batchId, code === 'AI_NOT_CONFIGURED' ? 'not_configured' : retryable ? 'retryable' : 'failed', code, message.slice(0, 500)],
    )
  }

  async recoverStaleBatches(now = new Date()) {
    await this.pool.query(
      `update wechat_official_batches set status='retryable',claimed_at=null,updated_at=$2
       where workspace_id=$1 and status='processing' and claimed_at<$2::timestamptz-interval '10 minutes'`,
      [this.workspaceId, now],
    )
  }

  async listInsights(limit = 20) {
    const result = await this.pool.query(
      `select i.id,i.title,i.detail,i.created_at,count(s.article_id)::int source_count
       from wechat_official_insights i left join wechat_official_insight_sources s on s.insight_id=i.id and s.workspace_id=i.workspace_id
       where i.workspace_id=$1 group by i.id order by i.created_at desc,i.id limit $2`,
      [this.workspaceId, Math.min(100, Math.max(1, limit))],
    )
    return result.rows
  }

  async getInsight(id: string) {
    const insight = await this.pool.query(
      `select id,title,detail,created_at from wechat_official_insights where workspace_id=$1 and id=$2`,
      [this.workspaceId, id],
    )
    if (!insight.rowCount) return null
    const sources = await this.pool.query(
      `select a.id,a.title,a.source_url,a.image_url,a.published_at,a.received_at,o.display_name account_name
       from wechat_official_insight_sources s join wechat_official_articles a on a.id=s.article_id
       join wechat_official_accounts o on o.workspace_id=a.workspace_id and o.account_id=a.account_id
       where s.workspace_id=$1 and s.insight_id=$2 order by s.position`,
      [this.workspaceId, id],
    )
    return { ...insight.rows[0], sources: sources.rows }
  }
}
