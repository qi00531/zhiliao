// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), 'db/migrations')

async function migrationSql() {
  return readFile(join(migrationsDir, '001_github_relay.sql'), 'utf8')
}

describe('GitHub relay migration', () => {
  it('defines clients, install sessions, installations, repositories, deliveries, and tasks', async () => {
    const sql = await migrationSql()
    for (const table of [
      'github_relay_clients',
      'github_install_sessions',
      'github_installations',
      'github_authorized_repositories',
      'github_deliveries',
      'github_relay_tasks',
    ]) {
      expect(sql).toContain(`create table ${table}`)
    }
  })

  it('deduplicates deliveries per workspace', async () => {
    const sql = await migrationSql()
    expect(sql).toContain('unique (workspace_id, delivery_id)')
  })

  it('supports the full task state machine', async () => {
    const sql = await migrationSql()
    for (const status of ['pending', 'leased', 'acknowledged', 'retryable', 'failed', 'expired']) {
      expect(sql).toContain(`'${status}'`)
    }
  })

  it('stores ciphertext, IV, and auth tag but no plaintext payload', async () => {
    const sql = await migrationSql()
    expect(sql).toContain('encrypted_payload')
    expect(sql).toContain('iv bytea')
    expect(sql).toContain('auth_tag bytea')
    expect(sql).not.toMatch(/^\s*(raw_)?payload\s+(text|json|jsonb|bytea)/m)
  })

  it('scopes rows by workspace and keeps only hashed client tokens', async () => {
    const sql = await migrationSql()
    expect(sql).toContain('workspace_id text not null')
    expect(sql).toContain('client_token_hash text not null')
    expect(sql).not.toMatch(/^\s*client_token\s+text/m)
  })

  it('expires tasks seven days after creation', async () => {
    const sql = await migrationSql()
    expect(sql).toContain("interval '7 days'")
  })
})
