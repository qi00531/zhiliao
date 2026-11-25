import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import type { ChatConversation } from './parse-export'

export interface RecentChatTask {
  id: string; title: string; status: 'suggested' | 'accepted'; conversationTitle: string
  sourceUrl: string | null; locator: string; excerpt: string; createdAt: Date
}

export class ChatgptTasksRepository {
  constructor(private readonly pool: Pool, private readonly workspaceId = 'default') {}

  async needsAnalysis(conversation: ChatConversation) {
    const hash = createHash('sha256').update(conversation.segments.map((segment) => segment.text).join('\n')).digest('hex')
    const result = await this.pool.query(
      'select content_sha256 from chatgpt_task_extractions where workspace_id=$1 and conversation_key=$2',
      [this.workspaceId, `chatgpt:${conversation.id}`],
    )
    return { needed: result.rows[0]?.content_sha256 !== hash, hash }
  }

  async saveAnalysis(conversation: ChatConversation, hash: string, model: string,
    tasks: Array<{ title: string; evidence: string; segmentIndex: number }>, snapshotIds: string[]) {
    const client = await this.pool.connect()
    const key = `chatgpt:${conversation.id}`
    try {
      await client.query('begin')
      await client.query("delete from chatgpt_task_suggestions where workspace_id=$1 and conversation_key=$2 and status='suggested'", [this.workspaceId, key])
      for (const task of tasks) {
        const snapshotId = snapshotIds[task.segmentIndex]
        if (!snapshotId) continue
        await client.query(
          `insert into chatgpt_task_suggestions (workspace_id,conversation_key,snapshot_id,title,evidence_excerpt,source_updated_at)
           values ($1,$2,$3,$4,$5,$6) on conflict (workspace_id,conversation_key,title) do update
           set source_updated_at=excluded.source_updated_at`,
          [this.workspaceId, key, snapshotId, task.title, task.evidence, conversation.updatedAt],
        )
      }
      await client.query(
        `insert into chatgpt_task_extractions (workspace_id,conversation_key,content_sha256,model)
         values ($1,$2,$3,$4) on conflict (workspace_id,conversation_key) do update
         set content_sha256=excluded.content_sha256,model=excluded.model,analyzed_at=now()`,
        [this.workspaceId, key, hash, model],
      )
      await client.query('commit')
    } catch (error) { await client.query('rollback'); throw error }
    finally { client.release() }
  }

  async listRecent(): Promise<RecentChatTask[]> {
    const result = await this.pool.query(
      `select t.id,t.title,t.status,d.title conversation_title,e.source_url,e.locator,t.evidence_excerpt,t.created_at
       from chatgpt_task_suggestions t join information_snapshots snap on snap.id=t.snapshot_id
       join information_documents d on d.id=snap.document_id
       left join lateral (select source_url,locator from information_evidence where snapshot_id=t.snapshot_id limit 1) e on true
       where t.workspace_id=$1 and t.status in ('suggested','accepted')
         and (t.status='accepted' or t.source_updated_at >= now()-interval '7 days')
       order by (t.status='accepted') desc,t.source_updated_at desc nulls last limit 20`, [this.workspaceId],
    )
    return result.rows.map((row) => ({ id: row.id, title: row.title, status: row.status,
      conversationTitle: row.conversation_title, sourceUrl: row.source_url, locator: row.locator ?? '对话',
      excerpt: row.evidence_excerpt, createdAt: row.created_at }))
  }

  async updateStatus(id: string, status: 'accepted' | 'ignored') {
    const result = await this.pool.query(
      "update chatgpt_task_suggestions set status=$3 where id=$1 and workspace_id=$2 and status='suggested' returning id",
      [id, this.workspaceId, status],
    )
    return Boolean(result.rowCount)
  }
}
