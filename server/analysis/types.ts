export interface SnapshotAnalysisInput {
  purpose?: 'board'
  snapshotId: string
  title: string
  contentText: string
}

export interface SnapshotAnalysisResult {
  summary: string
  keyPoints?: string[]
  categories: string[]
  reusable: boolean
  topicSuggestion: string | null
  relationReason: string
  evidenceRefs: Array<{ start: number; end: number }>
  model: string
}

export interface SnapshotAnalyzer {
  analyze(input: SnapshotAnalysisInput): Promise<SnapshotAnalysisResult>
  analyzePoints?(input: SnapshotAnalysisInput): Promise<string[]>
}

export type AnalysisErrorCode = 'AI_TIMEOUT' | 'AI_AUTH_FAILED' | 'AI_RATE_LIMITED' | 'AI_QUOTA_EXHAUSTED' | 'AI_UPSTREAM_FAILED' | 'INVALID_MODEL_OUTPUT'

export class AnalysisError extends Error {
  constructor(public readonly code: AnalysisErrorCode, public readonly retryable: boolean, message: string) {
    super(message)
    this.name = 'AnalysisError'
  }
}
