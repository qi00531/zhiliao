// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../db/migrations')

async function read(file: string) {
  return readFile(join(migrationsDir, file), 'utf8')
}

describe('GitHub local migrations', () => {
  it('adds the github information kind', async () => {
    const sql = await read('019_github_information_kind.sql')
    expect(sql).toContain('information_sources_kind_check')
    expect(sql).toContain("'github'")
  })

  it('defines events, objects, batches, insights, and insight sources', async () => {
    const sql = await read('020_github_local.sql')
    for (const table of [
      'github_events',
      'github_objects',
      'github_context_batches',
      'github_context_batch_events',
      'github_insights',
      'github_insight_sources',
    ]) {
      expect(sql).toContain(`create table ${table}`)
    }
  })

  it('deduplicates deliveries per workspace', async () => {
    const sql = await read('020_github_local.sql')
    expect(sql).toContain('unique (workspace_id, delivery_id)')
  })

  it('allows one open batch per object', async () => {
    const sql = await read('020_github_local.sql')
    expect(sql).toContain('github_context_one_open_batch_idx')
    expect(sql).toMatch(/where status = 'open'/)
  })

  it('stores only action or notice insights with bounded text', async () => {
    const sql = await read('020_github_local.sql')
    expect(sql).toContain("kind in ('action', 'notice')")
    expect(sql).toContain('char_length(title) between 1 and 120')
    expect(sql).toContain('char_length(detail) between 1 and 1000')
  })

  it('links insights and sources to saved events and snapshots', async () => {
    const sql = await read('020_github_local.sql')
    expect(sql).toContain('snapshot_id uuid not null references information_snapshots(id)')
    expect(sql).toContain('event_id uuid not null references github_events(id)')
    expect(sql).toContain('create table github_insight_sources')
  })

  it('supports not_configured batches when AI is absent', async () => {
    const sql = await read('021_github_batch_not_configured.sql')
    expect(sql).toContain('github_context_batches_status_check')
    expect(sql).toContain("'not_configured'")
  })
})
