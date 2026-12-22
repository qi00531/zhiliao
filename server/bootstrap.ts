import { BoardRepository } from './board/repository'
import { buildApp } from './app'
import { createOpenAiCompatibleAnalyzer } from './analysis/openai-compatible'
import { AnalysisRepository } from './analysis/repository'
import { createAnalysisWorker } from './analysis/worker'
import type { readConfig } from './config'
import { migrate } from './db/migrate'
import type { Pool } from 'pg'
import { createFeedFetcher } from './rss/fetch-feed'
import { createRssIngestionService } from './rss/ingest'
import { RssRepository } from './rss/repository'
import { createWebFetcher } from './intake/fetch-web'
import { IntakeRepository } from './intake/repository'
import { createIntakeService } from './intake/service'
import { InformationRepository } from './information/repository'
import { KnowledgeRepository } from './knowledge/repository'
import { createKnowledgeService } from './knowledge/service'
import { CollectionRepository } from './collections/repository'
import { createCollectionService } from './collections/service'
import { GoalRepository } from './goals/repository'
import { FollowingRepository } from './following/repository'
import { createGoalService } from './goals/service'
import { createCollectionPlanner } from './goals/plan'
import { createChatgptImportService } from './chatgpt/service'
import { ChatgptTasksRepository } from './chatgpt/tasks-repository'
import { PostgresWechatStore } from './wechat/store'
import { WechatContextRepository } from './wechat/context-repository'
import { createWechatContextAnalyzer } from './wechat/context-analyzer'
import { createWechatContextWorker } from './wechat/context-worker'
import { GithubRelayClient } from './github/relay-client'
import { GithubRepository } from './github/repository'
import { createGithubIngestWorker } from './github/ingest-worker'
import { createGithubContextAnalyzer } from './github/analyzer'
import { createGithubContextWorker } from './github/context-worker'
import { OfficialAccountRepository } from './wechat/official-account/repository'
import { createOfficialAccountAnalyzer } from './wechat/official-account/analyzer'
import { createOfficialAccountWorker } from './wechat/official-account/worker'


export async function initializeApp(config: ReturnType<typeof readConfig>, pool: Pool, serveStatic?: boolean, runAnalysis = true) {
  await migrate(pool)
  const repository = new RssRepository(pool)
  const analysisRepository = new AnalysisRepository(pool)
  const analyzer = config.ai ? createOpenAiCompatibleAnalyzer(config.ai) : null
  const analysisWorker = createAnalysisWorker({ repository: analysisRepository, analyzer, intervalMs: 5_000 })
  const fetchFeed = createFeedFetcher({ timeoutMs: config.fetchTimeoutMs, maxBytes: config.maxFeedBytes })
  const informationRepository = new InformationRepository(pool)
  const knowledge = createKnowledgeService(new KnowledgeRepository(pool))
  const collections = createCollectionService(new CollectionRepository(pool))
  const goalRepository = new GoalRepository(pool)
  const goals = createGoalService(goalRepository, config.ai ? createCollectionPlanner(config.ai) : undefined)
  const service = createRssIngestionService({ repository, fetchFeed, information: informationRepository })
  const intakeRepository = new IntakeRepository(pool)
  const fetchWeb = createWebFetcher({ timeoutMs: config.fetchTimeoutMs, maxBytes: config.maxFeedBytes })
  const intake = createIntakeService({
    repository: intakeRepository,
    fetchWeb,
    connectFeed: service.connectFeed,
  })
  const chatgpt = createChatgptImportService(informationRepository)
  const wechatContextRepository = new WechatContextRepository(pool)
  const wechatStore = new PostgresWechatStore(pool, 'default', wechatContextRepository)
  const wechatContextWorker = createWechatContextWorker({
    repository: wechatContextRepository,
    analyzer: config.ai ? createWechatContextAnalyzer(config.ai) : null,
    intervalMs: 5_000,
  })
  const githubRelayConfig = config.githubRelay
  const githubRelayClient = githubRelayConfig ? new GithubRelayClient({
    relayUrl: githubRelayConfig.relayUrl,
    clientToken: githubRelayConfig.clientToken,
    timeoutMs: githubRelayConfig.timeoutMs,
  }) : null
  const githubRepository = githubRelayConfig ? new GithubRepository(pool) : null
  const githubIngestWorker = githubRelayConfig && githubRelayClient && githubRepository ? createGithubIngestWorker({
    relay: githubRelayClient,
    repository: githubRepository,
    currentGithubLogin: githubRelayConfig.currentGithubLogin,
    intervalMs: githubRelayConfig.pollIntervalMs,
  }) : undefined
  const githubContextWorker = githubRelayConfig && githubRepository ? createGithubContextWorker({
    repository: githubRepository,
    analyzer: config.ai ? createGithubContextAnalyzer(config.ai) : null,
    intervalMs: githubRelayConfig.pollIntervalMs,
  }) : undefined
  const officialAccountRepository = new OfficialAccountRepository(pool, informationRepository)
  const wechatOfficialAccountWorker = createOfficialAccountWorker({
    repository: officialAccountRepository,
    goals: goalRepository,
    analyzer: config.ai ? createOfficialAccountAnalyzer(config.ai) : null,
    intervalMs: 5_000,
  })
  const app = buildApp({
    board: new BoardRepository(pool),
    serveStatic,
    repository,
    service,
    analysisWorker: runAnalysis ? analysisWorker : undefined,
    ai: {
      configured: Boolean(config.ai),
      model: config.ai?.model ?? null,
      requeue: async (itemId) => {
        const snapshotId = await repository.getItemSnapshotId(itemId)
        return snapshotId ? analysisRepository.requeueSnapshot(snapshotId) : false
      },
    },
    analysis: {
      getSnapshotAnalysis: analysisRepository.getSnapshotAnalysis.bind(analysisRepository),
      requeueSnapshot: analysisRepository.requeueSnapshot.bind(analysisRepository),
    },
    knowledge,
    intake: { ...intake, importChatgpt: chatgpt.importExport },
    intakeMaxFileBytes: config.maxIntakeFileBytes,
    collections: config.collectionIngestKey ? { service: collections, installationKey: config.collectionIngestKey } : undefined,
    following: config.collectionIngestKey ? { repository: new FollowingRepository(pool), installationKey: config.collectionIngestKey } : undefined,
    goals,
    chatgptTasks: new ChatgptTasksRepository(pool),
    wechat: { store: wechatStore, insights: wechatContextRepository },
    wechatContextWorker: runAnalysis ? wechatContextWorker : undefined,
    githubIngestWorker,
    githubContextWorker,
    wechatOfficialAccountWorker: runAnalysis ? wechatOfficialAccountWorker : undefined,
    wechatOfficialAccounts: officialAccountRepository,
    github: {
      relay: githubRelayClient,
      repository: githubRepository,
      githubHost: 'github.com',
    },
  })

  app.addHook('onClose', async () => { await pool.end() })
  return app
}
