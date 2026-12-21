import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { startBackend } from '../release/runtime/backend.mjs'

const profile = await mkdtemp(join(tmpdir(), 'zh-sources-'))
const key = randomUUID()
const settings = { COLLECTION_INGEST_KEY: key, AI_BASE_URL: 'http://127.0.0.1:1', AI_API_KEY: 'test', AI_MODEL: 'offline' }
let backend
try {
  backend = await startBackend(profile, settings, 0)
  const origin = 'http://127.0.0.1:' + backend.address.port
  const headers = { 'x-zhiliao-key': key, 'content-type': 'application/json' }
  const body = JSON.stringify({ platform: 'bilibili', collectionKind: 'favorites', externalKey: 'sample',
    items: [{ platformItemId: '1', title: '示例', sourceUrl: 'https://example.org/sample' }] })
  const ingest = (headers) => fetch(origin + '/api/collections/ingest', { method: 'POST', headers, body })
  assert.equal((await ingest({ ...headers, 'x-zhiliao-key': 'wrong' })).status, 401)
  assert.equal((await fetch(origin + '/api/goals', { headers })).status, 404)
  assert.equal((await ingest(headers)).status, 202)
  assert.equal((await ingest(headers)).status, 202)
  assert.equal((await backend.api.inject('/api/ai/status')).json().status, 'not_configured')
  await backend.close()
  backend = undefined
  backend = await startBackend(profile, { ...settings, enableAI: true }, 0)
  assert.equal((await backend.api.inject('/api/collections/status')).json().itemCount, 1)
  assert.equal((await backend.api.inject('/api/ai/status')).json().model, 'offline')
  console.log('Desktop sources passed')
} finally {
  await backend?.close()
  await rm(profile, { recursive: true, force: true })
}
