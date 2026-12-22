import { BoardRepository } from '../server/board/repository'
import { AnalysisRepository } from '../server/analysis/repository'
import { listenForCollections, watchSnapshots } from './sources.mjs'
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

export async function startBackend(profile, settings = {}, port = 8787) {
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
  let bridge, snapshots, api
  async function close() {
    try {
      await bridge?.close()
      await snapshots?.stop()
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
    const config = readConfig({
      DATABASE_URL: 'embedded', COLLECTION_INGEST_KEY: settings.COLLECTION_INGEST_KEY || randomUUID(),
      ...(settings.enableAI && { AI_BASE_URL: settings.AI_BASE_URL, AI_MODEL: settings.AI_MODEL, AI_API_KEY: settings.AI_API_KEY }),
    })
    api = await initializeApp(config, pool, false, Boolean(config.ai))
    await api.ready()
    if (settings.COLLECTION_INGEST_KEY) {
      try {
        bridge = await listenForCollections(api, config.collectionIngestKey, port)
      } catch (error) {
        if (error.code !== 'EADDRINUSE') throw error
      }
    }
    snapshots = watchSnapshots(pool, settings)
    return { api, close, snapshots, board: new BoardRepository(pool), analyses: new AnalysisRepository(pool), address: bridge?.server.address() }
  } catch (error) {
    await close()
    throw error
  }
}
