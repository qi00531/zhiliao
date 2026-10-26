// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { KnowledgeRepository } from './repository'

describe('KnowledgeRepository', () => {
  it('reads only a completed suggestion in the current workspace', async () => {
    const query = vi.fn(async () => ({ rows: [] }))
    const repository = new KnowledgeRepository({ query } as never, 'workspace-1')
    await repository.getSuggestion('snapshot-1')
    expect(query).toHaveBeenCalledWith(expect.stringContaining("j.status='completed'"), ['snapshot-1', 'workspace-1'])
  })

  it('upserts a topic and source relation in one transaction', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'topic-1' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'topic-1', title: '主题', summary: '摘要', primary_category: '分类' }] })
      .mockResolvedValueOnce({ rows: [] })
    const release = vi.fn()
    const repository = new KnowledgeRepository({ connect: vi.fn(async () => ({ query, release })) } as never, 'workspace-1')

    await repository.upsertConfirmedTopic({
      snapshotId: 'snapshot-1', summary: '摘要', categories: ['分类'], reusable: true,
      topicSuggestion: '主题', relationReason: '补充',
    })

    expect(query.mock.calls[1][0]).toContain('insert into knowledge_topics')
    expect(query.mock.calls[2][0]).toContain('insert into knowledge_topic_sources')
    expect(query).toHaveBeenLastCalledWith('commit')
    expect(release).toHaveBeenCalledOnce()
  })
})
