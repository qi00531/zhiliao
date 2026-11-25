// @vitest-environment node
import Fastify from 'fastify'
import { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { migrate } from '../db/migrate'
import { registerWechatRoutes } from '../routes/wechat'
import type { WechatMessageRecord } from './reader'
import { PostgresWechatStore } from './store'
import { WechatContextRepository } from './context-repository'

const describeDatabase = process.env.TEST_DATABASE_URL ? describe : describe.skip
const workspaceId = `wechat-test-${randomUUID()}`
const sessionId = 'integration-test@chatroom'
let pool: Pool
let store: PostgresWechatStore
let context: WechatContextRepository

describeDatabase('WeChat PostgreSQL and read API', () => {
  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
    await migrate(pool)
    context = new WechatContextRepository(pool, workspaceId)
    store = new PostgresWechatStore(pool, workspaceId, context)
  })

  afterAll(async () => {
    if (!pool) return
    await pool.query('delete from wechat_context_batches where workspace_id=$1', [workspaceId])
    await pool.query('delete from information_sources where workspace_id=$1', [workspaceId])
    await pool.query('delete from wechat_poll_runs where workspace_id=$1', [workspaceId])
    await pool.query('delete from wechat_seen_messages where workspace_id=$1', [workspaceId])
    await pool.query('delete from wechat_sync_state where workspace_id=$1', [workspaceId])
    await pool.query('delete from wechat_authorized_sessions where workspace_id=$1', [workspaceId])
    await pool.end()
  })

  it('stores only the authorized message once and serves it through the read API', async () => {
    const session = {
      authorizationKey: '测试授权群', sessionId, displayName: '测试授权群', matchedBy: 'nick_name' as const,
    }
    await store.authorizeSession(session)
    await store.saveBaseline(sessionId, { sentAtSeconds: 1_700_000_000, localId: 1 }, new Date())
    const message: WechatMessageRecord = {
      localId: 2, serverId: '3454908121864071582', stableId: 'server:3454908121864071582', sentAtSeconds: 1_700_000_100,
      sentAt: new Date(1_700_000_100_000), senderId: 'synthetic-member', kind: 'text', localType: 1,
      decodeStatus: 'text', text: '合成测试消息',
    }
    const input = { session, messages: [message], nextCursor: { sentAtSeconds: message.sentAtSeconds, localId: 2 }, now: new Date() }
    expect(await store.ingest(input)).toMatchObject({ ingested: 1 })
    expect(await store.ingest(input)).toMatchObject({ ingested: 0, skipped: 1 })
    await store.recordRun(sessionId, { status: 'ingested', session,
      cursor: input.nextCursor, messages: 1, ingested: 1, needsParser: 0, skipped: 0,
      detectionDelayMs: 1000, pages: 1, walFrames: 0 }, 'plain_snapshot')

    const app = Fastify()
    registerWechatRoutes(app, store, context)
    const overview = await app.inject('/api/wechat/overview')
    expect(overview.statusCode).toBe(200)
    expect(overview.json().status).toBe('awaiting_real_sync_verification')
    expect(overview.json().lastRun.source_mode).toBe('plain_snapshot')
    expect(overview.json().insights).toEqual([])
    expect(overview.json().analysis).toMatchObject({ status: 'open' })
    expect(overview.json().messages).toBeUndefined()

    await pool.query('update wechat_authorized_sessions set enabled=false where workspace_id=$1', [workspaceId])
    expect((await app.inject('/api/wechat/overview')).json().insights).toHaveLength(0)
    expect((await app.inject('/api/wechat/insights/11111111-1111-4111-8111-111111111111')).statusCode).toBe(404)
    await app.close()
  })
})
