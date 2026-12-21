import { Socket } from 'node:net'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { Pool } from 'pg'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initializeApp } from '../server/bootstrap'
import { readConfig } from '../server/config'

export async function startBackend(profile) {
  const db = await PGlite.create(join(profile, 'database'))
  const dir = process.platform === 'win32' ? null : await mkdtemp(join(tmpdir(), 'zh-'))
  const path = dir ? join(dir, '.s.PGSQL.5432') : '\\\\.\\pipe\\zhiliao-' + randomUUID()
  const socket = new PGLiteSocketServer({ db, path })
  // pg only recognizes Unix socket directories. Route its connect call to the Windows pipe.
  class PipeSocket extends Socket {
    connect() { return super.connect(path) }
  }
  const pool = new Pool({
    ...(dir ? { host: dir, port: 5432 } : { stream: () => new PipeSocket() }),
    user: 'postgres', database: 'postgres',
    max: 1, idleTimeoutMillis: 0, ssl: false,
  })
  let api
  async function close() {
    try {
      if (api) await api.close()
      else await pool.end()
    } finally {
      await socket.stop()
      await db.close()
      if (dir) await rm(dir, { recursive: true, force: true })
    }
  }
  try {
    await socket.start()
    const config = readConfig({ DATABASE_URL: 'embedded', COLLECTION_INGEST_KEY: randomUUID() })
    api = await initializeApp(config, pool, false)
    await api.ready()
    return { api, close }
  } catch (error) {
    await close()
    throw error
  }
}
