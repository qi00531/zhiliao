// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createKnowledgeService, KnowledgeError } from './service'
import type { KnowledgeSuggestion, KnowledgeTopicDetail } from './types'

const suggestion: KnowledgeSuggestion = {
  snapshotId: 'snapshot-1', summary: '稳定摘要', categories: ['信息管理'], reusable: true,
  topicSuggestion: '信息变化检测', relationReason: '补充去重方法',
}

const topic: KnowledgeTopicDetail = {
  id: 'topic-1', title: '信息变化检测', summary: '稳定摘要', primaryCategory: '信息管理', sourceCount: 1, sources: [], related: [],
}

function repository(value: KnowledgeSuggestion | null = suggestion) {
  return {
    getSuggestion: vi.fn(async () => value),
    upsertConfirmedTopic: vi.fn(async () => topic),
    listTopics: vi.fn(async () => [topic]), getTopic: vi.fn(async () => topic),
    listChatSuggestions: vi.fn(async () => []), linkTopics: vi.fn(async () => topic),
  }
}

describe('knowledge service', () => {
  it('does not persist a suggestion before confirmation', async () => {
    const repo = repository()
    const service = createKnowledgeService(repo)
    await expect(service.getSuggestion('snapshot-1')).resolves.toEqual(suggestion)
    expect(repo.upsertConfirmedTopic).not.toHaveBeenCalled()
  })

  it('persists only after explicit confirmation', async () => {
    const repo = repository()
    const service = createKnowledgeService(repo)
    await service.confirm({ snapshotId: 'snapshot-1' })
    expect(repo.upsertConfirmedTopic).toHaveBeenCalledWith(suggestion, undefined)
  })

  it('rejects incomplete or non-reusable analysis', async () => {
    const missing = createKnowledgeService(repository(null))
    await expect(missing.confirm({ snapshotId: 'missing' })).rejects.toEqual(new KnowledgeError('ANALYSIS_NOT_READY', '分析尚未完成'))
    const disposable = createKnowledgeService(repository({ ...suggestion, reusable: false, topicSuggestion: null }))
    await expect(disposable.confirm({ snapshotId: 'snapshot-1' })).rejects.toEqual(new KnowledgeError('CONTENT_NOT_REUSABLE', '该内容不适合沉淀为长期知识'))
  })
})
