import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Pool, type PoolClient } from 'pg'

type Queryable = {
  query(text: string, values?: unknown[]): Promise<{ rowCount: number | null }>
}

const migrationsDirectory = join(dirname(fileURLToPath(import.meta.url)), '../github-relay/db/migrations')
const ADVISORY_LOCK_ID = 2_026_112_501

async function applyMigrations(target: Queryable) {
  await target.query(`create table if not exists github_relay_schema_migrations (
    version text primary key,
    applied_at timestamptz not null default now()
  )`)

  const files = (await readdir(migrationsDirectory))
    .filter((file) => file.endsWith('.sql'))
    .sort()

  for (const file of files) {
    const seen = await target.query('select 1 from github_relay_schema_migrations where version = $1', [file])
    if (seen.rowCount) continue
    await target.query(await readFile(join(migrationsDirectory, file), 'utf8'))
    await target.query('insert into github_relay_schema_migrations (version) values ($1)', [file])
  }
}

export async function migrateGithubRelay(target: Pool | PoolClient) {
  if (!(target instanceof Pool)) {
    await applyMigrations(target)
    return
  }

  const client = await target.connect()
  try {
    await client.query('select pg_advisory_lock($1)', [ADVISORY_LOCK_ID])
    await client.query('begin')
    await applyMigrations(client)
    await client.query('commit')
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    await client.query('select pg_advisory_unlock($1)', [ADVISORY_LOCK_ID])
    client.release()
  }
}

async function main() {
  const databaseUrl = process.env.GITHUB_RELAY_DATABASE_URL_UNPOOLED
    ?? process.env.GITHUB_RELAY_DATABASE_URL
  if (!databaseUrl) throw new Error('GITHUB_RELAY_DATABASE_URL_UNPOOLED or GITHUB_RELAY_DATABASE_URL is required')
  const pool = new Pool({ connectionString: databaseUrl })
  try {
    await migrateGithubRelay(pool)
  } finally {
    await pool.end()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
