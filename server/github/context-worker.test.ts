// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnalysisError } from '../analysis/types'
import { createGithubContextWorker } from './context-worker'
import type { GithubContextAnalysis } from './analyzer'
import type { GithubBatchInput, GithubClaimedBatch } from './repository'

const input: GithubBatchInput = {
  batchId: 'batch-1',
  object: {
    repositoryId: '456', repository: 'octocat/test-repo', objectType: 'issue', objectId: '1001',
    number: 7, title: 'Fix the build', sourceUrl: 'https://github.com/octocat/test-repo/issues/7',
    lastEventType: 'issues', lastAction: 'assigned', lastOccurredAt: new Date('2026-11-25T10:00:00Z'),
    currentUserRelation: 'assignee',
  },
  events: [{
    eventId: '11111111-1111-4111-8111-111111111111', deliveryId: 'delivery-1', role: 'current',
    eventType: 'issues', action: 'assigned', repository: 'octocat/test-repo', repositoryId: '456',
    objectType: 'issue', objectId: '1001', number: 7, title: 'Fix the build', body: 'Details',
    actor: 'alice', occurredAt: new Date('2026-11-25T10:00:00Z'),
    sourceUrl: 'https://github.com/octocat/test-repo/issues/7', currentUserRelation: 'assignee',
    snapshotId: '33333333-3333-4333-8333-333333333333',
  }],
}

const result: GithubContextAnalysis = {
  model: 'fixture-model',
  rejected: 0,
  items: [{
    kind: 'action',
    title: '处理构建失败',
    detail: 'Issue 已指派给你',
    sourceEventIds: ['11111111-1111-4111-8111-111111111111'],
    normalizedKey: 'key',
  }],
}

type TestAnalyzer = { analyze: (input: GithubBatchInput) => Promise<GithubContextAnalysis> }

function setup(overrides: { analyzer?: TestAnalyzer | null } = {}) {
  const repository = {
    claimBatch: vi.fn(async () => ({
      batchId: 'batch-1', repositoryId: '456', objectType: 'issue', objectId: '1001',
    }) as GithubClaimedBatch | null),
    loadBatchInput: vi.fn(async () => input as GithubBatchInput | null),
    completeBatch: vi.fn(async () => undefined),
    markNotConfigured: vi.fn(async () => undefined),
    markBatchFailure: vi.fn(async () => undefined),
    recoverStaleBatches: vi.fn(async () => 0),
  }
  const analyzer: TestAnalyzer | null = overrides.analyzer === undefined
    ? { analyze: vi.fn(async () => result) }
    : overrides.analyzer
  const worker = createGithubContextWorker({ repository, analyzer, intervalMs: 5_000 })
  return { repository, analyzer, worker }
}

afterEach(() => { vi.useRealTimers() })

describe('GitHub context worker', () => {
  it('does nothing when no batch is due', async () => {
    const { repository, worker } = setup()
    repository.claimBatch.mockResolvedValue(null)
    await worker.runOnce()
    expect(repository.loadBatchInput).not.toHaveBeenCalled()
    expect(repository.completeBatch).not.toHaveBeenCalled()
  })

  it('keeps a claimed batch unconfigured when no analyzer exists', async () => {
    const { repository, worker } = setup({ analyzer: null })
    await worker.runOnce()
    expect(repository.markNotConfigured).toHaveBeenCalledWith('batch-1')
    expect(repository.loadBatchInput).not.toHaveBeenCalled()
  })

  it('claims, loads, analyzes, and completes one batch', async () => {
    const { repository, analyzer, worker } = setup()
    await worker.runOnce()
    expect(analyzer!.analyze).toHaveBeenCalledWith(input)
    expect(repository.completeBatch).toHaveBeenCalledWith('batch-1', result)
  })

  it('completes a valid empty result', async () => {
    const empty: GithubContextAnalysis = { model: 'fixture-model', rejected: 0, items: [] }
    const { repository, worker } = setup({ analyzer: { analyze: vi.fn(async () => empty) } })
    await worker.runOnce()
    expect(repository.completeBatch).toHaveBeenCalledWith('batch-1', empty)
  })

  it('fails safely when the frozen input is missing', async () => {
    const { repository, worker } = setup()
    repository.loadBatchInput.mockResolvedValue(null)
    await worker.runOnce()
    expect(repository.markBatchFailure).toHaveBeenCalledWith('batch-1', 'BATCH_INPUT_MISSING', false)
  })

  it('maps known analyzer errors without exposing internals', async () => {
    const { repository, worker } = setup({
      analyzer: { analyze: vi.fn(async () => { throw new AnalysisError('AI_RATE_LIMITED', true, '模型请求受限') }) },
    })
    await worker.runOnce()
    expect(repository.markBatchFailure).toHaveBeenCalledWith('batch-1', 'AI_RATE_LIMITED', true)
  })

  it('maps an unknown error to a retryable upstream failure', async () => {
    const { repository, worker } = setup({
      analyzer: { analyze: vi.fn(async () => { throw new Error('secret upstream detail') }) },
    })
    await worker.runOnce()
    expect(repository.markBatchFailure).toHaveBeenCalledWith('batch-1', 'AI_UPSTREAM_FAILED', true)
  })

  it('does not overlap two runOnce cycles', async () => {
    let release: (value: GithubContextAnalysis) => void = () => {}
    const analyze = vi.fn(() => new Promise<GithubContextAnalysis>((resolve) => { release = resolve }))
    const { repository, worker } = setup({ analyzer: { analyze } })

    const first = worker.runOnce()
    await vi.waitFor(() => { expect(analyze).toHaveBeenCalledTimes(1) })
    await worker.runOnce()
    expect(analyze).toHaveBeenCalledTimes(1)

    release(result)
    await first
    expect(repository.completeBatch).toHaveBeenCalledTimes(1)
  })

  it('recovers stale claims before the first poll', async () => {
    vi.useFakeTimers()
    const { repository, worker } = setup()
    worker.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(repository.recoverStaleBatches).toHaveBeenCalledTimes(1)
    worker.stop()
  })
})
