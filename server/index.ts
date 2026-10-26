import { buildApp } from './app'
import { createOpenAiCompatibleAnalyzer } from './ai/openai-compatible'
import { AnalysisRepository } from './ai/repository'
import { createAnalysisWorker } from './ai/worker'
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

const config = readConfig(process.env)
const pool = createPool(config.databaseUrl)
await migrate(pool)
const repository = new RssRepository(pool)
const analysisRepository = new AnalysisRepository(pool)
const analyzer = config.ai ? createOpenAiCompatibleAnalyzer(config.ai) : null
const analysisWorker = createAnalysisWorker({ repository: analysisRepository, analyzer, intervalMs: 5_000 })
const fetchFeed = createFeedFetcher({ timeoutMs: config.fetchTimeoutMs, maxBytes: config.maxFeedBytes })
const informationRepository = new InformationRepository(pool)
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
    requeue: analysisRepository.requeue.bind(analysisRepository),
  },
  intake,
  intakeMaxFileBytes: config.maxIntakeFileBytes,
})

app.addHook('onClose', async () => { await pool.end() })
await app.listen({ host: config.host, port: config.port })
