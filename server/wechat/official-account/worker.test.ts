// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { AnalysisError } from '../../analysis/types'
import { createOfficialAccountWorker } from './worker'

function setup(analyzer: { analyze: ReturnType<typeof vi.fn> } | null = { analyze: vi.fn(async () => ({ items: [], model: 'fixture', rejected: 0 })) }) {
  const repository = {
    claimBatch: vi.fn(async () => 'b1' as string | null), loadBatchInput: vi.fn(async () => ({ batchId: 'b1', goals: [], articles: [] })),
    completeBatch: vi.fn(async () => {}), markBatchFailure: vi.fn(async () => {}), recoverStaleBatches: vi.fn(async () => {}),
  }
  const goals = { listActiveGoalTitles: vi.fn(async () => [{ id: 'g1', title: '目标' }]) }
  return { repository, goals, worker: createOfficialAccountWorker({ repository: repository as never, goals: goals as never, analyzer: analyzer as never, intervalMs: 5000 }) }
}

describe('official account worker', () => {
  it('claims, loads goals, analyzes and completes', async () => {
    const { repository, goals, worker } = setup()
    await worker.runOnce()
    expect(goals.listActiveGoalTitles).toHaveBeenCalled()
    expect(repository.completeBatch).toHaveBeenCalledWith('b1', [], 'fixture')
  })

  it('keeps articles retryable when AI is not configured', async () => {
    const { repository, worker } = setup(null)
    await worker.runOnce()
    expect(repository.markBatchFailure).toHaveBeenCalledWith('b1', 'AI_NOT_CONFIGURED', '模型尚未配置', true)
  })

  it('maps transient analyzer errors without dropping the batch', async () => {
    const analyzer = { analyze: vi.fn(async () => { throw new AnalysisError('AI_RATE_LIMITED', true, '模型请求受限') }) }
    const { repository, worker } = setup(analyzer)
    await worker.runOnce()
    expect(repository.markBatchFailure).toHaveBeenCalledWith('b1', 'AI_RATE_LIMITED', '模型请求受限', true)
  })

  it('does not overlap runs', async () => {
    let release!: () => void
    const analyzer = { analyze: vi.fn(() => new Promise((resolve) => { release = () => resolve({ items: [], model: 'fixture', rejected: 0 }) })) }
    const { repository, worker } = setup(analyzer)
    const first = worker.runOnce(); await vi.waitFor(() => expect(analyzer.analyze).toHaveBeenCalled())
    await worker.runOnce(); expect(repository.claimBatch).toHaveBeenCalledTimes(1)
    release(); await first
  })
})
