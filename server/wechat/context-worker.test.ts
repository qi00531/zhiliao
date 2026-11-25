// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnalysisError } from '../analysis/types'
import { createWechatContextWorker } from './context-worker'
import type { WechatContextAnalysis, WechatContextInput } from './context-types'

const input: WechatContextInput = {
  batchId: 'batch-1', group: '测试群', messages: [
    { snapshotId: '11111111-1111-4111-8111-111111111111', sentAt: new Date('2026-11-25T10:00:00Z'), senderId: 'u1', text: '周五前交材料', role: 'current' },
  ],
}
const result = {
  model: 'fixture-model', rejected: 0,
  items: [{ kind: 'action' as const, title: '提交材料', detail: '周五前提交',
    sourceMessageIds: ['11111111-1111-4111-8111-111111111111'], normalizedKey: 'key' }],
}

type TestAnalyzer = { analyze: (input: WechatContextInput) => Promise<WechatContextAnalysis> }

function setup(overrides: { analyzer?: TestAnalyzer | null } = {}) {
  const repository = {
    claimNext: vi.fn(async () => ({ batchId: 'batch-1', sessionId: 'group' }) as { batchId: string; sessionId: string } | null),
    loadInput: vi.fn(async () => input as WechatContextInput | null),
    complete: vi.fn(async () => {}),
    markNotConfigured: vi.fn(async () => {}),
    markFailure: vi.fn(async () => {}),
    recoverStaleClaims: vi.fn(async () => 0),
  }
  const analyzer: TestAnalyzer | null = overrides.analyzer === undefined ? { analyze: vi.fn(async () => result) } : overrides.analyzer
  const worker = createWechatContextWorker({ repository, analyzer, intervalMs: 5_000 })
  return { repository, analyzer, worker }
}

afterEach(() => { vi.useRealTimers() })

describe('WeChat context worker', () => {
  it('does nothing when no batch is due', async () => {
    const { repository, worker } = setup()
    repository.claimNext.mockResolvedValue(null)
    await worker.runOnce()
    expect(repository.loadInput).not.toHaveBeenCalled()
    expect(repository.complete).not.toHaveBeenCalled()
  })

  it('keeps a claimed batch unconfigured when no analyzer exists', async () => {
    const { repository, worker } = setup({ analyzer: null })
    await worker.runOnce()
    expect(repository.markNotConfigured).toHaveBeenCalledWith('batch-1')
    expect(repository.loadInput).not.toHaveBeenCalled()
  })

  it('claims, loads, analyzes and completes one batch', async () => {
    const { repository, analyzer, worker } = setup()
    await worker.runOnce()
    expect(analyzer!.analyze).toHaveBeenCalledWith(input)
    expect(repository.complete).toHaveBeenCalledWith('batch-1', result)
  })

  it('completes a valid empty result', async () => {
    const empty = { model: 'fixture-model', rejected: 0, items: [] }
    const { repository, worker } = setup({ analyzer: { analyze: vi.fn(async () => empty) } })
    await worker.runOnce()
    expect(repository.complete).toHaveBeenCalledWith('batch-1', empty)
  })

  it('fails safely when the frozen input is missing', async () => {
    const { repository, worker } = setup()
    repository.loadInput.mockResolvedValue(null)
    await worker.runOnce()
    expect(repository.markFailure).toHaveBeenCalledWith('batch-1', 'BATCH_INPUT_MISSING', '批次消息不可读取', false)
  })

  it('maps a known analyzer error without exposing internals', async () => {
    const { repository, worker } = setup({
      analyzer: { analyze: vi.fn(async () => { throw new AnalysisError('AI_RATE_LIMITED', true, '模型请求受限') }) },
    })
    await worker.runOnce()
    expect(repository.markFailure).toHaveBeenCalledWith('batch-1', 'AI_RATE_LIMITED', '模型请求受限', true)
  })

  it('maps an unknown error to a retryable upstream failure', async () => {
    const { repository, worker } = setup({
      analyzer: { analyze: vi.fn(async () => { throw new Error('secret upstream detail') }) },
    })
    await worker.runOnce()
    expect(repository.markFailure).toHaveBeenCalledWith('batch-1', 'AI_UPSTREAM_FAILED', '模型服务暂时不可用', true)
  })

  it('does not overlap two runOnce cycles', async () => {
    let release: (value: typeof result) => void = () => {}
    const analyze = vi.fn(() => new Promise<typeof result>((resolve) => { release = resolve }))
    const { repository, worker } = setup({ analyzer: { analyze } })

    const first = worker.runOnce()
    await vi.waitFor(() => { expect(analyze).toHaveBeenCalledTimes(1) })
    await worker.runOnce()
    expect(analyze).toHaveBeenCalledTimes(1)

    release(result)
    await first
    expect(repository.complete).toHaveBeenCalledTimes(1)
  })

  it('recovers stale claims before the first poll', async () => {
    vi.useFakeTimers()
    const { repository, worker } = setup()
    worker.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(repository.recoverStaleClaims).toHaveBeenCalledTimes(1)
    worker.stop()
  })
})
