import type { KnowledgeRepository } from './repository'

export type KnowledgeErrorCode = 'ANALYSIS_NOT_READY' | 'CONTENT_NOT_REUSABLE'

export class KnowledgeError extends Error {
  constructor(public readonly code: KnowledgeErrorCode, message: string) {
    super(message)
    this.name = 'KnowledgeError'
  }
}

export function createKnowledgeService(repository: Pick<KnowledgeRepository, 'getSuggestion' | 'upsertConfirmedTopic' | 'listTopics' | 'getTopic'>) {
  return {
    listTopics: () => repository.listTopics(),
    getTopic: (id: string) => repository.getTopic(id),
    getSuggestion: (snapshotId: string) => repository.getSuggestion(snapshotId),
    async confirm(input: { snapshotId: string; topicId?: string }) {
      const suggestion = await repository.getSuggestion(input.snapshotId)
      if (!suggestion) throw new KnowledgeError('ANALYSIS_NOT_READY', '分析尚未完成')
      if (!suggestion.reusable) throw new KnowledgeError('CONTENT_NOT_REUSABLE', '该内容不适合沉淀为长期知识')
      return repository.upsertConfirmedTopic(suggestion, input.topicId)
    },
  }
}

export type KnowledgeService = ReturnType<typeof createKnowledgeService>
