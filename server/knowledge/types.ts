export interface KnowledgeSuggestion {
  snapshotId: string
  summary: string
  categories: string[]
  reusable: boolean
  topicSuggestion: string | null
  relationReason: string
}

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
  capturedAt: Date
  relationReason: string
}

export interface KnowledgeTopicDetail extends KnowledgeTopicSummary {
  sources: KnowledgeSource[]
}
