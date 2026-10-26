// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { AnalysisRepository } from './repository'

describe('AnalysisRepository', () => {
  it('atomically claims one due snapshot job', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'job-1', snapshot_id: 'snapshot-1', title: '标题', content_text: '正文', attempt_count: 0 }] })
      .mockResolvedValueOnce({ rows: [{ attempt_count: 1 }] })
      .mockResolvedValueOnce({ rows: [] })
    const release = vi.fn()
    const repository = new AnalysisRepository({ connect: vi.fn(async () => ({ query, release })) } as never)

    await expect(repository.claimNext()).resolves.toEqual({
      jobId: 'job-1', snapshotId: 'snapshot-1', title: '标题', contentText: '正文', attemptCount: 1,
    })
    expect(query.mock.calls[1][0]).toContain('for update of j skip locked limit 1')
    expect(query).toHaveBeenLastCalledWith('commit')
    expect(release).toHaveBeenCalledOnce()
  })

  it('stores the analysis and completes the job in one transaction', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] })
    const release = vi.fn()
    const repository = new AnalysisRepository({ connect: vi.fn(async () => ({ query, release })) } as never)
    const result = {
      summary: '摘要', categories: ['分类'], reusable: true, topicSuggestion: '主题',
      relationReason: '理由', evidenceRefs: [{ start: 0, end: 2 }], model: 'model',
    }

    await repository.markCompleted('job-1', result)

    expect(query.mock.calls[1][0]).toContain('insert into content_analyses')
    expect(query.mock.calls[2]).toEqual([expect.stringContaining("status='completed'"), ['job-1']])
    expect(query).toHaveBeenLastCalledWith('commit')
  })

  it('caps retryable failures at three attempts', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] })
    const repository = new AnalysisRepository({ query } as never)

    await repository.markFailure('job-1', 'AI_RATE_LIMITED', '模型请求受限', true)

    expect(query).toHaveBeenCalledWith(expect.stringContaining('attempt_count < 3'), ['job-1', 'AI_RATE_LIMITED', '模型请求受限', true])
  })
})
