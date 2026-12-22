import { AnalysisError, type SnapshotAnalyzer } from './types'
import type { AnalysisJob } from './repository'

interface WorkerRepository {
  claimNext(): Promise<AnalysisJob | null>
  markCompleted(jobId: string, result: Awaited<ReturnType<SnapshotAnalyzer['analyze']>>): Promise<void>
  markPointsCompleted?(jobId: string, keyPoints: string[]): Promise<void>
  markFailure(jobId: string, code: string, message: string, retryable: boolean): Promise<void>
  markNotConfigured(jobId: string): Promise<void>
}

export function createAnalysisWorker({ repository, analyzer, intervalMs }: {
  repository: WorkerRepository
  analyzer: SnapshotAnalyzer | null
  intervalMs: number
}) {
  let timer: ReturnType<typeof setInterval> | null = null
  let running = false

  async function runOnce() {
    if (running) return
    running = true
    try {
      const job = await repository.claimNext()
      if (!job) return
      if (!analyzer) { await repository.markNotConfigured(job.jobId); return }
      try {
        const input = { ...(job.purpose && { purpose: job.purpose }), snapshotId: job.snapshotId, title: job.title, contentText: job.contentText }
        if (job.hasAnalysis && analyzer.analyzePoints && repository.markPointsCompleted) {
          const points = await analyzer.analyzePoints(input)
          await repository.markPointsCompleted(job.jobId, points)
        } else {
          const result = await analyzer.analyze(input)
          await repository.markCompleted(job.jobId, result)
        }
      } catch (error) {
        const known = error instanceof AnalysisError || (
          error instanceof Error && typeof (error as AnalysisError).code === 'string' && typeof (error as AnalysisError).retryable === 'boolean'
        )
        const safe = known ? error as AnalysisError : new AnalysisError('AI_UPSTREAM_FAILED', true, '模型服务暂时不可用')
        await repository.markFailure(job.jobId, safe.code, safe.message, safe.retryable)
      }
    } finally { running = false }
  }

  function start() {
    if (timer) return
    timer = setInterval(() => { void runOnce() }, intervalMs)
    timer.unref()
    void runOnce()
  }

  function stop() {
    if (timer) clearInterval(timer)
    timer = null
  }

  return { runOnce, start, stop }
}
