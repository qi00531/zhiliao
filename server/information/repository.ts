import type { Pool, PoolClient } from 'pg'

type Queryable = Pool | PoolClient

export interface SnapshotInput {
  kind: 'text' | 'webpage' | 'file' | 'rss' | 'chatgpt' | 'wechat' | 'github' | 'bilibili'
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

export type RssSnapshotInput = SnapshotInput & { kind: 'rss' }

export interface StoredSnapshot {
  sourceId: string
  documentId: string
  snapshotId: string
  created: boolean
}

export class InformationRepository {
  constructor(readonly pool: Pool, readonly workspaceId = 'default') {}

  async enqueueSnapshot(snapshotId: string, analyzable: boolean, target: Queryable = this.pool) {
    const status = analyzable ? 'pending' : 'waiting_for_parser'
    await target.query(
      `insert into content_analysis_jobs (workspace_id, snapshot_id, status)
       values ($1,$2,'${status}') on conflict (snapshot_id, analysis_version) do nothing`,
      [this.workspaceId, snapshotId],
    )
  }

  private async persist(
    target: Queryable,
    input: SnapshotInput,
    options: { enqueueAnalysis?: boolean } = {},
  ): Promise<StoredSnapshot> {
    const source = await target.query(
      `insert into information_sources (workspace_id, kind, canonical_key, title, original_url)
       values ($1,$2,$3,$4,$5)
       on conflict (workspace_id, canonical_key) do update set title=excluded.title
       returning id`,
      [this.workspaceId, input.kind, input.canonicalKey, input.title, input.sourceUrl],
    )
    const sourceId = source.rows[0].id as string
    const document = await target.query(
      `insert into information_documents (source_id, stable_key, title, mime_type)
       values ($1,$2,$3,$4)
       on conflict (source_id, stable_key) do update set title=excluded.title, mime_type=excluded.mime_type
       returning id`,
      [sourceId, input.stableKey, input.title, input.mimeType],
    )
    const documentId = document.rows[0].id as string
    const snapshot = await target.query(
      `insert into information_snapshots (document_id, content_text, content_bytes, content_sha256)
       values ($1,$2,$3,$4)
       on conflict (document_id, content_sha256) do update set content_sha256=excluded.content_sha256
       returning id, (xmax = 0) as created`,
      [documentId, input.contentText, input.contentBytes, input.contentSha256],
    )
    const snapshotId = snapshot.rows[0].id as string
    const created = Boolean(snapshot.rows[0].created)
    await target.query(
      `insert into information_evidence (snapshot_id, source_url, locator, excerpt)
       values ($1,$2,$3,$4)
       on conflict (snapshot_id, coalesce(source_url, ''), locator) do nothing`,
      [snapshotId, input.sourceUrl, input.locator, input.excerpt],
    )
    if (created && options.enqueueAnalysis !== false) {
      await this.enqueueSnapshot(snapshotId, Boolean(input.contentText.trim()), target)
    }
    return { sourceId, documentId, snapshotId, created }
  }

  async saveSnapshot(input: SnapshotInput) {
    const client = await this.pool.connect()
    try {
      await client.query('begin')
      const stored = await this.persist(client, input)
      await client.query('commit')
      return stored
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  }

  saveRssSnapshot(target: Queryable, input: RssSnapshotInput) {
    return this.persist(target, input)
  }

  saveSnapshotInTransaction(
    client: PoolClient,
    input: SnapshotInput,
    options: { enqueueAnalysis?: boolean } = {},
  ) {
    return this.persist(client, input, options)
  }
}
