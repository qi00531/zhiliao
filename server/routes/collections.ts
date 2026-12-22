import type { FastifyInstance } from 'fastify'
import { sourceImage } from '../information/image'
import { z } from 'zod'
import { collectionKinds, collectionPlatforms } from '../collections/types'
import type { CollectionService } from '../collections/service'

const item = z.object({
  platformItemId: z.string().min(1).max(200), creatorId: z.string().max(200).optional(),
  creatorName: z.string().max(200).optional(), title: z.string().min(1).max(500),
  description: z.string().max(20_000).optional(), imageUrl: z.string().nullish().transform(value => sourceImage(value?.startsWith('//') ? 'https:' + value : value)).optional(), sourceUrl: z.string().url().max(2_000),
  publishedAt: z.string().datetime().nullable().optional(),
})
const batch = z.object({
  platform: z.enum(collectionPlatforms), collectionKind: z.enum(collectionKinds),
  externalKey: z.string().min(1).max(300), title: z.string().max(300).optional(),
  items: z.array(item).min(1).max(200),
})

export interface CollectionRouteDependencies { service: CollectionService; installationKey: string }

export async function registerCollectionRoutes(app: FastifyInstance, deps: CollectionRouteDependencies) {
  app.get('/api/collections/status', async () => deps.service.status())

  app.get('/api/collections/items', async (request, reply) => {
    const parsed = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }).safeParse(request.query)
    if (!parsed.success) return reply.status(400).send({ error: { code: 'INVALID_LIMIT' } })
    return { items: await deps.service.listItems(parsed.data.limit) }
  })

  app.post('/api/collections/ingest', async (request, reply) => {
    if (!deps.installationKey || request.headers['x-zhiliao-key'] !== deps.installationKey) {
      return reply.status(401).send({ error: { code: 'INVALID_INSTALLATION_KEY', message: '连接密钥无效' } })
    }
    const parsed = batch.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: 'INVALID_COLLECTION_BATCH', message: '收藏数据格式无效' } })
    return reply.status(202).send(await deps.service.ingest(parsed.data))
  })
}

