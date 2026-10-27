// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { createPool } from './pool'
import { migrate } from './migrate'

const databaseUrl = process.env.TEST_DATABASE_URL
const describeDatabase = databaseUrl ? describe : describe.skip

describe('information store migration', () => {
  it('defines generic sources, documents, snapshots, and evidence', async () => {
    const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), 'migrations')
    const informationStore = await readFile(join(migrationsDir, '004_information_store.sql'), 'utf8')

    expect(informationStore).toContain('create table information_sources')
    expect(informationStore).toContain('create table information_documents')
    expect(informationStore).toContain('create table information_snapshots')
    expect(informationStore).toContain('create table information_evidence')
    expect(informationStore).toContain('unique (workspace_id, canonical_key)')
    expect(informationStore).toContain('content_sha256')
  })

  it('defines unified analysis jobs and confirmed knowledge topics', async () => {
    const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), 'migrations')
    const unified = await readFile(join(migrationsDir, '005_unified_analysis.sql'), 'utf8')

    expect(unified).toContain('create table content_analysis_jobs')
    expect(unified).toContain('create table content_analyses')
    expect(unified).toContain('create table knowledge_topics')
    expect(unified).toContain('create table knowledge_topic_sources')
    expect(unified).toContain('create table knowledge_topic_relations')
    expect(unified).toContain('snapshot_id uuid not null references information_snapshots')
  })

  it('defines collection monitoring and task chains', async () => {
    const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), 'migrations')
    const sql = await readFile(join(migrationsDir, '006_collection_monitoring.sql'), 'utf8')
    expect(sql).toContain('create table collection_sources')
    expect(sql).toContain('create table collection_items')
    expect(sql).toContain('create table task_chains')
    expect(sql).toContain('create table activity_events')
  })
})

describeDatabase('RSS database schema', () => {
  const pool = databaseUrl ? createPool(databaseUrl) : null
  let client: PoolClient

  beforeAll(async () => {
    client = await pool!.connect()
    await client.query('begin')
    await migrate(client)
  })

  afterAll(async () => {
    await client.query('rollback')
    client.release()
    await pool!.end()
  })

  it('enforces item identity and cascades owned evidence', async () => {
    const sourceId = randomUUID()
    await client.query(
      `insert into rss_sources (id, url, canonical_url, title)
       values ($1, $2, $2, 'Example')`,
      [sourceId, 'https://example.com/feed.xml'],
    )

    const itemId = randomUUID()
    await client.query(
      `insert into rss_items
       (id, source_id, external_id, title, summary_text, current_content_hash)
       values ($1, $2, 'guid:1', 'Entry', '', 'hash')`,
      [itemId, sourceId],
    )

    await client.query('savepoint before_duplicate')
    await expect(client.query(
      `insert into rss_items
       (id, source_id, external_id, title, summary_text, current_content_hash)
       values ($1, $2, 'guid:1', 'Duplicate', '', 'hash-2')`,
      [randomUUID(), sourceId],
    )).rejects.toMatchObject({ code: '23505' })
    await client.query('rollback to savepoint before_duplicate')

    await client.query(
      `insert into rss_evidence (id, item_id, source_id, url, title, excerpt)
       values ($1, $2, $3, 'https://example.com/1', 'Entry', 'Evidence')`,
      [randomUUID(), itemId, sourceId],
    )
    await client.query('delete from rss_sources where id = $1', [sourceId])

    const items = await client.query('select count(*)::int as count from rss_items where source_id=$1', [sourceId])
    const evidence = await client.query('select count(*)::int as count from rss_evidence where source_id=$1', [sourceId])
    expect(items.rows[0].count).toBe(0)
    expect(evidence.rows[0].count).toBe(0)
  })
})
