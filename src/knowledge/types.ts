export interface KnowledgeTopicSummary {
  id: string
  title: string
  summary: string
  primaryCategory: string
  sourceCount: number
}

export interface KnowledgeSource {
  snapshotId: string
  title: string
  kind: string
  sourceUrl: string | null
  locator: string
  excerpt: string
  capturedAt: string
  relationReason: string
}

export interface KnowledgeTopicDetail extends KnowledgeTopicSummary {
  sources: KnowledgeSource[]
}

export class KnowledgeApiError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
    this.name = 'KnowledgeApiError'
  }
}
