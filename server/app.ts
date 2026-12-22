import type { BoardRepository } from './board/repository'
import { join } from 'node:path'
import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import { registerAiRoutes, type AiRouteDependencies } from './routes/ai'
import { registerAnalysisRoutes, type AnalysisRouteDependencies } from './routes/analysis'
import { registerKnowledgeRoutes } from './routes/knowledge'
import type { KnowledgeService } from './knowledge/service'
import { registerIntakeRoutes, type IntakeRouteDependencies } from './routes/intake'
import { registerRssRoutes, type RssRouteDependencies } from './routes/rss'
import { createRssScheduler } from './rss/scheduler'
import { registerCollectionRoutes, type CollectionRouteDependencies } from './routes/collections'
import { registerGoalRoutes } from './routes/goals'
import type { GoalService } from './goals/service'
import { registerFollowingRoutes } from './routes/following'
import type { FollowingRepository } from './following/repository'
import { registerChatgptTaskRoutes } from './routes/chatgpt-tasks'
import type { ChatgptTasksRepository } from './chatgpt/tasks-repository'
import { registerWechatRoutes } from './routes/wechat'
import type { WechatInsightStore, WechatRunStore } from './routes/wechat'
import { registerGithubRoutes, type GithubRouteDependencies } from './routes/github'
import { registerWechatOfficialAccountRoutes } from './routes/wechat-official-accounts'
import type { OfficialAccountRepository } from './wechat/official-account/repository'

interface Lifecycle { start(): void; stop(): void }
interface AppDependencies extends RssRouteDependencies {
  board?: Pick<BoardRepository, 'list'>
  repository: RssRouteDependencies['repository'] & {
    claimDueSources?(limit: number): Promise<string[]>
    checkHealth(): Promise<boolean>
  }
  ai?: AiRouteDependencies
  analysis?: AnalysisRouteDependencies
  knowledge?: KnowledgeService
  intake?: IntakeRouteDependencies
  intakeMaxFileBytes?: number
  analysisWorker?: Lifecycle
  wechatContextWorker?: Lifecycle
  githubIngestWorker?: Lifecycle
  githubContextWorker?: Lifecycle
  wechatOfficialAccountWorker?: Lifecycle
  collections?: CollectionRouteDependencies
  following?: { repository: FollowingRepository; installationKey: string }
  goals?: GoalService
  chatgptTasks?: Pick<ChatgptTasksRepository, 'listRecent' | 'updateStatus'>
  wechat?: { store: WechatRunStore; insights: WechatInsightStore }
  github?: GithubRouteDependencies
  wechatOfficialAccounts?: Pick<OfficialAccountRepository,
    'latestStatus' | 'listAccounts' | 'setSelected' | 'listArticles' | 'listInsights' | 'getInsight'>
  startWorker?: boolean
  serveStatic?: boolean
}

export function buildApp(deps: AppDependencies) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' })
  const board = deps.board
  if (board) app.get('/api/board/items', async () => ({ items: await board.list() }))
  void registerRssRoutes(app, deps)
  if (deps.ai) void registerAiRoutes(app, deps.ai)
  if (deps.analysis) void registerAnalysisRoutes(app, deps.analysis)
  if (deps.knowledge) void registerKnowledgeRoutes(app, deps.knowledge)
  if (deps.intake) void registerIntakeRoutes(app, deps.intake, deps.intakeMaxFileBytes)
  if (deps.collections) void registerCollectionRoutes(app, deps.collections)
  if (deps.following) registerFollowingRoutes(app, deps.following.repository, deps.following.installationKey)
  if (deps.goals) void registerGoalRoutes(app, deps.goals)
  if (deps.chatgptTasks) registerChatgptTaskRoutes(app, deps.chatgptTasks)
  if (deps.wechat) registerWechatRoutes(app, deps.wechat.store, deps.wechat.insights)
  if (deps.github) registerGithubRoutes(app, deps.github)
  if (deps.wechatOfficialAccounts) registerWechatOfficialAccountRoutes(app, deps.wechatOfficialAccounts)

  const scheduler = deps.repository.claimDueSources ? createRssScheduler({
    repository: { claimDueSources: deps.repository.claimDueSources.bind(deps.repository) },
    refreshSource: deps.service.refreshSource.bind(deps.service),
    intervalMs: 30_000,
    concurrency: 2,
  }) : null

  if (deps.startWorker !== false) {
    app.addHook('onReady', async () => {
      scheduler?.start()
      deps.analysisWorker?.start()
      deps.wechatContextWorker?.start()
      deps.githubIngestWorker?.start()
      deps.githubContextWorker?.start()
      deps.wechatOfficialAccountWorker?.start()
    })
    app.addHook('onClose', async () => {
      scheduler?.stop()
      deps.analysisWorker?.stop()
      deps.wechatContextWorker?.stop()
      deps.githubIngestWorker?.stop()
      deps.githubContextWorker?.stop()
      deps.wechatOfficialAccountWorker?.stop()
    })
  }

  app.get('/health', async (_request, reply) => {
    try {
      await deps.repository.checkHealth()
      return {
        status: 'ok',
        worker: scheduler ? 'ready' : 'disabled',
        ai: deps.ai?.configured ? 'ready' : 'not_configured',
      }
    } catch {
      return reply.status(503).send({ status: 'unavailable', ai: deps.ai?.configured ? 'ready' : 'not_configured' })
    }
  })

  if (deps.serveStatic ?? process.env.NODE_ENV === 'production') void app.register(fastifyStatic, { root: join(process.cwd(), 'dist') })

  app.setErrorHandler((error, _request, reply) => {
    const knownError = error instanceof Error ? error : new Error('服务暂时不可用')
    const candidateCode = (error as { code?: unknown }).code
    const messageCode = /^[A-Z][A-Z0-9_]+$/.test(knownError.message) ? knownError.message : null
    const code = typeof candidateCode === 'string' ? candidateCode : messageCode ?? 'INTERNAL_ERROR'
    const statusByCode: Record<string, number> = {
      SOURCE_NOT_FOUND: 404,
      '23505': 409,
      INVALID_URL: 400,
      UNSUPPORTED_PROTOCOL: 400,
      URL_CREDENTIALS: 400,
      PRIVATE_NETWORK_URL: 400,
      DNS_LOOKUP_FAILED: 424,
      FETCH_TIMEOUT: 503,
      FETCH_FAILED: 424,
      FEED_TOO_LARGE: 413,
      TOO_MANY_REDIRECTS: 424,
      UNSUPPORTED_FEED: 422,
      INVALID_XML: 422,
      UNSAFE_XML: 422,
    }
    const status = statusByCode[code] ?? 500
    const publicCode = code === '23505' ? 'SOURCE_EXISTS' : code
    const message = code === 'INTERNAL_ERROR' ? '服务暂时不可用' : knownError.message
    void reply.status(status).send({ error: { code: publicCode, message } })
  })

  return app
}
