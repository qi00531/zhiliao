import { AnalysisError } from '../analysis/types'
import type { WechatContextAnalysis, WechatContextAnalyzer, WechatContextInput } from './context-types'

interface WorkerRepository {
  claimNext(now?: Date): Promise<{ batchId: string; sessionId: string } | null>
  loadInput(batchId: string): Promise<WechatContextInput | null>
  complete(batchId: string, result: WechatContextAnalysis): Promise<void>
  markNotConfigured(batchId: string): Promise<void>
  markFailure(batchId: string, code: string, message: string, retryable: boolean): Promise<void>
  recoverStaleClaims(now?: Date): Promise<number>
}

function toSafeAnalysisError(error: unknown) {
  const known = error instanceof AnalysisError || (
    error instanceof Error
    && typeof (error as AnalysisError).code === 'string'
    && typeof (error as AnalysisError).retryable === 'boolean'
  )
  return known
    ? error as AnalysisError
    : new AnalysisError('AI_UPSTREAM_FAILED', true, '模型服务暂时不可用')
}

export function createWechatContextWorker({ repository, analyzer, intervalMs }: {
  repository: WorkerRepository
  analyzer: WechatContextAnalyzer | null
  intervalMs: number
}) {
  let timer: ReturnType<typeof setInterval> | null = null
  let running = false

  async function runOnce() {
    if (running) return
    running = true
    try {
      const claim = await repository.claimNext()
      if (!claim) return
      if (!analyzer) {
        await repository.markNotConfigured(claim.batchId)
        return
      }
      const input = await repository.loadInput(claim.batchId)
      if (!input) {
        await repository.markFailure(claim.batchId, 'BATCH_INPUT_MISSING', '批次消息不可读取', false)
        return
      }
      try {
        await repository.complete(claim.batchId, await analyzer.analyze(input))
      } catch (error) {
        const safe = toSafeAnalysisError(error)
        await repository.markFailure(claim.batchId, safe.code, safe.message, safe.retryable)
      }
    } finally {
      running = false
    }
  }

  function start() {
    if (timer) return
    timer = setInterval(() => { void runOnce() }, intervalMs)
    timer.unref()
    void (async () => {
      try {
        await repository.recoverStaleClaims()
      } catch {
        // Stale-claim recovery is best effort; polling continues.
      }
      await runOnce()
    })()
  }

  function stop() {
    if (timer) clearInterval(timer)
    timer = null
  }

  return { runOnce, start, stop }
}
