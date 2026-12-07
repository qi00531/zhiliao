// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createOfficialAccountAnalyzer } from './analyzer'

const currentId = '11111111-1111-4111-8111-111111111111'
const contextId = '22222222-2222-4222-8222-222222222222'
const input = {
  batchId: 'b1', goals: [{ id: 'g1', title: '开发知了 GitHub 信源' }], articles: [
    { articleId: currentId, role: 'current' as const, accountId: 'a', accountName: '开源精选', title: 'GitHub App 权限设计指南', publishedAt: new Date('2026-12-07'), sourceUrl: 'https://mp.weixin.qq.com/s/a' },
    { articleId: contextId, role: 'context' as const, accountId: 'a', accountName: '开源精选', title: '桌面端 OAuth 实践', publishedAt: new Date('2026-12-06'), sourceUrl: 'https://mp.weixin.qq.com/s/b' },
  ],
}
const config = { baseUrl: 'https://api.example.com/v1', apiKey: 'secret', model: 'fixture', timeoutMs: 50 }
const response = (items: unknown, status = 200) => new Response(status === 200
  ? JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items }) } }] }) : 'failed', { status })

describe('official account title analyzer', () => {
  it('does not call the model without active goals', async () => {
    const request = vi.fn()
    await expect(createOfficialAccountAnalyzer(config, request).analyze({ ...input, goals: [] }))
      .resolves.toMatchObject({ items: [] })
    expect(request).not.toHaveBeenCalled()
  })

  it('accepts a grounded notice and sends title metadata only', async () => {
    const request = vi.fn(async () => response([{ title: 'GitHub 信源权限资料', detail: '与开发知了 GitHub 信源直接相关', sourceArticleIds: [currentId] }]))
    const result = await createOfficialAccountAnalyzer(config, request).analyze(input)
    expect(result.items).toHaveLength(1)
    const body = JSON.parse((request.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(body.messages[0].content).toContain('不包含文章正文')
    expect(body.messages[0].content).toContain('不得输出 action')
    expect(body.messages[1].content).not.toContain('sourceUrl')
  })

  it('rejects forged, context-only and invented date claims', async () => {
    const request = vi.fn(async () => response([
      { title: '伪造来源', detail: '无依据', sourceArticleIds: ['33333333-3333-4333-8333-333333333333'] },
      { title: '只有旧文章', detail: '无新依据', sourceArticleIds: [contextId] },
      { title: '周五完成接入', detail: '周五前完成', sourceArticleIds: [currentId] },
    ]))
    await expect(createOfficialAccountAnalyzer(config, request).analyze(input)).resolves.toMatchObject({ items: [], rejected: 3 })
  })

  it.each([[401, 'AI_AUTH_FAILED'], [402, 'AI_QUOTA_EXHAUSTED'], [429, 'AI_RATE_LIMITED'], [500, 'AI_UPSTREAM_FAILED']])(
    'maps HTTP %s safely', async (status, code) => {
      const analyzer = createOfficialAccountAnalyzer(config, vi.fn(async () => response([], status)))
      await expect(analyzer.analyze(input)).rejects.toMatchObject({ code })
    },
  )

  it('rejects more than eight items and oversized fields', async () => {
    const item = { title: 'x', detail: 'y', sourceArticleIds: [currentId] }
    const analyzer = createOfficialAccountAnalyzer(config, vi.fn(async () => response(Array.from({ length: 9 }, () => item))))
    await expect(analyzer.analyze(input)).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' })
  })
})
