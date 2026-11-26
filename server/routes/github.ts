import type { FastifyInstance, FastifyReply } from 'fastify'
import { GithubRelayError, type GithubConnectionStatus } from '../github/relay-client'
import type {
  GithubInsightDetail,
  GithubInsightSummary,
  GithubLatestBatch,
} from '../github/repository'

export interface GithubRouteRelay {
  startInstall(): Promise<{ authorizeUrl: string }>
  status(): Promise<GithubConnectionStatus>
  disconnect(): Promise<void>
}

export interface GithubRouteRepository {
  listInsights(limit?: number): Promise<GithubInsightSummary[]>
  getInsight(id: string): Promise<GithubInsightDetail | null>
  latestStatus(): Promise<GithubLatestBatch | null>
}

export interface GithubRouteDependencies {
  relay: GithubRouteRelay | null
  repository: GithubRouteRepository | null
  githubHost?: string
}

class GithubRouteError extends Error {
  constructor(readonly code: 'INVALID_GITHUB_URL') {
    super(code)
    this.name = 'GithubRouteError'
  }
}

function allowedGithubUrl(value: string | null | undefined, host: string): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.hostname !== host || url.username || url.password) return null
    return url.toString()
  } catch {
    return null
  }
}

function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof GithubRelayError) {
    const status = error.code === 'GITHUB_RELAY_RATE_LIMITED'
      ? 429
      : error.code === 'GITHUB_RELAY_UNAVAILABLE' || error.code === 'GITHUB_RELAY_TIMEOUT'
        ? 503
        : 502
    return reply.code(status).send({ error: { code: error.code } })
  }
  if (error instanceof GithubRouteError) {
    return reply.code(502).send({ error: { code: error.code } })
  }
  return reply.code(500).send({ error: { code: 'GITHUB_UNAVAILABLE' } })
}

function summaryView(insight: GithubInsightSummary) {
  return {
    id: insight.id,
    kind: insight.kind,
    title: insight.title,
    detail: insight.detail,
    repository: insight.repository,
    objectType: insight.objectType,
    objectId: insight.objectId,
    number: insight.number,
    objectTitle: insight.objectTitle,
    state: insight.state,
    sourceCount: insight.sourceCount,
    createdAt: insight.createdAt.toISOString(),
  }
}

function latestBatchView(batch: GithubLatestBatch | null) {
  return batch
    ? {
      status: batch.status,
      model: batch.model,
      errorCode: batch.errorCode,
      completedAt: batch.completedAt?.toISOString() ?? null,
    }
    : null
}

export function registerGithubRoutes(app: FastifyInstance, dependencies: GithubRouteDependencies) {
  const host = dependencies.githubHost ?? 'github.com'

  app.post('/api/github/connect', async (_request, reply) => {
    if (!dependencies.relay) {
      return reply.code(503).send({ error: { code: 'GITHUB_NOT_CONFIGURED' } })
    }
    try {
      const { authorizeUrl } = await dependencies.relay.startInstall()
      const allowed = allowedGithubUrl(authorizeUrl, host)
      if (!allowed) throw new GithubRouteError('INVALID_GITHUB_URL')
      return { authorizeUrl: allowed }
    } catch (error) {
      return sendError(reply, error)
    }
  })

  app.get('/api/github/status', async (request, reply) => {
    const details = (request.query as { details?: string } | undefined)?.details === '1'
    if (!dependencies.relay) {
      return {
        status: 'not_connected',
        repositoryCount: 0,
        managementUrl: null,
        message: '尚未连接 GitHub。',
      }
    }
    try {
      const relayStatus = await dependencies.relay.status()
      const status = relayStatus.reconnectRequired
        ? 'reconnect_required'
        : relayStatus.connected ? 'connected' : 'not_connected'
      const managementUrl = allowedGithubUrl(
        relayStatus.managementUrl ?? 'https://github.com/settings/installations',
        host,
      )
      if (!managementUrl) throw new GithubRouteError('INVALID_GITHUB_URL')

      const body: Record<string, unknown> = {
        status,
        repositoryCount: relayStatus.repositoryCount,
        managementUrl,
      }
      if (status === 'reconnect_required') body.message = 'GitHub 连接需要重新授权。'
      if (status === 'not_connected') body.message = '尚未连接 GitHub。'
      if (details) {
        const latestBatch = dependencies.repository
          ? await dependencies.repository.latestStatus()
          : null
        body.details = {
          lastDeliveryAt: relayStatus.lastDeliveryAt,
          latestBatch: latestBatchView(latestBatch),
        }
      }
      return body
    } catch (error) {
      return sendError(reply, error)
    }
  })

  app.get('/api/github/overview', async (_request, reply) => {
    try {
      const insights = dependencies.repository ? await dependencies.repository.listInsights(20) : []
      return { insights: insights.map(summaryView) }
    } catch (error) {
      return sendError(reply, error)
    }
  })

  app.get('/api/github/insights/:id', async (request, reply) => {
    const id = (request.params as { id?: string }).id
    if (!id || !dependencies.repository) {
      return reply.code(404).send({ error: { code: 'INSIGHT_NOT_FOUND' } })
    }
    try {
      const insight = await dependencies.repository.getInsight(id)
      if (!insight) return reply.code(404).send({ error: { code: 'INSIGHT_NOT_FOUND' } })
      const sources = insight.sources.map((source) => {
        const sourceUrl = allowedGithubUrl(source.sourceUrl, host)
        if (!sourceUrl) throw new GithubRouteError('INVALID_GITHUB_URL')
        return {
          eventId: source.eventId,
          eventType: source.eventType,
          action: source.action,
          actor: source.actor,
          occurredAt: source.occurredAt.toISOString(),
          body: source.body,
          sourceUrl,
          title: source.title,
          number: source.number,
          objectType: source.objectType,
        }
      })
      return { ...summaryView(insight), sources }
    } catch (error) {
      return sendError(reply, error)
    }
  })

  app.post('/api/github/disconnect', async (_request, reply) => {
    if (!dependencies.relay) {
      return reply.code(503).send({ error: { code: 'GITHUB_NOT_CONFIGURED' } })
    }
    try {
      await dependencies.relay.disconnect()
      return { disconnected: true }
    } catch (error) {
      return sendError(reply, error)
    }
  })
}
