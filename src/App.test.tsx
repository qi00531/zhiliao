import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'

const topic = { id: 'topic-1', title: '信息变化检测', summary: '稳定正文与内容哈希用于识别真正变化。', primaryCategory: '信息管理', sourceCount: 1 }

function server(items: unknown[] = [], initialTopics: unknown[] = []) {
  let topics = [...initialTopics]
  const request = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url === '/api/rss/sources') return Response.json({ sources: [] })
    if (url === '/api/rss/items') return Response.json({ items })
    if (url === '/api/knowledge/topics' && (!init?.method || init.method === 'GET')) return Response.json({ topics })
    if (url === '/api/knowledge/topics/topic-1') return Response.json({ ...topic, sources: [] })
    if (url === '/api/knowledge/confirm') { topics = [topic]; return Response.json({ ...topic, sources: [] }, { status: 201 }) }
    return Response.json({ error: { code: 'NOT_FOUND', message: '不存在' } }, { status: 404 })
  })
  vi.stubGlobal('fetch', request)
  return request
}

afterEach(() => vi.unstubAllGlobals())

describe('知了真实数据界面', () => {
  it('starts with a quiet real-data empty state and no poster demo', async () => {
    server()
    render(<App />)
    expect(await screen.findByText('暂时没有新信息')).toBeVisible()
    expect(screen.queryByText('完成黑客松海报')).not.toBeInTheDocument()
    expect(screen.queryByText('13:45 前完成组队确认')).not.toBeInTheDocument()
  })

  it('opens the same intake drawer from both global entries', async () => {
    server()
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '导入新信息' }))
    expect(screen.getByRole('dialog', { name: '接入信息' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '关闭' }))
    await user.click(screen.getByRole('button', { name: '快速接入' }))
    expect(screen.getByRole('dialog', { name: '接入信息' })).toBeVisible()
  })

  it('loads persisted knowledge from the server', async () => {
    server([], [topic])
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '知识库' }))
    expect(await screen.findByText('信息变化检测')).toBeVisible()
    await user.click(screen.getByText('信息变化检测'))
    expect(await screen.findByText('稳定正文与内容哈希用于识别真正变化。')).toBeVisible()
  })

  it('confirms analyzed RSS content before it appears in knowledge', async () => {
    const item = {
      id: 'item-1', sourceId: 'source-1', snapshotId: 'snapshot-1', sourceTitle: 'Example', title: '真实更新',
      url: 'https://example.com/1', summaryText: '原始摘要', publishedAt: '2026-10-26T00:00:00Z',
      firstSeenAt: '2026-10-26T00:00:00Z', initialImport: false,
      analysis: { status: 'completed', summary: '稳定正文与内容哈希用于识别真正变化。', reusable: true, topicSuggestion: '信息变化检测' },
    }
    const request = server([item])
    const user = userEvent.setup()
    render(<App />)
    const card = await screen.findByTestId('rss-item')
    await user.click(within(card).getByRole('button', { name: '查看详情' }))
    await user.click(within(card).getByRole('button', { name: '保存相关知识' }))
    expect(request).toHaveBeenCalledWith('/api/knowledge/confirm', expect.objectContaining({ method: 'POST' }))
    expect(screen.getByRole('status')).toHaveTextContent('已保存到知识库')
    await user.click(screen.getByRole('button', { name: '知识库' }))
    expect(await screen.findByText('信息变化检测')).toBeVisible()
  })
})
