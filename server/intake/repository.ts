import type { Pool } from 'pg'

export interface SnapshotInput {
  kind: 'text' | 'webpage' | 'file'
  canonicalKey: string
  stableKey: string
  title: string
  mimeType: string
  contentText: string
  contentBytes: Buffer | null
  contentSha256: string
  sourceUrl: string | null
  locator: string
  excerpt: string
}

export class IntakeRepository {
  constructor(readonly pool: Pool, readonly workspaceId = 'default') {}

  async saveSnapshot(input: SnapshotInput) {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      const source = await client.query(
        `insert into information_sources (workspace_id, kind, canonical_key, title, original_url)
         values ($1,$2,$3,$4,$5)
         on conflict (workspace_id, canonical_key) do update set title=excluded.title
         returning id`,
        [this.workspaceId, input.kind, input.canonicalKey, input.title, input.sourceUrl],
      )
      const sourceId = source.rows[0].id as string
      const document = await client.query(
        `insert into information_documents (source_id, stable_key, title, mime_type)
         values ($1,$2,$3,$4)
         on conflict (source_id, stable_key) do update set title=excluded.title, mime_type=excluded.mime_type
         returning id`,
        [sourceId, input.stableKey, input.title, input.mimeType],
      )
      const documentId = document.rows[0].id as string
      const snapshot = await client.query(
        `insert into information_snapshots (document_id, content_text, content_bytes, content_sha256)
         values ($1,$2,$3,$4)
         on conflict (document_id, content_sha256) do update set content_sha256=excluded.content_sha256
         returning id, (xmax = 0) as created`,
        [documentId, input.contentText, input.contentBytes, input.contentSha256],
      )
      const snapshotId = snapshot.rows[0].id as string
      await client.query(
        `insert into information_evidence (snapshot_id, source_url, locator, excerpt)
         values ($1,$2,$3,$4)
         on conflict (snapshot_id, coalesce(source_url, ''), locator) do nothing`,
        [snapshotId, input.sourceUrl, input.locator, input.excerpt],
      )
      await client.query('commit')
      return { sourceId, documentId, snapshotId, created: Boolean(snapshot.rows[0].created) }
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  }
}
