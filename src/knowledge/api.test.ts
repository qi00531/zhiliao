import { describe, expect, it, vi } from 'vitest'
import { createKnowledgeApi } from './api'

describe('knowledge API', () => {
  it('lists topics and loads a topic', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ topics: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'topic-1', sources: [] }), { status: 200 }))
    const api = createKnowledgeApi(request)
    await expect(api.listTopics()).resolves.toEqual([])
    await api.getTopic('topic-1')
    expect(request).toHaveBeenNthCalledWith(1, '/api/knowledge/topics')
    expect(request).toHaveBeenNthCalledWith(2, '/api/knowledge/topics/topic-1')
  })

  it('confirms one analyzed snapshot', async () => {
    const request = vi.fn(async () => new Response(JSON.stringify({ id: 'topic-1', sources: [] }), { status: 201 }))
    const api = createKnowledgeApi(request)
    await api.confirm('snapshot-1')
    expect(request).toHaveBeenCalledWith('/api/knowledge/confirm', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ snapshotId: 'snapshot-1' }),
    }))
  })
})
