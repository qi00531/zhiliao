import type { CollectionPlatform, CollectionItemInput } from '../collections/types'
export interface FollowedCreatorInput { creatorId: string; creatorName: string; profileUrl: string }
export interface FollowingAccountsBatch { platform: CollectionPlatform; accounts: FollowedCreatorInput[]; complete: boolean }
export interface CreatorPostsBatch { platform: CollectionPlatform; creatorId: string; items: CollectionItemInput[]; complete: boolean }
