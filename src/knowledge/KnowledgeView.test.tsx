import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { KnowledgeView } from './KnowledgeView'

const topic = {
  id: 'topic-1', title: '信息变化检测', summary: '使用稳定正文与内容哈希识别真正变化。',
  primaryCategory: '信息管理', sourceCount: 2,
}

describe('KnowledgeView', () => {
  it('groups real topics by category', () => {
    render(<KnowledgeView topics={[topic]} selected={null} onSelect={vi.fn()} onEvidence={vi.fn()} />)
    expect(screen.getByRole('heading', { name: '信息管理' })).toBeVisible()
    expect(screen.getByText('信息变化检测')).toBeVisible()
    expect(screen.getByText('1 个主题')).toBeVisible()
  })

  it('keeps sources folded and opens one in the shared viewer', async () => {
    const user = userEvent.setup()
    const onEvidence = vi.fn()
    const selected = {
      ...topic,
      sources: [
        { snapshotId: 's1', title: '文章一', kind: 'webpage', sourceUrl: 'https://example.com/1', locator: '网页正文', excerpt: '证据一', capturedAt: '2026-10-26T00:00:00.000Z', relationReason: '支持' },
        { snapshotId: 's2', title: '文章二', kind: 'rss', sourceUrl: 'https://example.com/2', locator: 'RSS 条目', excerpt: '证据二', capturedAt: '2026-10-26T00:00:00.000Z', relationReason: '补充' },
      ],
    }
    render(<KnowledgeView topics={[topic]} selected={selected} onSelect={vi.fn()} onEvidence={onEvidence} />)
    const sources = screen.getByText('2 个来源').closest('details')!
    expect(sources).not.toHaveAttribute('open')
    await user.click(within(sources).getByText('2 个来源'))
    await user.click(within(sources).getByRole('button', { name: /文章一/ }))
    expect(onEvidence).toHaveBeenCalledWith(selected.sources[0])
  })

  it('shows grounded points and opens linked knowledge', async () => {
    const onSelect = vi.fn()
    render(<KnowledgeView topics={[topic, { ...topic, id: 'topic-2', title: '相关方法' }]} selected={{ ...topic, sources: [], keyPoints: ['第一步核对原文', '第二步保存证据'], related: [{ id: 'topic-2', title: '相关方法' }] }} onSelect={onSelect} onEvidence={vi.fn()} />)
    expect(screen.getByText('第一步核对原文')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: /相关方法/ }))
    expect(onSelect).toHaveBeenCalledWith('topic-2')
  })

  it('shows a quiet empty state', () => {
    render(<KnowledgeView topics={[]} selected={null} onSelect={vi.fn()} onEvidence={vi.fn()} />)
    expect(screen.getByText('还没有知识')).toBeVisible()
  })

  it('shows analyzed knowledge for confirmation before any topic is saved', () => {
    const confirm = vi.fn()
    render(<KnowledgeView topics={[]} selected={null} onSelect={vi.fn()} onEvidence={vi.fn()} onConfirmChat={confirm}
      chatSuggestions={[{ snapshotId: 's1', title: '对话', summary: '交叉核对多个信源。', categories: ['研究'], reusable: true, topicSuggestion: '多源核对', relationReason: '', sourceUrl: null, locator: '消息 1', excerpt: '原文' }]} />)
    expect(screen.getByText('多源核对')).toBeVisible()
    expect(screen.queryByText('还没有知识')).not.toBeInTheDocument()
  })
})
