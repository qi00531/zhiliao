import type { CollectionRepository } from './repository'
import type { CollectionBatch } from './types'

export function createCollectionService(repository: Pick<CollectionRepository, 'ingest' | 'status' | 'listItems'>) {
  return {
    ingest: (batch: CollectionBatch) => repository.ingest(batch),
    status: () => repository.status(),
    listItems: (limit: number) => repository.listItems(limit),
  }
}
export type CollectionService = ReturnType<typeof createCollectionService>

