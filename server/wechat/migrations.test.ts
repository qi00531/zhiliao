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

  it('stores official-account selection, articles, title batches and grounded sources', async () => {
    const sql = await readFile(join(migrations, '022_wechat_official_accounts.sql'), 'utf8')
    for (const table of [
      'wechat_official_accounts', 'wechat_official_sync_state', 'wechat_official_articles',
      'wechat_official_batches', 'wechat_official_batch_articles', 'wechat_official_insights',
      'wechat_official_insight_sources', 'wechat_official_poll_runs',
    ]) expect(sql).toContain(`create table ${table}`)
    expect(sql).toContain('unique (workspace_id, account_id, article_id)')
    expect(sql).toContain('snapshot_id uuid not null unique references information_snapshots')
    expect(sql).toContain("check (status in ('open','processing','completed','empty','retryable','not_configured','failed'))")
    expect(sql).toContain("kind text not null default 'notice' check (kind = 'notice')")
    expect(sql).not.toMatch(/message_content|raw_xml|cipher|password|cookie/i)
  })
})
