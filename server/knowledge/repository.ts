import type { Pool, PoolClient } from 'pg'
import type { ChatKnowledgeSuggestion, KnowledgeSuggestion, KnowledgeTopicDetail, KnowledgeTopicSummary } from './types'

type Queryable = Pool | PoolClient

export class KnowledgeRepository {
  constructor(private readonly pool: Pool, private readonly workspaceId = 'default') {}

  async getSuggestion(snapshotId: string): Promise<KnowledgeSuggestion | null> {
    const result = await this.pool.query(
      `select a.snapshot_id,a.summary,a.key_points,a.categories,a.reusable,a.topic_suggestion,a.relation_reason
       from content_analyses a join content_analysis_jobs j on j.snapshot_id=a.snapshot_id
       where a.snapshot_id=$1 and j.workspace_id=$2 and j.status='completed'`, [snapshotId, this.workspaceId],
    )
    const row = result.rows[0]
    return row ? {
      snapshotId: row.snapshot_id, summary: row.summary, keyPoints: row.key_points, categories: row.categories,
      reusable: row.reusable, topicSuggestion: row.topic_suggestion, relationReason: row.relation_reason,
    } : null
  }

  async listChatSuggestions(): Promise<ChatKnowledgeSuggestion[]> {
    const result = await this.pool.query(
      `select snap.id as snapshot_id,d.title,a.summary,a.key_points,a.categories,a.reusable,a.topic_suggestion,
              a.relation_reason,e.source_url,e.locator,e.excerpt,snap.content_text,a.evidence_refs
       from information_sources src join information_documents d on d.source_id=src.id
       join lateral (
         select id,content_text,captured_at from information_snapshots where document_id=d.id order by captured_at desc,id desc limit 1
       ) snap on true
       join content_analyses a on a.snapshot_id=snap.id
       join content_analysis_jobs j on j.snapshot_id=snap.id and j.status='completed'
       left join lateral (
         select source_url,locator,excerpt from information_evidence
         where snapshot_id=snap.id order by captured_at desc limit 1
       ) e on true
       where src.workspace_id=$1 and src.kind='chatgpt' and a.reusable
         and not exists (select 1 from knowledge_topic_sources k where k.snapshot_id=snap.id)
       order by snap.captured_at desc,snap.id desc limit 50`, [this.workspaceId],
    )
    return result.rows.map((row) => ({
      snapshotId: row.snapshot_id, title: row.title, summary: row.summary, keyPoints: row.key_points, categories: row.categories,
      reusable: row.reusable, topicSuggestion: row.topic_suggestion, relationReason: row.relation_reason,
      sourceUrl: row.source_url, locator: row.locator ?? '对话', excerpt: this.evidenceExcerpt(row),
    }))
  }

  async listTopics(): Promise<KnowledgeTopicSummary[]> {
    const result = await this.pool.query(
      `select t.id,t.title,t.summary,t.key_points,t.primary_category,count(s.snapshot_id)::int source_count
       from knowledge_topics t left join knowledge_topic_sources s on s.topic_id=t.id
       where t.workspace_id=$1 group by t.id order by t.updated_at desc`, [this.workspaceId],
    )
    return result.rows.map((row) => ({
      id: row.id, title: row.title, summary: row.summary, keyPoints: row.key_points,
      primaryCategory: row.primary_category, sourceCount: row.source_count,
    }))
  }

  private async getTopicFrom(target: Queryable, id: string): Promise<KnowledgeTopicDetail | null> {
    const topic = await target.query(
      `select t.id,t.title,t.summary,t.key_points,t.primary_category,count(s.snapshot_id)::int source_count
       from knowledge_topics t left join knowledge_topic_sources s on s.topic_id=t.id
       where t.id=$1 and t.workspace_id=$2 group by t.id`, [id, this.workspaceId],
    )
    if (!topic.rowCount) return null
    const sources = await target.query(
      `select s.snapshot_id,d.title,src.kind,e.source_url,e.locator,e.excerpt,e.captured_at,s.relation_reason,
              snap.content_text,a.evidence_refs
       from knowledge_topic_sources s join information_snapshots snap on snap.id=s.snapshot_id
       join information_documents d on d.id=snap.document_id join information_sources src on src.id=d.source_id
       left join content_analyses a on a.snapshot_id=s.snapshot_id
       left join lateral (
         select source_url,locator,excerpt,captured_at from information_evidence
         where snapshot_id=s.snapshot_id order by captured_at desc limit 1
       ) e on true where s.topic_id=$1 order by s.created_at desc`, [id],
    )
    const row = topic.rows[0]
    const sourcePoints = row.key_points?.length ? null : await target.query(`select a.key_points from knowledge_topic_sources s
      join content_analyses a on a.snapshot_id=s.snapshot_id where s.topic_id=$1 and a.key_points <> '[]'::jsonb
      order by s.created_at desc limit 1`, [id])
    const related = await target.query(`select t.id,t.title from knowledge_topic_relations r
      join knowledge_topics t on t.id=case when r.from_topic_id=$1 then r.to_topic_id else r.from_topic_id end
      where (r.from_topic_id=$1 or r.to_topic_id=$1) and t.workspace_id=$2 order by t.title`, [id, this.workspaceId])
    return {
      id: row.id, title: row.title, summary: row.summary, keyPoints: row.key_points?.length ? row.key_points : sourcePoints?.rows[0]?.key_points ?? [], primaryCategory: row.primary_category,
      sourceCount: row.source_count,
      sources: sources.rows.map((source) => ({
        snapshotId: source.snapshot_id, title: source.title, kind: source.kind,
        sourceUrl: source.source_url, locator: source.locator ?? '原始内容', excerpt: source.kind === 'chatgpt' ? this.evidenceExcerpt(source) : source.excerpt ?? '',
        capturedAt: source.captured_at, relationReason: source.relation_reason,
      })),
      related: related.rows,
    }
  }

  getTopic(id: string) { return this.getTopicFrom(this.pool, id) }

  async linkTopics(id: string, relatedId: string) {
    if (id === relatedId) throw new Error('TOPIC_NOT_FOUND')
    const valid = await this.pool.query('select id from knowledge_topics where workspace_id=$1 and id=any($2::uuid[])', [this.workspaceId, [id, relatedId]])
    if (valid.rowCount !== 2) throw new Error('TOPIC_NOT_FOUND')
    await this.pool.query(`insert into knowledge_topic_relations (from_topic_id,to_topic_id,kind)
      values ($1,$2,'supplements') on conflict do nothing`, [id, relatedId])
    return this.getTopic(id)
  }

  private evidenceExcerpt(row: { content_text?: string; evidence_refs?: Array<{ start: number; end: number }>; excerpt?: string }) {
    const ref = row.evidence_refs?.[0]
    const content = row.content_text ?? ''
    if (ref && ref.start >= 0 && ref.end > ref.start && ref.end <= content.length) {
      const boundary = content.lastIndexOf('\n\n', ref.start)
      const start = Math.max(boundary < 0 ? 0 : boundary + 2, ref.start - 180)
      const nextBoundary = content.indexOf('\n\n', ref.end)
      const end = Math.min(nextBoundary < 0 ? content.length : nextBoundary, ref.end + 260, start + 1200)
      return content.slice(start, end).trim()
    }
    return (row.excerpt ?? '').slice(0, 1200).trim()
  }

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
          `update knowledge_topics set summary=$3,key_points=$4::jsonb,updated_at=now() where id=$1 and workspace_id=$2`,
          [id, this.workspaceId, suggestion.summary, JSON.stringify(suggestion.keyPoints ?? [])],
        )
      } else {
        const title = suggestion.topicSuggestion ?? suggestion.summary.slice(0, 40)
        const topic = await client.query(
          `insert into knowledge_topics (workspace_id,title,summary,key_points,primary_category)
           values ($1,$2,$3,$4::jsonb,$5) on conflict (workspace_id,title) do update
           set summary=excluded.summary,key_points=excluded.key_points,updated_at=now() returning id`,
          [this.workspaceId, title, suggestion.summary, JSON.stringify(suggestion.keyPoints ?? []), suggestion.categories[0] ?? '未分类'],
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
