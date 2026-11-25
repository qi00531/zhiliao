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
