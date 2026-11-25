// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { PostgresWechatStore } from './store'
import type { WechatMessageRecord } from './reader'

function message(overrides: Partial<WechatMessageRecord> = {}): WechatMessageRecord {
  return {
    localId: 1,
    serverId: '100',
    stableId: 'server:100',
    sentAtSeconds: 1_700_000_000,
    sentAt: new Date(1_700_000_000_000),
    senderId: 'wxid_member',
    kind: 'text',
    localType: 1,
    decodeStatus: 'text',
    text: '一条消息',
    ...overrides,
  }
}

function queryMock(options: { duplicateSecond?: boolean; failSnapshot?: boolean; failBatch?: boolean } = {}) {
  let seenInserts = 0
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params })
    if (sql === 'begin' || sql === 'commit' || sql === 'rollback') return { rows: [], rowCount: 0 }
    if (sql.includes('insert into wechat_seen_messages')) {
      seenInserts += 1
      if (seenInserts === 2 && options.duplicateSecond) return { rows: [], rowCount: 0 }
      return { rows: [{ stable_id: 'x' }], rowCount: 1 }
    }
    if (sql.includes('insert into information_sources')) return { rows: [{ id: 'source-1' }], rowCount: 1 }
    if (sql.includes('insert into information_documents')) return { rows: [{ id: 'document-1' }], rowCount: 1 }
    if (sql.includes('insert into information_snapshots')) {
      if (options.failSnapshot) throw new Error('insert failed')
      return { rows: [{ id: 'snapshot-1', created: true }], rowCount: 1 }
    }
    if (sql.includes('insert into information_evidence')) return { rows: [], rowCount: 1 }
    if (sql.includes('insert into content_analysis_jobs')) return { rows: [], rowCount: 1 }
    if (sql.includes('wechat_context_batches')) {
      if (options.failBatch) throw new Error('batch failed')
      return { rows: [{ id: 'batch-1' }], rowCount: 1 }
    }
    if (sql.includes('insert into wechat_context_batch_messages')) return { rows: [], rowCount: 1 }
    return { rows: [], rowCount: 1 }
  })
  return { query, calls, release: vi.fn() }
}

function storeWith(client: ReturnType<typeof queryMock>) {
  const pool = {
    connect: vi.fn(async () => client),
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
  }
  return { store: new PostgresWechatStore(pool as never), pool }
}

describe('PostgresWechatStore.ingest', () => {
  it('writes one snapshot and advances the cursor in the same transaction', async () => {
    const client = queryMock()
    const { store } = storeWith(client)
    const result = await store.ingest({
      session: {
        authorizationKey: 'Future makers黑客松参赛选手群',
        sessionId: '123@chatroom',
        displayName: 'Future makers黑客松参赛选手群',
        matchedBy: 'remark',
      },
      messages: [message()],
      nextCursor: { sentAtSeconds: 1_700_000_000, localId: 1 },
      now: new Date(1_700_000_100_000),
    })

    expect(result).toEqual({ ingested: 1, needsParser: 0, skipped: 0 })
    expect(client.calls.map((call) => call.sql)).toContain('begin')
    expect(client.calls.map((call) => call.sql)).toContain('commit')
    const snapshotCall = client.calls.find((call) => call.sql.includes('insert into information_snapshots'))
    expect(snapshotCall?.params?.[1]).toBe('一条消息')
    const membershipCalls = client.calls.filter((call) => call.sql.includes('insert into wechat_context_batch_messages'))
    expect(membershipCalls).toHaveLength(1)
    expect(membershipCalls[0].params).toEqual(['default', 'batch-1', 'snapshot-1'])
    const membershipIndex = client.calls.findIndex((call) => call.sql.includes('insert into wechat_context_batch_messages'))
    const cursorIndex = client.calls.findIndex((call) => call.sql.includes('update wechat_sync_state'))
    expect(membershipIndex).toBeGreaterThan(-1)
    expect(membershipIndex).toBeLessThan(cursorIndex)
    const cursorCall = client.calls.find((call) => call.sql.includes('update wechat_sync_state'))
    expect(cursorCall?.params).toEqual(['default', '123@chatroom', 1_700_000_000, 1, new Date(1_700_000_100_000)])
  })

  it('does not create a second snapshot for a repeated scan', async () => {
    const client = queryMock({ duplicateSecond: true })
    const { store } = storeWith(client)
    const result = await store.ingest({
      session: {
        authorizationKey: 'group',
        sessionId: '123@chatroom',
        displayName: 'group',
        matchedBy: 'remark',
      },
      messages: [message(), message()],
      nextCursor: { sentAtSeconds: 1_700_000_000, localId: 2 },
      now: new Date(1_700_000_100_000),
    })

    expect(result).toEqual({ ingested: 1, needsParser: 0, skipped: 1 })
    expect(client.calls.filter((call) => call.sql.includes('insert into information_snapshots'))).toHaveLength(1)
    expect(client.calls.filter((call) => call.sql.includes('insert into wechat_context_batch_messages'))).toHaveLength(1)
  })

  it('records non-text messages without a snapshot', async () => {
    const client = queryMock()
    const { store } = storeWith(client)
    const result = await store.ingest({
      session: {
        authorizationKey: 'group',
        sessionId: '123@chatroom',
        displayName: 'group',
        matchedBy: 'remark',
      },
      messages: [message({ kind: 'image', localType: 3, stableId: 'server:200', serverId: '200', decodeStatus: 'unsupported_type', text: null })],
      nextCursor: { sentAtSeconds: 1_700_000_000, localId: 2 },
      now: new Date(1_700_000_100_000),
    })

    expect(result).toEqual({ ingested: 0, needsParser: 1, skipped: 0 })
    expect(client.calls.some((call) => call.sql.includes('insert into information_snapshots'))).toBe(false)
  })

  it('rolls back and does not advance the cursor when persistence fails', async () => {
    const client = queryMock({ failSnapshot: true })
    const { store } = storeWith(client)

    await expect(store.ingest({
      session: {
        authorizationKey: 'group',
        sessionId: '123@chatroom',
        displayName: 'group',
        matchedBy: 'remark',
      },
      messages: [message()],
      nextCursor: { sentAtSeconds: 1_700_000_000, localId: 1 },
      now: new Date(1_700_000_100_000),
    })).rejects.toThrow('insert failed')

    expect(client.calls.map((call) => call.sql)).toContain('rollback')
    expect(client.calls.map((call) => call.sql)).not.toContain('commit')
    expect(client.calls.some((call) => call.sql.includes('update wechat_sync_state'))).toBe(false)
  })

  it('rolls back the snapshot and cursor when batch membership fails', async () => {
    const client = queryMock({ failBatch: true })
    const { store } = storeWith(client)

    await expect(store.ingest({
      session: {
        authorizationKey: 'group',
        sessionId: '123@chatroom',
        displayName: 'group',
        matchedBy: 'remark',
      },
      messages: [message()],
      nextCursor: { sentAtSeconds: 1_700_000_000, localId: 1 },
      now: new Date(1_700_000_100_000),
    })).rejects.toThrow('batch failed')

    expect(client.calls.map((call) => call.sql)).toContain('rollback')
    expect(client.calls.map((call) => call.sql)).not.toContain('commit')
    expect(client.calls.some((call) => call.sql.includes('update wechat_sync_state'))).toBe(false)
  })
})

describe('PostgresWechatStore cursor helpers', () => {
  it('returns null until a baseline cursor exists', async () => {
    const pool = { query: vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [{ cursor_time: null, cursor_local_id: null, baseline_time: null, baselined_at: null, last_polled_at: null }] })) }
    const store = new PostgresWechatStore(pool as never)
    await expect(store.getCursor('123@chatroom')).resolves.toBeNull()
  })

  it('stores the baseline message time as the lookback floor', async () => {
    const pool = { query: vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] })) }
    const store = new PostgresWechatStore(pool as never)
    await store.saveBaseline('123@chatroom', { sentAtSeconds: 1_700_000_000, localId: 7 }, new Date(1_700_000_100_000))

    const [sql, params] = pool.query.mock.calls[0]
    expect(String(sql)).toContain('baseline_time')
    expect(params).toEqual(['default', '123@chatroom', 1_700_000_000, 7, new Date(1_700_000_100_000)])
  })

  it('records failures without moving the cursor', async () => {
    const pool = { query: vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [] })) }
    const store = new PostgresWechatStore(pool as never)
    await store.recordFailure('123@chatroom', 'snapshot_unstable')
    const [sql, params] = pool.query.mock.calls[0]
    expect(String(sql)).toContain('last_error')
    expect(String(sql)).not.toContain('cursor_time')
    expect(params).toEqual(['default', '123@chatroom', 'snapshot_unstable'])
  })
})
