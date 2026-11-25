// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations')

describe('wechat sync migration', () => {
  it('stores only identifiers, cursors and ingest status', async () => {
    const sql = await readFile(join(migrations, '014_wechat_sync.sql'), 'utf8')

    expect(sql).toContain('create table wechat_authorized_sessions')
    expect(sql).toContain('create table wechat_sync_state')
    expect(sql).toContain('create table wechat_seen_messages')
    expect(sql).toContain('create table wechat_poll_runs')
    expect(sql).toContain('baseline_time integer')
    expect(sql).toContain('primary key (workspace_id, authorization_key)')
    expect(sql).toContain('primary key (workspace_id, session_id, stable_id)')
    expect(sql).toContain('snapshot_id uuid references information_snapshots')
    // No key material, raw database bytes or message bodies in this table.
    expect(sql).not.toMatch(/enc_key|hmac|password|cipher/i)
    expect(sql).not.toMatch(/message_content|content_text|raw_db|wal_bytes/i)
  })

  it('extends the information source kind to wechat', async () => {
    const sql = await readFile(join(migrations, '015_wechat_information_kind.sql'), 'utf8')
    expect(sql).toContain("drop constraint if exists information_sources_kind_check")
    expect(sql).toContain("'wechat'")
    expect(sql).toContain("'rss'")
    expect(sql).toContain("'chatgpt'")
  })

  it('stores context batches, grounded insights and source relations', async () => {
    const sql = await readFile(join(migrations, '018_wechat_context_batches.sql'), 'utf8')
    expect(sql).toContain('create table wechat_context_batches')
    expect(sql).toContain('create table wechat_context_batch_messages')
    expect(sql).toContain('create table wechat_insights')
    expect(sql).toContain('create table wechat_insight_sources')
    expect(sql).toContain("check (kind in ('action', 'notice'))")
    expect(sql).toContain('unique (workspace_id, batch_id, normalized_key)')
    expect(sql).toContain('references information_snapshots(id)')
    expect(sql).not.toMatch(/api_key|cipher_key|password/i)
  })
})
