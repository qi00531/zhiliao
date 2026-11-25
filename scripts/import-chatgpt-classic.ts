import { readClassicCache } from '../server/chatgpt/classic-cache'
import { createChatgptTaskAnalyzer } from '../server/chatgpt/analyze-tasks'
import { createChatgptImportService } from '../server/chatgpt/service'
import { ChatgptTasksRepository } from '../server/chatgpt/tasks-repository'
import { readConfig } from '../server/config'
import { migrate } from '../server/db/migrate'
import { createPool } from '../server/db/pool'
import { InformationRepository } from '../server/information/repository'

const cacheDirectory = process.argv[2]
if (!cacheDirectory) throw new Error('用法: npm run chatgpt:import-classic -- <ChatGPT/Cache/Cache_Data 路径>')
const config = readConfig(process.env)
if (!config.ai) throw new Error('请先配置 AI_BASE_URL、AI_API_KEY 和 AI_MODEL')
const pool = createPool(config.databaseUrl)
try {
  await migrate(pool)
  const cache = await readClassicCache(cacheDirectory)
  console.log(JSON.stringify({ active: cache.activeCount, archived: cache.archivedCount,
    cachedDetails: cache.cachedDetailCount, eligibleConversations: cache.conversations.length }))
  const intake = createChatgptImportService(new InformationRepository(pool))
  const tasks = new ChatgptTasksRepository(pool)
  const analyze = createChatgptTaskAnalyzer(config.ai)
  const imported = await intake.importConversations(cache.conversations)
  let analyzed = 0, suggested = 0, failed = 0
  for (const conversation of cache.conversations) {
    const state = await tasks.needsAnalysis(conversation)
    if (!state.needed) continue
    try {
      const extracted = await analyze(conversation)
      await tasks.saveAnalysis(conversation, state.hash, config.ai.model, extracted,
        imported.snapshotIds.get(conversation.id) ?? [])
      analyzed += 1; suggested += extracted.length
    } catch (error) {
      failed += 1
      console.error('对话任务分析失败:', error instanceof Error ? error.message : 'UNKNOWN')
    }
  }
  console.log(JSON.stringify({ newSegments: imported.newSegments, analyzed, suggested, failed }))
} finally { await pool.end() }
