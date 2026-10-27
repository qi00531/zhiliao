import { buildApp } from './app'
import { createOpenAiCompatibleAnalyzer } from './analysis/openai-compatible'
import { AnalysisRepository } from './analysis/repository'
import { createAnalysisWorker } from './analysis/worker'
import { readConfig } from './config'
import { migrate } from './db/migrate'
import { createPool } from './db/pool'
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
import { createGoalService } from './goals/service'

const config = readConfig(process.env)
const pool = createPool(config.databaseUrl)
await migrate(pool)
const repository = new RssRepository(pool)
const analysisRepository = new AnalysisRepository(pool)
const analyzer = config.ai ? createOpenAiCompatibleAnalyzer(config.ai) : null
const analysisWorker = createAnalysisWorker({ repository: analysisRepository, analyzer, intervalMs: 5_000 })
const fetchFeed = createFeedFetcher({ timeoutMs: config.fetchTimeoutMs, maxBytes: config.maxFeedBytes })
const informationRepository = new InformationRepository(pool)
const knowledge = createKnowledgeService(new KnowledgeRepository(pool))
const collections = createCollectionService(new CollectionRepository(pool))
const goals = createGoalService(new GoalRepository(pool))
const service = createRssIngestionService({ repository, fetchFeed, information: informationRepository })
const intakeRepository = new IntakeRepository(pool)
const fetchWeb = createWebFetcher({ timeoutMs: config.fetchTimeoutMs, maxBytes: config.maxFeedBytes })
const intake = createIntakeService({
  repository: intakeRepository,
  fetchWeb,
  connectFeed: service.connectFeed,
})
const app = buildApp({
  repository,
  service,
  analysisWorker,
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
  intake,
  intakeMaxFileBytes: config.maxIntakeFileBytes,
  collections: config.collectionIngestKey ? { service: collections, installationKey: config.collectionIngestKey } : undefined,
  goals,
})

app.addHook('onClose', async () => { await pool.end() })
await app.listen({ host: config.host, port: config.port })
