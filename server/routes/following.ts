import type { FastifyInstance } from 'fastify'
import { sourceImage } from '../information/image'
import { z } from 'zod'
import { collectionPlatforms } from '../collections/types'
import type { FollowingRepository } from '../following/repository'

const account = z.object({ creatorId: z.string().min(1).max(200), creatorName: z.string().max(200), profileUrl: z.string().url().max(2000) })
const post = z.object({ platformItemId: z.string().min(1).max(200), title: z.string().min(1).max(500),
  imageUrl: z.string().nullish().transform(value => sourceImage(value?.startsWith('//') ? 'https:' + value : value)).optional(), sourceUrl: z.string().url().max(2000), creatorName: z.string().max(200).optional(),
  description: z.string().max(20000).optional(), publishedAt: z.string().datetime().nullable().optional() })
const accounts = z.object({ platform: z.enum(collectionPlatforms), accounts: z.array(account).max(200), complete: z.boolean() })
const posts = z.object({ platform: z.enum(collectionPlatforms), creatorId: z.string().min(1).max(200),
  items: z.array(post).max(200), complete: z.boolean() })

export function registerFollowingRoutes(app: FastifyInstance, repository: FollowingRepository, installationKey: string) {
  const authorized = (key: unknown) => Boolean(installationKey && key === installationKey)
  app.post('/api/following/accounts', async (request, reply) => {
    if (!authorized(request.headers['x-zhiliao-key'])) return reply.status(401).send({ error: { code: 'INVALID_INSTALLATION_KEY' } })
    const parsed = accounts.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: 'INVALID_FOLLOWING_BATCH' } })
    return reply.status(202).send(await repository.ingestAccounts(parsed.data))
  })
  app.post('/api/following/posts', async (request, reply) => {
    if (!authorized(request.headers['x-zhiliao-key'])) return reply.status(401).send({ error: { code: 'INVALID_INSTALLATION_KEY' } })
    const parsed = posts.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: 'INVALID_CREATOR_POSTS' } })
    try { return reply.status(202).send(await repository.ingestPosts(parsed.data)) }
    catch (error) { if (error instanceof Error && error.message === 'CREATOR_NOT_FOLLOWED') return reply.status(404).send({ error: { code: 'CREATOR_NOT_FOLLOWED' } }); throw error }
  })
  app.get('/api/following/accounts', async (request, reply) => {
    if (!authorized(request.headers['x-zhiliao-key'])) return reply.status(401).send({ error: { code: 'INVALID_INSTALLATION_KEY' } })
    const query = z.object({ platform: z.enum(collectionPlatforms).optional() }).safeParse(request.query)
    if (!query.success) return reply.status(400).send({ error: { code: 'INVALID_PLATFORM' } })
    return repository.listCreators(query.data.platform)
  })
  app.get('/api/following/updates', async (request, reply) => {
    if (!authorized(request.headers['x-zhiliao-key'])) return reply.status(401).send({ error: { code: 'INVALID_INSTALLATION_KEY' } })
    return repository.listUpdates()
  })
}
