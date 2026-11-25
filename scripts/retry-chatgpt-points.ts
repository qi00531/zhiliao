import { createPool } from '../server/db/pool'

const pool = createPool()
try {
  const result = await pool.query(`update content_analysis_jobs j
    set status='pending',attempt_count=0,next_attempt_at=now(),last_error_code=null,last_error_message=null,updated_at=now()
    from content_analyses a join information_snapshots s on s.id=a.snapshot_id
    join information_documents d on d.id=s.document_id join information_sources src on src.id=d.source_id
    where j.snapshot_id=a.snapshot_id and src.workspace_id='default' and src.kind='chatgpt'
      and a.key_points='[]'::jsonb and j.status='failed'`)
  console.log(`已排队补充 ${result.rowCount ?? 0} 段聊天要点`)
} finally { await pool.end() }
