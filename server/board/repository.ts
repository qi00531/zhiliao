import type { Pool } from 'pg'
import type { BoardEntry } from '../../src/board/types'
import { InformationRepository } from '../information/repository'
import { sha256 } from '../rss/fingerprint'
import type { SourceRecord } from './sources'

export class BoardRepository {
  constructor(private readonly pool: Pool, private readonly workspaceId = 'default') {}

  async ingest(item: SourceRecord) {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      const content = [item.title, item.description].join('\n\n').trim()
      const information = new InformationRepository(this.pool, this.workspaceId)
      const saved = await information.saveSnapshotInTransaction(client, {
        kind: item.source, canonicalKey: 'board:' + item.source + ':' + item.sourceKey,
        stableKey: item.externalId, title: item.title, mimeType: 'text/plain',
        contentText: content, contentSha256: sha256(content), contentBytes: null,
        sourceUrl: item.sourceUrl, locator: item.sourceLabel, excerpt: item.description.slice(0, 500),
      })
      await client.query(
        `insert into board_entries(document_id,snapshot_id,source_label,source_url,image_url,published_at)
         values ($1,$2,$3,$4,$5,$6)
         on conflict(document_id) do update set snapshot_id=excluded.snapshot_id,
         source_label=excluded.source_label, source_url=excluded.source_url,
         image_url=coalesce(excluded.image_url, board_entries.image_url), published_at=excluded.published_at`,
        [saved.documentId, saved.snapshotId, item.sourceLabel, item.sourceUrl, item.imageUrl, item.publishedAt],
      )
      await client.query('commit')
      return saved
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally { client.release() }
  }

  async list(): Promise<BoardEntry[]> {
    const result = await this.pool.query(
      `select d.id,s.kind as source,d.title,b.source_label as "sourceLabel",b.source_url as "sourceUrl",
       b.image_url as "imageUrl",b.published_at as "publishedAt",j.status,a.summary,coalesce(a.categories,'[]'::jsonb) tags
       from board_entries b join information_documents d on d.id=b.document_id
       join information_sources s on s.id=d.source_id
       join content_analysis_jobs j on j.snapshot_id=b.snapshot_id and j.workspace_id=s.workspace_id and j.analysis_version=1
       left join content_analyses a on a.snapshot_id=b.snapshot_id
       where s.workspace_id=$1 order by b.published_at desc,d.id limit 100`, [this.workspaceId],
    )
    return result.rows.map(r => ({ ...r, publishedAt: r.publishedAt.toISOString() }))
  }
}
