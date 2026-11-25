// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { WechatContextRepository } from './context-repository'

function fakeClient(results: Array<{ rows: unknown[]; rowCount?: number }> = []) {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  let next = 0
  const query = async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params })
    if (sql === 'begin' || sql === 'commit' || sql === 'rollback') return { rows: [], rowCount: 0 }
    const result = results[next++] ?? { rows: [], rowCount: 0 }
    return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length }
  }
  return { calls, query, release: () => {} }
}

function fakePool(client: ReturnType<typeof fakeClient>) {
  return { connect: async () => client, query: client.query } as never
}

describe('WechatContextRepository batch formation', () => {
  it('extends one open batch to 60 seconds after the latest message', async () => {
    const client = fakeClient([
      { rows: [{ id: '11111111-1111-4111-8111-111111111111' }] },
      { rows: [] },
    ])
    const repository = new WechatContextRepository(fakePool(client), 'default')
    await repository.addCurrentMessage(client as never, {
      sessionId: 'group@chatroom', snapshotId: '22222222-2222-4222-8222-222222222222',
      sentAt: new Date('2026-11-25T10:00:00Z'),
    })
    expect(client.calls[0].sql).toContain("interval '60 seconds'")
    expect(client.calls[1].params).toContain('22222222-2222-4222-8222-222222222222')
  })

  it('claims only expired open or retryable batches with skip locked', async () => {
    const client = fakeClient([{ rows: [{ id: 'batch-1', session_id: 'group@chatroom' }] }])
    const repository = new WechatContextRepository(fakePool(client), 'default')
    const claim = await repository.claimNext(new Date('2026-11-25T10:01:01Z'))
    expect(claim).toEqual({ batchId: 'batch-1', sessionId: 'group@chatroom' })
    expect(client.calls[1].sql).toContain('for update skip locked')
    expect(client.calls[1].sql).toContain('quiet_until <= $2')
    expect(client.calls.map((call) => call.sql)).toContain('commit')
  })

  it('returns null when no batch is due', async () => {
    const client = fakeClient([{ rows: [] }])
    const repository = new WechatContextRepository(fakePool(client), 'default')
    await expect(repository.claimNext(new Date('2026-11-25T10:01:01Z'))).resolves.toBeNull()
    expect(client.calls.map((call) => call.sql)).toContain('commit')
  })
})

describe('WechatContextRepository context and completion', () => {
  it('loads current messages plus prior 30-minute context up to 50 total', async () => {
    const rows = Array.from({ length: 50 }, (_, index) => ({
      snapshot_id: `${String(index).padStart(8, '0')}-1111-4111-8111-111111111111`,
      role: index >= 47 ? 'current' : 'context',
      sent_at: new Date(Date.UTC(2026, 10, 25, 10, 0, 0) - (49 - index) * 1000),
      sender_id: 'member',
      content_text: `消息 ${index}`,
    }))
    const client = fakeClient([
      { rows: [] },
      { rows: [{ id: 'batch-1', group_name: '测试群' }] },
      { rows, rowCount: rows.length },
    ])
    const repository = new WechatContextRepository(fakePool(client), 'default')
    const input = await repository.loadInput('batch-1')

    expect(input).not.toBeNull()
    expect(input!.messages).toHaveLength(50)
    expect(input!.messages[0].sentAt <= input!.messages[49].sentAt).toBe(true)
    expect(input!.messages.filter((message) => message.role === 'current')).toHaveLength(3)
    expect(input!.group).toBe('测试群')
    const lastSql = client.calls[client.calls.length - 1].sql
    expect(lastSql).toContain("interval '30 minutes'")
    expect(lastSql).toContain('limit 50')
  })

  it('stores each result and its ordered source snapshots atomically', async () => {
    const client = fakeClient([
      { rows: [{ id: 'insight-1' }] },
    ])
    const repository = new WechatContextRepository(fakePool(client), 'default')
    await repository.complete('batch-1', {
      model: 'fixture-model', rejected: 0,
      items: [{ kind: 'action', title: '提交材料', detail: '周五前提交',
        sourceMessageIds: ['11111111-1111-4111-8111-111111111111'], normalizedKey: 'key-a' }],
    })

    const sqlCalls = client.calls.map((call) => call.sql)
    expect(sqlCalls).toContainEqual(expect.stringContaining('insert into wechat_insights'))
    expect(sqlCalls).toContainEqual(expect.stringContaining('insert into wechat_insight_sources'))
    expect(sqlCalls).toContainEqual(expect.stringContaining("status='completed'"))
    expect(sqlCalls).toContain('commit')
    const sourceCall = client.calls.find((call) => call.sql.includes('insert into wechat_insight_sources'))
    expect(sourceCall?.params).toEqual(['default', 'insight-1', '11111111-1111-4111-8111-111111111111', 0])
  })

  it('marks an empty valid result without creating insight rows', async () => {
    const client = fakeClient()
    const repository = new WechatContextRepository(fakePool(client), 'default')
    await repository.complete('batch-1', { model: 'fixture-model', rejected: 0, items: [] })

    const sqlCalls = client.calls.map((call) => call.sql)
    expect(sqlCalls).not.toContainEqual(expect.stringContaining('insert into wechat_insights'))
    expect(sqlCalls).toContainEqual(expect.stringContaining("status='empty'"))
  })

  it('marks failures as retryable only within the attempt limit', async () => {
    const client = fakeClient()
    const repository = new WechatContextRepository(fakePool(client), 'default')
    await repository.markFailure('batch-1', 'AI_TIMEOUT', 'x'.repeat(600), true)

    const [sql, params] = [client.calls[0].sql, client.calls[0].params]
    expect(sql).toContain('attempt_count < 3')
    expect(sql).toContain("'retryable'")
    expect(sql).toContain("'failed'")
    expect(params).toEqual(['default', 'AI_TIMEOUT', 'x'.repeat(500), true, 'batch-1'])
  })

  it('keeps an unconfigured batch for later re-queueing', async () => {
    const client = fakeClient()
    const repository = new WechatContextRepository(fakePool(client), 'default')
    await repository.markNotConfigured('batch-1')

    expect(client.calls[0].sql).toContain("status='not_configured'")
    expect(client.calls[0].params).toEqual(['default', 'batch-1'])
  })

  it('recovers stale processing claims after ten minutes', async () => {
    const client = fakeClient([{ rows: [], rowCount: 2 }])
    const repository = new WechatContextRepository(fakePool(client), 'default')
    await expect(repository.recoverStaleClaims(new Date('2026-11-25T10:00:00Z'))).resolves.toBe(2)

    expect(client.calls[0].sql).toContain("status='processing'")
    expect(client.calls[0].sql).toContain("interval '10 minutes'")
    expect(client.calls[0].sql).toContain("status='retryable'")
  })
})

describe('WechatContextRepository insight reads', () => {
  it('lists newest insights first with their source counts', async () => {
    const createdAt = new Date('2026-11-25T10:00:00Z')
    const client = fakeClient([{ rows: [{
      id: 'insight-1', kind: 'action', title: '提交材料', detail: '周五前提交',
      group_name: '测试群', created_at: createdAt, source_count: '2',
    }] }])
    const repository = new WechatContextRepository(fakePool(client), 'default')

    const insights = await repository.listInsights()

    expect(insights).toEqual([{
      id: 'insight-1', kind: 'action', title: '提交材料', detail: '周五前提交',
      group: '测试群', createdAt, sourceCount: 2,
    }])
    expect(client.calls[0].sql).toContain('order by i.created_at desc')
    expect(client.calls[0].sql).toContain('a.enabled')
    expect(client.calls[0].params).toEqual(['default', 20])
  })

  it('returns one insight with its sources ordered by message time', async () => {
    const sentAt = new Date('2026-11-25T10:00:00Z')
    const client = fakeClient([
      { rows: [{ id: 'insight-1', kind: 'notice', title: '会议改到三点', detail: '时间已调整', group_name: '测试群' }] },
      { rows: [
        { snapshot_id: '11111111-1111-4111-8111-111111111111', sender_id: 'u1', sent_at: sentAt, content_text: '先说明背景', locator: 'wechat://g/1' },
      ] },
    ])
    const repository = new WechatContextRepository(fakePool(client), 'default')

    const insight = await repository.getInsight('insight-1')

    expect(insight).toMatchObject({ id: 'insight-1', kind: 'notice', group: '测试群' })
    expect(insight?.sources[0]).toEqual({
      snapshotId: '11111111-1111-4111-8111-111111111111', senderId: 'u1', sentAt,
      text: '先说明背景', locator: 'wechat://g/1',
    })
    expect(client.calls[1].sql).toContain('order by s.sent_at asc, s.local_id asc')
  })

  it('returns null for an unknown or revoked insight', async () => {
    const client = fakeClient([{ rows: [] }])
    const repository = new WechatContextRepository(fakePool(client), 'default')
    await expect(repository.getInsight('missing')).resolves.toBeNull()
  })

  it('exposes the latest batch status without secrets', async () => {
    const completedAt = new Date('2026-11-25T10:02:00Z')
    const client = fakeClient([{ rows: [{
      status: 'failed', model: 'fixture-model', last_error_code: 'AI_TIMEOUT',
      last_error_message: '模型请求超时', completed_at: completedAt,
    }] }])
    const repository = new WechatContextRepository(fakePool(client), 'default')

    await expect(repository.latestBatch()).resolves.toEqual({
      status: 'failed', model: 'fixture-model', errorCode: 'AI_TIMEOUT',
      errorMessage: '模型请求超时', completedAt,
    })
    expect(client.calls[0].sql).not.toContain('api_key')
  })
})
