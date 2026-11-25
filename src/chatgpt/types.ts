export interface RecentChatTask {
  id: string
  title: string
  status: 'suggested' | 'accepted'
  conversationTitle: string
  sourceUrl: string | null
  locator: string
  excerpt: string
  createdAt: string
}
