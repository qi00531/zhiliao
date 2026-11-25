// @vitest-environment node
import Fastify from 'fastify'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../db/migrate'
import { registerWechatRoutes } from '../routes/wechat'
import type { WechatContextAnalyzer } from './context-types'
import { WechatContextRepository } from './context-repository'
import { createWechatContextWorker } from './context-worker'
import type { WechatMessageRecord } from './reader'
import { PostgresWechatStore } from './store'

const describeDatabase = process.env.TEST_DATABASE_URL ? describe : describe.skip
const workspaceId = `wechat-flow-${randomUUID()}`
const sessionId = `flow-${randomUUID()}@chatroom`
const texts = ['材料还是发到群文件', '那我周五之前提交最终版', '另外，明天的会改到下午三点']

let pool: Pool
let store: PostgresWechatStore
let context: WechatContextRepository

function textMessages(): WechatMessageRecord[] {
  const base = Date.now() - 3_600_000
  return texts.map((text, index) => ({
    localId: 100 + index,
    serverId: String(100 + index),
    stableId: `server:${100 + index}`,
    sentAtSeconds: Math.floor((base + index * 15_000) / 1000),
    sentAt: new Date(base + index * 15_000),
    senderId: index === 0 ? 'member-a' : 'member-b',
    kind: 'text',
    localType: 1,
    decodeStatus: 'text',
    text,
  }))
}

function fixtureAnalyzer(seen: string[][]): WechatContextAnalyzer {
  return {
    async analyze(input) {
      seen.push(input.messages.map((message) => message.text))
      const idOf = (text: string) => input.messages.find((message) => message.text === text)?.snapshotId ?? ''
      return {
        model: 'fixture-model',
        rejected: 0,
        items: [
          {
            kind: 'action', title: '周五前提交最终版', detail: '把最终版发到群文件',
            sourceMessageIds: [idOf(texts[0]), idOf(texts[1])], normalizedKey: 'action-1',
          },
          {
            kind: 'notice', title: '明天会议改到下午三点', detail: '会议时间已经调整',
            sourceMessageIds: [idOf(texts[2])], normalizedKey: 'notice-1',
          },
        ],
      }
    },
  }
}

describeDatabase('WeChat context aggregation flow', () => {
  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
    await migrate(pool)
    context = new WechatContextRepository(pool, workspaceId)
    store = new PostgresWechatStore(pool, workspaceId, context)
    await store.authorizeSession({
      authorizationKey: '知了同步测试群-20261124',
      sessionId,
      displayName: '知了同步测试群-20261124',
      matchedBy: 'manual',
    })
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

  it('aggregates three texts after the quiet window and never duplicates them', async () => {
    const messages = textMessages()
    await store.ingest({
      session: {
        authorizationKey: '知了同步测试群-20261124', sessionId,
        displayName: '知了同步测试群-20261124', matchedBy: 'manual',
      },
      messages,
      nextCursor: { sentAtSeconds: messages[2].sentAtSeconds, localId: messages[2].localId },
      now: new Date(),
    })

    const raw = await pool.query<{ content_text: string }>(
      `select snap.content_text
       from wechat_seen_messages s
       join information_snapshots snap on snap.id=s.snapshot_id
       where s.workspace_id=$1 order by s.sent_at asc`,
      [workspaceId],
    )
    expect(raw.rows.map((row) => row.content_text)).toEqual(texts)

    const seen: string[][] = []
    const worker = createWechatContextWorker({ repository: context, analyzer: fixtureAnalyzer(seen), intervalMs: 5_000 })
    await worker.runOnce()
    expect(seen).toEqual([texts])

    const app = Fastify()
    registerWechatRoutes(app, store, context)
    const overview = (await app.inject('/api/wechat/overview')).json()
    expect(overview.insights).toHaveLength(2)
    expect(overview.insights.map((item: { kind: string }) => item.kind)).toEqual(['action', 'notice'])

    const action = overview.insights[0]
    const actionSource = (await app.inject(`/api/wechat/insights/${action.id}`)).json()
    expect(actionSource.sources.map((source: { text: string }) => source.text)).toEqual([
      texts[0],
      texts[1],
    ])

    await worker.runOnce()
    await worker.runOnce()
    const afterReplay = (await app.inject('/api/wechat/overview')).json()
    expect(afterReplay.insights).toHaveLength(2)
    await app.close()
  })
})
