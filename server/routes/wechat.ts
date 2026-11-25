import type { FastifyInstance } from 'fastify'
import type { WechatInsightDetail, WechatInsightSummary, WechatLatestBatch } from '../wechat/context-repository'

export interface WechatRunStore {
  latestRun(): Promise<{
    status: string
    finished_at: Date | null
    error: string | null
    source_mode: string
  } | null>
}

export interface WechatInsightStore {
  listInsights(limit?: number): Promise<WechatInsightSummary[]>
  getInsight(id: string): Promise<WechatInsightDetail | null>
  latestBatch(): Promise<WechatLatestBatch | null>
}

export function registerWechatRoutes(app: FastifyInstance, store: WechatRunStore, insights: WechatInsightStore) {
  app.get('/api/wechat/overview', async () => {
    const [lastRun, cards, analysis] = await Promise.all([
      store.latestRun(),
      insights.listInsights(),
      insights.latestBatch(),
    ])
    return { status: 'awaiting_real_sync_verification', lastRun, analysis, insights: cards }
  })

  app.get<{ Params: { id: string } }>('/api/wechat/insights/:id', async (request, reply) => {
    const insight = await insights.getInsight(request.params.id)
    if (!insight) return reply.status(404).send({ error: { code: 'INSIGHT_NOT_FOUND' } })
    return insight
  })
}
