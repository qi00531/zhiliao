export interface OfficialAccountStatus {
  status: 'not_started' | 'awaiting_selection' | 'connected' | 'needs_attention'
  selectedCount: number
  lastSuccessAt: string | null
  frequency: 'immediate'
}
export interface OfficialAccount { id: string; displayName: string; selected: boolean }
export interface OfficialArticle { id: string; accountId: string; accountName: string; articleId: string; title: string; imageUrl?: string | null; sourceUrl: string; publishedAt: string; receivedAt: string; position: number }
export interface OfficialInsight { id: string; title: string; detail: string; source_count?: number; sourceCount?: number; created_at?: string; createdAt?: string }
export interface OfficialInsightDetail { id: string; title: string; detail: string; sources: Array<{ id: string; title: string; source_url: string; published_at: string; received_at: string; account_name: string }> }
