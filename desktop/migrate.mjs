// Import an offline PostgreSQL clone into a new desktop profile. Never merge or overwrite.
import { execFileSync } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const [container, destination] = process.argv.slice(2)
if (!container || !destination) throw Error('Usage: node desktop/migrate.mjs <offline-container> <profile>')
const profile = resolve(destination)
const target = join(profile, 'database')
async function assertEmpty() {
  try {
    await lstat(target)
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  throw Error('Destination database exists. Refusing to overwrite.')
}
await assertEmpty()
function read(sql) {
  return execFileSync('docker', ['exec', '-e', 'PGOPTIONS=-c default_transaction_read_only=on',
    container, 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'zhiliao', '-c', sql],
  { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 }).trim()
}
const versions = (await readdir('server/db/migrations')).filter(x => x.endsWith('.sql')).sort()
const sourceVersions = read('select version from schema_migrations order by version').split('\n')
const extra = versions.slice(sourceVersions.length)
if (sourceVersions.some((v, i) => v !== versions[i]) || extra.some(v => !['023_source_images.sql', '024_board_entries.sql'].includes(v))) {
  throw Error('Source migration versions differ from this checkout')
}
await mkdir(profile, { recursive: true, mode: 0o700 })
const temp = await mkdtemp(join(profile, '.import-'))
try {
  const db = await PGlite.create(temp)
  try {
    await db.transaction(async tx => {
      for (const file of sourceVersions) await tx.exec(await readFile(join('server/db/migrations', file), 'utf8'))
      const tables = (await tx.query("select tablename from pg_tables where schemaname='public'")).rows.map(r => r.tablename)
      const edges = (await tx.query(`select conrelid::regclass::text child, confrelid::regclass::text parent
        from pg_constraint where contype='f' and conrelid<>confrelid`)).rows
      const pending = new Set(tables)
      while (pending.size) {
        const table = tables.find(t => pending.has(t) && !edges.some(e => e.child === t && pending.has(e.parent)))
        if (!table || !/^[a-z_]+$/.test(table)) throw Error('Unsupported table dependency')
        // Preserve bigint, bytea and timestamps without round-tripping them through JS numbers.
        const data = read(`select count(*),coalesce(json_agg(t),'[]') from public.${table} t`)
        const split = data.indexOf('|')
        const count = Number(data.slice(0, split))
        if (count) {
          await tx.query(`insert into ${table} select * from json_populate_recordset(null::${table},$1::json)`, [data.slice(split + 1)])
        }
        const result = await tx.query(`select count(*)::int n from ${table}`)
        if (result.rows[0].n !== count) throw Error('Invalid count for ' + table)
        pending.delete(table)
        if (count) console.log(table, count)
      }

      for (const version of extra) {
        await tx.exec(await readFile(join('server/db/migrations', version), 'utf8'))
        await tx.query('insert into schema_migrations(version) values ($1)', [version])
      }
      console.log('Verified source tables:', tables.length)
    })
  } finally {
    await db.close()
  }
  await assertEmpty()
  await rename(temp, target)
} catch (error) {
  await rm(temp, { recursive: true, force: true })
  console.error('Import failed:', error.code || error.name, error.message.slice(0, 130))
  process.exitCode = 1
}
