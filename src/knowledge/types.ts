export interface KnowledgeTopicSummary {
  id: string
  title: string
  summary: string
  keyPoints?: string[]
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

export interface ChatKnowledgeSuggestion {
  snapshotId: string
  title: string
  summary: string
  keyPoints?: string[]
  categories: string[]
  reusable: boolean
  topicSuggestion: string | null
  relationReason: string
  sourceUrl: string | null
  locator: string
  excerpt: string
}

export interface KnowledgeTopicDetail extends KnowledgeTopicSummary {
  sources: KnowledgeSource[]
  related?: Array<{ id: string; title: string }>
}

export class KnowledgeApiError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
    this.name = 'KnowledgeApiError'
  }
}
