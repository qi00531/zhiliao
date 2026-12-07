// @vitest-environment node
import Fastify from 'fastify'
import { describe, expect, it, vi } from 'vitest'
import { registerWechatOfficialAccountRoutes } from './wechat-official-accounts'

function setup() {
  const repository = {
    latestStatus: vi.fn(async () => ({ lastRun: { status: 'idle', error: '/private/db secret' }, selectedCount: 1, lastSuccessAt: new Date('2026-12-07T01:00:00Z') })),
    listAccounts: vi.fn(async () => [{ accountId: 'gh_test', displayName: '测试号', selected: true, selectedAt: new Date() }]),
    setSelected: vi.fn(async () => {}),
    listArticles: vi.fn(async () => [{ id: 'a1', account_id: 'gh_test', display_name: '测试号', article_id: 'biz:1:1', title: '更新', source_url: 'https://mp.weixin.qq.com/s/a', published_at: new Date('2026-12-07'), received_at: new Date('2026-12-07'), position: 1 }]),
    listInsights: vi.fn(async () => [{ id: '11111111-1111-4111-8111-111111111111', title: '需要知道', detail: '与目标相关', source_count: 1 }]),
    getInsight: vi.fn(async (id: string) => id === '11111111-1111-4111-8111-111111111111' ? { id, title: '需要知道', detail: '与目标相关', sources: [] } : null),
  }
  const app = Fastify(); registerWechatOfficialAccountRoutes(app, repository as never)
  return { app, repository }
}

describe('WeChat official account routes', () => {
  it('exposes compact status without diagnostics', async () => {
    const { app } = setup(); const response = await app.inject({ url: '/api/wechat/official-accounts/status' })
    expect(response.json()).toEqual({ status: 'connected', selectedCount: 1, lastSuccessAt: '2026-12-07T01:00:00.000Z', frequency: 'immediate' })
    expect(response.body).not.toContain('/private/db'); expect(response.body).not.toContain('secret')
  })

  it('lists accounts and changes selection without exposing baselines', async () => {
    const { app, repository } = setup()
    expect((await app.inject({ url: '/api/wechat/official-accounts' })).json().accounts[0]).toEqual({ id: 'gh_test', displayName: '测试号', selected: true })
    const response = await app.inject({ method: 'PUT', url: '/api/wechat/official-accounts/gh_test/selection', payload: { selected: false } })
    expect(response.statusCode).toBe(200); expect(repository.setSelected).toHaveBeenCalledWith('gh_test', false, null)
  })

  it('validates article pagination and maps metadata', async () => {
    const { app } = setup()
    expect((await app.inject({ url: '/api/wechat/official-accounts/articles?limit=101' })).statusCode).toBe(400)
    const body = (await app.inject({ url: '/api/wechat/official-accounts/articles?limit=1' })).json()
    expect(body.articles[0]).toMatchObject({ accountName: '测试号', title: '更新', sourceUrl: 'https://mp.weixin.qq.com/s/a' })
    expect(JSON.stringify(body)).not.toMatch(/cursor_time|payload|raw_xml|wal_frames/i)
  })

  it('returns insight detail, 400 for invalid IDs and 404 when missing', async () => {
    const { app } = setup()
    expect((await app.inject({ url: '/api/wechat/official-accounts/insights' })).statusCode).toBe(200)
    expect((await app.inject({ url: '/api/wechat/official-accounts/insights/bad' })).statusCode).toBe(400)
    expect((await app.inject({ url: '/api/wechat/official-accounts/insights/22222222-2222-4222-8222-222222222222' })).statusCode).toBe(404)
  })
})
