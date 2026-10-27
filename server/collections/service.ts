import type { CollectionRepository } from './repository'
import type { CollectionBatch } from './types'

export function createCollectionService(repository: Pick<CollectionRepository, 'ingest'>) {
  return { ingest: (batch: CollectionBatch) => repository.ingest(batch) }
}
export type CollectionService = ReturnType<typeof createCollectionService>

