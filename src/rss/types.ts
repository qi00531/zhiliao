export type RssInitialMode = 'latest-20' | 'from-now'
export type RssFrequency = 'adaptive' | 'immediate' | 'daily' | 'weekly' | 'manual'

export interface RssSourceDto {
  id: string
  title: string
  url: string
  siteUrl?: string | null
  status: 'active' | 'paused' | 'error'
  frequency: RssFrequency
  lastSuccessAt?: string | null
  lastErrorMessage?: string | null
}

export interface RssItemDto {
  id: string
  sourceId: string
  snapshotId?: string | null
  sourceTitle: string
  title: string
  url: string | null
  imageUrl?: string | null
  summaryText: string
  publishedAt: string | null
  firstSeenAt: string
  initialImport: boolean
  analysis?: {
    status: 'pending' | 'processing' | 'completed' | 'failed' | 'not_configured' | 'waiting_for_parser'
    summary: string | null
    categories?: string[]
    reusable: boolean | null
    topicSuggestion: string | null
  } | null
}

export interface RssEvidenceDto {
  id: string
  url: string
  title: string
  excerpt: string
  capturedAt: string
}

export interface RssItemDetailDto extends RssItemDto {
  evidence: RssEvidenceDto[]
}

export interface ConnectRssResponse {
  source: RssSourceDto
  initialItems: RssItemDto[]
}

export class RssApiError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
    this.name = 'RssApiError'
  }
}
