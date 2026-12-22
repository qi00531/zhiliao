import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { OfficialAccountRepository } from '../wechat/official-account/repository'

type Repository = Pick<OfficialAccountRepository,
  'latestStatus' | 'listAccounts' | 'setSelected' | 'listArticles' | 'listInsights' | 'getInsight'>

const accountIdSchema = z.string().min(1).max(255).refine(
  (value) => [...value].every((character) => character.charCodeAt(0) >= 32),
  'invalid account id',
)
const uuidSchema = z.string().uuid()

function article(row: Record<string, unknown>) {
  return {
    id: row.id, accountId: row.account_id, accountName: row.display_name,
    articleId: row.article_id, title: row.title, imageUrl: row.image_url, sourceUrl: row.source_url,
    publishedAt: row.published_at, receivedAt: row.received_at, position: row.position,
  }
}

export function registerWechatOfficialAccountRoutes(app: FastifyInstance, repository: Repository) {
  app.get('/api/wechat/official-accounts/status', async () => {
    const value = await repository.latestStatus()
    const last = value.lastRun as { status?: string } | null
    const status = !last ? 'not_started'
      : last.status === 'failed' ? 'needs_attention'
        : value.selectedCount === 0 ? 'awaiting_selection' : 'connected'
    return { status, selectedCount: value.selectedCount, lastSuccessAt: value.lastSuccessAt, frequency: 'immediate' }
  })

  app.get('/api/wechat/official-accounts', async () => ({
    accounts: (await repository.listAccounts()).map((value) => ({
      id: value.accountId, displayName: value.displayName, selected: value.selected,
    })),
  }))

  app.put('/api/wechat/official-accounts/:accountId/selection', async (request, reply) => {
    const params = z.object({ accountId: accountIdSchema }).safeParse(request.params)
    const body = z.object({ selected: z.boolean() }).safeParse(request.body)
    if (!params.success || !body.success) return reply.status(400).send({ error: { code: 'INVALID_REQUEST' } })
    try {
      await repository.setSelected(params.data.accountId, body.data.selected, null)
    } catch (error) {
      if (error instanceof Error && error.message === 'OFFICIAL_ACCOUNT_NOT_FOUND') {
        return reply.status(404).send({ error: { code: 'OFFICIAL_ACCOUNT_NOT_FOUND' } })
      }
      throw error
    }
    return { id: params.data.accountId, selected: body.data.selected }
  })

  app.get('/api/wechat/official-accounts/articles', async (request, reply) => {
    const query = z.object({
      accountId: accountIdSchema.optional(), cursor: z.string().datetime().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }).safeParse(request.query)
    if (!query.success) return reply.status(400).send({ error: { code: 'INVALID_REQUEST' } })
    const rows = await repository.listArticles({
      accountId: query.data.accountId, limit: query.data.limit,
      before: query.data.cursor ? new Date(query.data.cursor) : undefined,
    }) as Array<Record<string, unknown>>
    return {
      articles: rows.map(article),
      nextCursor: rows.length === query.data.limit ? (rows.at(-1)?.received_at as Date).toISOString() : null,
    }
  })

  app.get('/api/wechat/official-accounts/insights', async () => ({ insights: await repository.listInsights() }))

  app.get('/api/wechat/official-accounts/insights/:id', async (request, reply) => {
    const params = z.object({ id: uuidSchema }).safeParse(request.params)
    if (!params.success) return reply.status(400).send({ error: { code: 'INVALID_REQUEST' } })
    const insight = await repository.getInsight(params.data.id)
    if (!insight) return reply.status(404).send({ error: { code: 'INSIGHT_NOT_FOUND' } })
    return insight
  })
}
