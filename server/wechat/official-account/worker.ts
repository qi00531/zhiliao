import { AnalysisError } from '../../analysis/types'
import type { GoalRepository } from '../../goals/repository'
import type { OfficialAccountAnalyzer } from './analyzer'
import type { OfficialAccountRepository } from './repository'

interface WorkerRepository extends Pick<OfficialAccountRepository,
  'claimBatch' | 'loadBatchInput' | 'completeBatch' | 'markBatchFailure' | 'recoverStaleBatches'> {}

function safeError(error: unknown) {
  return error instanceof AnalysisError ? error : new AnalysisError('AI_UPSTREAM_FAILED', true, '模型服务暂时不可用')
}

export function createOfficialAccountWorker(options: {
  repository: WorkerRepository
  goals: Pick<GoalRepository, 'listActiveGoalTitles'>
  analyzer: OfficialAccountAnalyzer | null
  intervalMs: number
}) {
  let timer: ReturnType<typeof setInterval> | null = null
  let running = false

  async function runOnce() {
    if (running) return
    running = true
    try {
      const batchId = await options.repository.claimBatch()
      if (!batchId) return
      if (!options.analyzer) {
        await options.repository.markBatchFailure(batchId, 'AI_NOT_CONFIGURED', '模型尚未配置', true)
        return
      }
      try {
        const goals = await options.goals.listActiveGoalTitles()
        const input = await options.repository.loadBatchInput(batchId, goals)
        const result = await options.analyzer.analyze(input)
        await options.repository.completeBatch(batchId, result.items, result.model)
      } catch (error) {
        const mapped = safeError(error)
        await options.repository.markBatchFailure(batchId, mapped.code, mapped.message, mapped.retryable)
      }
    } finally { running = false }
  }

  function start() {
    if (timer) return
    timer = setInterval(() => { void runOnce() }, options.intervalMs)
    timer.unref()
    void options.repository.recoverStaleBatches().catch(() => undefined).then(runOnce)
  }

  function stop() {
    if (timer) clearInterval(timer)
    timer = null
  }

  return { runOnce, start, stop }
}
