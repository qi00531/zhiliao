import { GithubNormalizationError, normalizeGithubTask } from './normalize'
import { GithubRelayError, type GithubRelayTask } from './relay-client'
import { GithubRepositoryError, type GithubIngestResult } from './repository'
import type { GithubControlEvent, NormalizedGithubEvent } from './types'

interface IngestRelay {
  lease(limit: number): Promise<GithubRelayTask[]>
  ack(taskId: string, leaseId: string): Promise<void>
  release(taskId: string, leaseId: string, error: { code: string; retryable: boolean }): Promise<void>
}

interface IngestRepository {
  ingestEvent(event: NormalizedGithubEvent): Promise<GithubIngestResult>
  applyControl(control: GithubControlEvent): Promise<void>
}

export interface GithubIngestWorkerOptions {
  relay: IngestRelay
  repository: IngestRepository
  currentGithubLogin: string | null
  intervalMs: number
  leaseLimit?: number
}

const DEFAULT_LEASE_LIMIT = 20

export function safeGithubError(error: unknown): { code: string; retryable: boolean } {
  if (error instanceof GithubRelayError) {
    return { code: error.code, retryable: error.retryable }
  }
  if (error instanceof GithubNormalizationError) {
    return { code: error.code, retryable: false }
  }
  if (error instanceof GithubRepositoryError) {
    return {
      code: error.code,
      retryable: error.code === 'GITHUB_EVENT_UNAVAILABLE' || error.code === 'GITHUB_BATCH_NOT_FOUND',
    }
  }
  return { code: 'LOCAL_DB_FAILED', retryable: true }
}

export function createGithubIngestWorker({
  relay,
  repository,
  currentGithubLogin,
  intervalMs,
  leaseLimit = DEFAULT_LEASE_LIMIT,
}: GithubIngestWorkerOptions) {
  let timer: ReturnType<typeof setInterval> | null = null
  let running = false

  async function runOnce(): Promise<void> {
    if (running) return
    running = true
    try {
      let tasks: GithubRelayTask[]
      try {
        tasks = await relay.lease(leaseLimit)
      } catch {
        // A relay outage is transient; local state is not touched.
        return
      }

      for (const task of tasks) {
        try {
          const normalized = normalizeGithubTask(task, currentGithubLogin)
          if (normalized.kind === 'control') {
            await repository.applyControl(normalized)
          } else {
            await repository.ingestEvent(normalized)
          }
          await relay.ack(task.taskId, task.leaseId)
        } catch (error) {
          const safe = safeGithubError(error)
          try {
            await relay.release(task.taskId, task.leaseId, safe)
          } catch {
            // The lease will expire and be re-delivered; local data remains committed.
          }
        }
      }
    } finally {
      running = false
    }
  }

  function start(): void {
    if (timer) return
    timer = setInterval(() => { void runOnce() }, intervalMs)
    timer.unref()
    void runOnce()
  }

  function stop(): void {
    if (timer) clearInterval(timer)
    timer = null
  }

  return { runOnce, start, stop }
}
