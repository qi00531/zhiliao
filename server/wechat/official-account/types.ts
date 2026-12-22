export interface OfficialAccountCandidate {
  accountId: string
  displayName: string
  hasMessageTable: boolean
}

export interface OfficialAccountArticle {
  articleId: string
  accountId: string
  notificationId: string
  position: number
  title: string
  description?: string
  imageUrl?: string | null
  sourceUrl: string
  publishedAt: Date
  receivedAt: Date
  sourceTable: string
  sourceLocalId: number
}

export interface OfficialAccountCursor {
  receivedAtSeconds: number
  localId: number
}

export interface OfficialAccountNotification {
  accountId: string
  notificationId: string
  receivedAt: Date
  sourceTable: string
  sourceLocalId: number
  articles: OfficialAccountArticle[]
}
