import type { Pool, PoolClient } from 'pg'
import type { KnowledgeSuggestion, KnowledgeTopicDetail, KnowledgeTopicSummary } from './types'

type Queryable = Pool | PoolClient

export class KnowledgeRepository {
  constructor(private readonly pool: Pool, private readonly workspaceId = 'default') {}

  async getSuggestion(snapshotId: string): Promise<KnowledgeSuggestion | null> {
    const result = await this.pool.query(
      `select a.snapshot_id,a.summary,a.categories,a.reusable,a.topic_suggestion,a.relation_reason
       from content_analyses a join content_analysis_jobs j on j.snapshot_id=a.snapshot_id
       where a.snapshot_id=$1 and j.workspace_id=$2 and j.status='completed'`, [snapshotId, this.workspaceId],
    )
    const row = result.rows[0]
    return row ? {
      snapshotId: row.snapshot_id, summary: row.summary, categories: row.categories,
      reusable: row.reusable, topicSuggestion: row.topic_suggestion, relationReason: row.relation_reason,
    } : null
  }

  async listTopics(): Promise<KnowledgeTopicSummary[]> {
    const result = await this.pool.query(
      `select t.id,t.title,t.summary,t.primary_category,count(s.snapshot_id)::int source_count
       from knowledge_topics t left join knowledge_topic_sources s on s.topic_id=t.id
       where t.workspace_id=$1 group by t.id order by t.updated_at desc`, [this.workspaceId],
    )
    return result.rows.map((row) => ({
      id: row.id, title: row.title, summary: row.summary,
      primaryCategory: row.primary_category, sourceCount: row.source_count,
    }))
  }

  private async getTopicFrom(target: Queryable, id: string): Promise<KnowledgeTopicDetail | null> {
    const topic = await target.query(
      `select t.id,t.title,t.summary,t.primary_category,count(s.snapshot_id)::int source_count
       from knowledge_topics t left join knowledge_topic_sources s on s.topic_id=t.id
       where t.id=$1 and t.workspace_id=$2 group by t.id`, [id, this.workspaceId],
    )
    if (!topic.rowCount) return null
    const sources = await target.query(
      `select s.snapshot_id,d.title,src.kind,e.source_url,e.locator,e.excerpt,e.captured_at,s.relation_reason
       from knowledge_topic_sources s join information_snapshots snap on snap.id=s.snapshot_id
       join information_documents d on d.id=snap.document_id join information_sources src on src.id=d.source_id
       left join lateral (
         select source_url,locator,excerpt,captured_at from information_evidence
         where snapshot_id=s.snapshot_id order by captured_at desc limit 1
       ) e on true where s.topic_id=$1 order by s.created_at desc`, [id],
    )
    const row = topic.rows[0]
    return {
      id: row.id, title: row.title, summary: row.summary, primaryCategory: row.primary_category,
      sourceCount: row.source_count,
      sources: sources.rows.map((source) => ({
        snapshotId: source.snapshot_id, title: source.title, kind: source.kind,
        sourceUrl: source.source_url, locator: source.locator ?? '原始内容', excerpt: source.excerpt ?? '',
        capturedAt: source.captured_at, relationReason: source.relation_reason,
      })),
    }
  }

  getTopic(id: string) { return this.getTopicFrom(this.pool, id) }

  async upsertConfirmedTopic(suggestion: KnowledgeSuggestion, topicId?: string) {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      let id = topicId
      if (id) {
        const existing = await client.query(
          'select id from knowledge_topics where id=$1 and workspace_id=$2 for update', [id, this.workspaceId],
        )
        if (!existing.rowCount) throw new Error('TOPIC_NOT_FOUND')
        await client.query(
          `update knowledge_topics set summary=$3,updated_at=now() where id=$1 and workspace_id=$2`,
          [id, this.workspaceId, suggestion.summary],
        )
      } else {
        const title = suggestion.topicSuggestion ?? suggestion.summary.slice(0, 40)
        const topic = await client.query(
          `insert into knowledge_topics (workspace_id,title,summary,primary_category)
           values ($1,$2,$3,$4) on conflict (workspace_id,title) do update
           set summary=excluded.summary,updated_at=now() returning id`,
          [this.workspaceId, title, suggestion.summary, suggestion.categories[0] ?? '未分类'],
        )
        id = topic.rows[0].id
      }
      await client.query(
        `insert into knowledge_topic_sources (topic_id,snapshot_id,relation_reason)
         values ($1,$2,$3) on conflict (topic_id,snapshot_id) do nothing`,
        [id, suggestion.snapshotId, suggestion.relationReason],
      )
      const detail = await this.getTopicFrom(client, id!)
      await client.query('commit')
      return detail!
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally { client.release() }
  }
}
