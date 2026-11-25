// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createAnalysisWorker } from './worker'

const job = { jobId: 'job-1', snapshotId: 'snapshot-1', title: '标题', contentText: '正文', attemptCount: 1, hasAnalysis: false }
const result = { summary: '摘要', categories: ['分类'], reusable: true, topicSuggestion: '主题', relationReason: '理由', evidenceRefs: [{ start: 0, end: 2 }], model: 'model' }

function repository() {
  return {
    claimNext: vi.fn(async () => job), markCompleted: vi.fn(async () => undefined), markPointsCompleted: vi.fn(async () => undefined),
    markFailure: vi.fn(async () => undefined), markNotConfigured: vi.fn(async () => undefined),
  }
}

describe('unified analysis worker', () => {
  it('stores a validated result', async () => {
    const repo = repository()
    const analyzer = { analyze: vi.fn(async () => result) }
    await createAnalysisWorker({ repository: repo, analyzer, intervalMs: 1000 }).runOnce()
    expect(analyzer.analyze).toHaveBeenCalledWith({ snapshotId: 'snapshot-1', title: '标题', contentText: '正文' })
    expect(repo.markCompleted).toHaveBeenCalledWith('job-1', result)
  })

  it('updates only points when an analysis already exists', async () => {
    const repo = repository()
    repo.claimNext.mockResolvedValueOnce({ ...job, hasAnalysis: true })
    const analyzer = { analyze: vi.fn(async () => result), analyzePoints: vi.fn(async () => ['原文要点']) }
    await createAnalysisWorker({ repository: repo, analyzer, intervalMs: 1000 }).runOnce()
    expect(analyzer.analyzePoints).toHaveBeenCalledWith({ snapshotId: 'snapshot-1', title: '标题', contentText: '正文' })
    expect(repo.markPointsCompleted).toHaveBeenCalledWith('job-1', ['原文要点'])
    expect(repo.markCompleted).not.toHaveBeenCalled()
  })

  it('keeps an unconfigured task recoverable', async () => {
    const repo = repository()
    await createAnalysisWorker({ repository: repo, analyzer: null, intervalMs: 1000 }).runOnce()
    expect(repo.markNotConfigured).toHaveBeenCalledWith('job-1')
  })

  it('persists only the safe analysis error', async () => {
    const repo = repository()
    const analyzer = { analyze: vi.fn(async () => { throw Object.assign(new Error('模型请求受限'), { code: 'AI_RATE_LIMITED', retryable: true }) }) }
    await createAnalysisWorker({ repository: repo, analyzer, intervalMs: 1000 }).runOnce()
    expect(repo.markFailure).toHaveBeenCalledWith('job-1', 'AI_RATE_LIMITED', '模型请求受限', true)
  })
})
