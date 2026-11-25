// @vitest-environment node
import Fastify from 'fastify'
import { describe, expect, it, vi } from 'vitest'
import { registerWechatRoutes } from './wechat'

const createdAt = new Date('2026-11-25T10:00:00Z')

function fakeStores() {
  const insights = [
    { id: 'insight-1', kind: 'action' as const, title: '提交材料', detail: '周五前提交', group: '测试群', createdAt, sourceCount: 2 },
  ]
  const detail = {
    id: 'insight-1', kind: 'action' as const, title: '提交材料', detail: '周五前提交', group: '测试群',
    sources: [
      { snapshotId: 'a', senderId: 'u1', sentAt: createdAt, text: '先说明背景', locator: 'wechat://g/1' },
      { snapshotId: 'b', senderId: 'u2', sentAt: createdAt, text: '周五前提交', locator: 'wechat://g/2' },
    ],
  }
  return {
    store: { latestRun: vi.fn(async () => ({ status: 'idle', finished_at: createdAt, error: null, source_mode: 'encrypted_wal' as const })) },
    insights: {
      listInsights: vi.fn(async () => insights),
      getInsight: vi.fn(async (id: string) => id === 'insight-1' ? detail : null),
      latestBatch: vi.fn(async () => ({
        status: 'completed', model: 'fixture-model', errorCode: null, errorMessage: null, completedAt: createdAt,
      })),
    },
  }
}

function appWith(stores: ReturnType<typeof fakeStores>) {
  const app = Fastify()
  registerWechatRoutes(app, stores.store, stores.insights)
  return app
}

describe('WeChat insight routes', () => {
  it('returns aggregated insights in the overview', async () => {
    const app = appWith(fakeStores())
    const response = await app.inject({ method: 'GET', url: '/api/wechat/overview' })

    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.insights[0]).toMatchObject({ kind: 'action', title: '提交材料', sourceCount: 2 })
    expect(body.messages).toBeUndefined()
    expect(body.analysis).toMatchObject({ status: 'completed', model: 'fixture-model' })
    expect(body.analysis).not.toHaveProperty('apiKey')
    await app.close()
  })

  it('returns the ordered source thread for one insight', async () => {
    const app = appWith(fakeStores())
    const response = await app.inject({ method: 'GET', url: '/api/wechat/insights/insight-1' })

    expect(response.statusCode).toBe(200)
    expect(response.json().sources.map((source: { text: string }) => source.text)).toEqual(['先说明背景', '周五前提交'])
    await app.close()
  })

  it('returns INSIGHT_NOT_FOUND for a missing insight', async () => {
    const app = appWith(fakeStores())
    const response = await app.inject({ method: 'GET', url: '/api/wechat/insights/missing' })

    expect(response.statusCode).toBe(404)
    expect(response.json().error.code).toBe('INSIGHT_NOT_FOUND')
    await app.close()
  })
})
