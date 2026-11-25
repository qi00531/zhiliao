// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createCollectionPlanner } from './plan'

describe('collection planner', () => {
  it('keeps only real item IDs as step sources', async () => {
    const id = '11111111-1111-4111-8111-111111111111'
    const missing = '22222222-2222-4222-8222-222222222222'
    const request = vi.fn(async (_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { messages: Array<{ content: string }> }
      return Response.json({ choices: [{ message: { content: JSON.stringify(body.messages[0].content.includes('只选')
        ? { ids: [id, missing] } : { steps: [{ title: '整理面试问题', itemIds: [id, missing] }] }) } }] })
    })
    const plan = createCollectionPlanner({ baseUrl: 'https://example.com', apiKey: 'test', model: 'test', timeoutMs: 1000 }, request as typeof fetch)
    const result = await plan('准备面试', [{ id, title: '面试问题整理', description: '', sourceUrl: 'https://example.com/1', creatorName: '', kinds: ['favorites'] }])
    expect(result).toEqual({ scanned: 1, matched: 1, steps: [{ title: '整理面试问题', itemIds: [id] }] })
  })
})
