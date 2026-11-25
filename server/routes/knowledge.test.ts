// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app'
import { KnowledgeError } from '../knowledge/service'

function base() {
  return {
    service: { connectFeed: vi.fn(), refreshSource: vi.fn() },
    repository: {
      listSources: vi.fn(async () => []), listVisibleItems: vi.fn(async () => []),
      getItemWithEvidence: vi.fn(async () => null), updateSourceSettings: vi.fn(), checkHealth: vi.fn(async () => true),
    },
  }
}

describe('knowledge routes', () => {
  it('lists topics and returns details', async () => {
    const topics = [{ id: 'topic-1', title: '信息变化检测', summary: '摘要', primaryCategory: '信息管理', sourceCount: 1 }]
    const detail = { ...topics[0], sources: [], related: [] }
    const knowledge = { listTopics: vi.fn(async () => topics), listChatSuggestions: vi.fn(async () => []), getTopic: vi.fn(async () => detail), getSuggestion: vi.fn(async () => null), confirm: vi.fn(async () => detail), linkTopics: vi.fn(async () => detail) }
    const app = buildApp({ ...base(), knowledge, startWorker: false })
    expect((await app.inject({ method: 'GET', url: '/api/knowledge/topics' })).json()).toEqual({ topics })
    expect((await app.inject({ method: 'GET', url: '/api/knowledge/topics/topic-1' })).statusCode).toBe(200)
    await app.close()
  })

  it('persists explicit confirmation', async () => {
    const detail = { id: 'topic-1', title: '主题', summary: '摘要', primaryCategory: '分类', sourceCount: 1, sources: [], related: [] }
    const confirm = vi.fn(async () => detail)
    const knowledge = { listTopics: vi.fn(async () => []), listChatSuggestions: vi.fn(async () => []), getTopic: vi.fn(async () => null), getSuggestion: vi.fn(async () => null), confirm, linkTopics: vi.fn(async () => detail) }
    const app = buildApp({ ...base(), knowledge, startWorker: false })
    const response = await app.inject({ method: 'POST', url: '/api/knowledge/confirm', payload: { snapshotId: 'snapshot-1' } })
    expect(response.statusCode).toBe(201)
    expect(confirm).toHaveBeenCalledWith({ snapshotId: 'snapshot-1', topicId: undefined })
    await app.close()
  })

  it('returns 409 while analysis is not ready', async () => {
    const knowledge = {
      listTopics: vi.fn(async () => []), getTopic: vi.fn(async () => null), getSuggestion: vi.fn(async () => null),
      listChatSuggestions: vi.fn(async () => []),
      confirm: vi.fn(async () => { throw new KnowledgeError('ANALYSIS_NOT_READY', '分析尚未完成') }), linkTopics: vi.fn(async () => null),
    }
    const app = buildApp({ ...base(), knowledge, startWorker: false })
    const response = await app.inject({ method: 'POST', url: '/api/knowledge/confirm', payload: { snapshotId: 'unreviewed' } })
    expect(response.statusCode).toBe(409)
    expect(response.json()).toMatchObject({ error: { code: 'ANALYSIS_NOT_READY' } })
    await app.close()
  })
})
