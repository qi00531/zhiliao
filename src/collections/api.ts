export interface CollectionStatus {
  configured: boolean
  sourceCount: number
  itemCount: number
}

export interface CollectionItem {
  id: string
  platform: string
  title: string
  creatorName: string
  publishedAt?: string | null
  description?: string
  imageUrl?: string | null
  sourceUrl: string
  kinds: string[]
}

async function request<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`收藏服务返回 ${response.status}`)
  return response.json() as Promise<T>
}

export const collectionsApi = {
  status: (signal?: AbortSignal) => request<CollectionStatus>('/api/collections/status', signal),
  items: (signal?: AbortSignal) => request<{ items: CollectionItem[] }>('/api/collections/items?limit=100', signal).then((value) => value.items),
}
