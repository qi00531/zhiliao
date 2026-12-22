import type { Pool } from 'pg'
import type { SnapshotAnalysisResult } from './types'

export interface AnalysisJob {
  purpose?: 'board'
  jobId: string
  snapshotId: string
  title: string
  contentText: string
  attemptCount: number
  hasAnalysis: boolean
}

export class AnalysisRepository {
  constructor(private readonly pool: Pool, private readonly workspaceId = 'default') {}

  async claimNext(): Promise<AnalysisJob | null> {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      const result = await client.query(
        `select j.id, j.snapshot_id, d.title, s.content_text, j.attempt_count, (src.canonical_key like 'board:%') as board_input,(a.snapshot_id is not null) has_analysis
         from content_analysis_jobs j
         join information_snapshots s on s.id=j.snapshot_id
         join information_documents d on d.id=s.document_id
         join information_sources src on src.id=d.source_id
         left join content_analyses a on a.snapshot_id=j.snapshot_id
         where j.workspace_id=$1 and j.status in ('pending','failed') and j.next_attempt_at <= now()
         order by j.next_attempt_at,j.created_at for update of j skip locked limit 1`, [this.workspaceId],
      )
      const row = result.rows[0]
      if (!row) { await client.query('commit'); return null }
      const updated = await client.query(
        `update content_analysis_jobs set status='processing',attempt_count=attempt_count+1,updated_at=now()
         where id=$1 returning attempt_count`, [row.id],
      )
      await client.query('commit')
      return {
        ...(row.board_input ? { purpose: 'board' as const } : {}),
        jobId: row.id, snapshotId: row.snapshot_id, title: row.title, contentText: row.content_text,
        attemptCount: updated.rows[0].attempt_count, hasAnalysis: row.has_analysis,
      }
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally { client.release() }
  }

  async markCompleted(jobId: string, result: SnapshotAnalysisResult) {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      await client.query(
        `insert into content_analyses
         (snapshot_id,analysis_version,summary,key_points,categories,reusable,topic_suggestion,relation_reason,evidence_refs,model,completed_at)
         select snapshot_id,analysis_version,$2,$9::jsonb,$3::jsonb,$4,$5,$6,$7::jsonb,$8,now()
         from content_analysis_jobs where id=$1
         on conflict (snapshot_id) do update set key_points=excluded.key_points,
         evidence_refs=case when content_analyses.evidence_refs='[]'::jsonb then excluded.evidence_refs else content_analyses.evidence_refs end,
         completed_at=now()`,
        [jobId, result.summary, JSON.stringify(result.categories), result.reusable, result.topicSuggestion,
          result.relationReason, JSON.stringify(result.evidenceRefs), result.model, JSON.stringify(result.keyPoints ?? [])],
      )
      await client.query(
        `update content_analysis_jobs set status='completed',last_error_code=null,last_error_message=null,updated_at=now()
         where id=$1`, [jobId],
      )
      await client.query('commit')
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally { client.release() }
  }

  async markPointsCompleted(jobId: string, keyPoints: string[]) {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      const updated = await client.query(`update content_analyses a set key_points=$2::jsonb,completed_at=now()
        from content_analysis_jobs j where j.id=$1 and a.snapshot_id=j.snapshot_id returning a.snapshot_id`, [jobId, JSON.stringify(keyPoints)])
      if (!updated.rowCount) throw new Error('ANALYSIS_NOT_FOUND')
      await client.query(`update content_analysis_jobs set status='completed',last_error_code=null,last_error_message=null,updated_at=now() where id=$1`, [jobId])
      await client.query('commit')
    } catch (error) { await client.query('rollback'); throw error } finally { client.release() }
  }

  async markFailure(jobId: string, code: string, message: string, retryable: boolean) {
    await this.pool.query(
      `update content_analysis_jobs set status='failed',last_error_code=$2,last_error_message=$3,
       next_attempt_at=case when $4 and attempt_count < 3 then now()+(attempt_count*interval '30 seconds') else 'infinity'::timestamptz end,
       updated_at=now() where id=$1`, [jobId, code, message, retryable],
    )
  }

  async markNotConfigured(jobId: string) {
    await this.pool.query(
      `update content_analysis_jobs set status='not_configured',last_error_code='AI_NOT_CONFIGURED',
       last_error_message='尚未配置 AI',updated_at=now() where id=$1`, [jobId],
    )
  }

  async requeueSnapshot(snapshotId: string) {
    const result = await this.pool.query(
      `update content_analysis_jobs set status='pending',attempt_count=0,next_attempt_at=now(),
       last_error_code=null,last_error_message=null,updated_at=now()
       where snapshot_id=$1 and workspace_id=$2 and status <> 'waiting_for_parser' returning id`,
      [snapshotId, this.workspaceId],
    )
    return Boolean(result.rowCount)
  }

  async getSnapshotAnalysis(snapshotId: string) {
    const result = await this.pool.query(
      `select j.snapshot_id,j.status,j.last_error_code,j.last_error_message,a.summary,a.categories,a.reusable,
       a.topic_suggestion,a.relation_reason,a.evidence_refs,a.model,a.completed_at
       from content_analysis_jobs j left join content_analyses a on a.snapshot_id=j.snapshot_id
       where j.snapshot_id=$1 and j.workspace_id=$2`, [snapshotId, this.workspaceId],
    )
    const row = result.rows[0]
    if (!row) return null
    return {
      snapshotId: row.snapshot_id as string, status: row.status as string,
      lastErrorCode: row.last_error_code as string | null, lastErrorMessage: row.last_error_message as string | null,
      analysis: row.summary ? {
        summary: row.summary as string, categories: row.categories as string[], reusable: row.reusable as boolean,
        topicSuggestion: row.topic_suggestion as string | null, relationReason: row.relation_reason as string,
        evidenceRefs: row.evidence_refs as Array<{ start: number; end: number }>, model: row.model as string,
        completedAt: row.completed_at as Date,
      } : null,
    }
  }
}
