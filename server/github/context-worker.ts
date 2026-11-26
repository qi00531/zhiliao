import { AnalysisError } from '../analysis/types'
import type { GithubContextAnalysis, GithubContextAnalyzer } from './analyzer'
import type { GithubBatchInput, GithubClaimedBatch } from './repository'

interface WorkerRepository {
  claimBatch(now?: Date): Promise<GithubClaimedBatch | null>
  loadBatchInput(batchId: string): Promise<GithubBatchInput | null>
  completeBatch(batchId: string, analysis: GithubContextAnalysis): Promise<void>
  markNotConfigured(batchId: string): Promise<void>
  markBatchFailure(batchId: string, code: string, retryable: boolean): Promise<void>
  recoverStaleBatches(now?: Date): Promise<number>
}

function toSafeAnalysisError(error: unknown): AnalysisError {
  const known = error instanceof AnalysisError || (
    error instanceof Error
    && typeof (error as AnalysisError).code === 'string'
    && typeof (error as AnalysisError).retryable === 'boolean'
  )
  return known
    ? error as AnalysisError
    : new AnalysisError('AI_UPSTREAM_FAILED', true, '模型服务暂时不可用')
}

export function createGithubContextWorker({ repository, analyzer, intervalMs }: {
  repository: WorkerRepository
  analyzer: GithubContextAnalyzer | null
  intervalMs: number
}) {
  let timer: ReturnType<typeof setInterval> | null = null
  let running = false

  async function runOnce(): Promise<void> {
    if (running) return
    running = true
    try {
      const claim = await repository.claimBatch()
      if (!claim) return
      if (!analyzer) {
        await repository.markNotConfigured(claim.batchId)
        return
      }
      const input = await repository.loadBatchInput(claim.batchId)
      if (!input) {
        await repository.markBatchFailure(claim.batchId, 'BATCH_INPUT_MISSING', false)
        return
      }
      try {
        await repository.completeBatch(claim.batchId, await analyzer.analyze(input))
      } catch (error) {
        const safe = toSafeAnalysisError(error)
        await repository.markBatchFailure(claim.batchId, safe.code, safe.retryable)
      }
    } finally {
      running = false
    }
  }

  function start(): void {
    if (timer) return
    timer = setInterval(() => { void runOnce() }, intervalMs)
    timer.unref()
    void (async () => {
      try {
        await repository.recoverStaleBatches()
      } catch {
        // Stale-claim recovery is best effort; polling continues.
      }
      await runOnce()
    })()
  }

  function stop(): void {
    if (timer) clearInterval(timer)
    timer = null
  }

  return { runOnce, start, stop }
}
