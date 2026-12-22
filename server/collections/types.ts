export const collectionPlatforms = ['douyin', 'xiaohongshu', 'bilibili'] as const
export const collectionKinds = ['favorites', 'likes', 'following'] as const
export type CollectionPlatform = typeof collectionPlatforms[number]
export type CollectionKind = typeof collectionKinds[number]

export interface CollectionItemInput {
  platformItemId: string
  creatorId?: string
  creatorName?: string
  title: string
  description?: string
  imageUrl?: string | null
  sourceUrl: string
  publishedAt?: string | null
}

export interface CollectionBatch {
  platform: CollectionPlatform
  collectionKind: CollectionKind
  externalKey: string
  title?: string
  items: CollectionItemInput[]
}

