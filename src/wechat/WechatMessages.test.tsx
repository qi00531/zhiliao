import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { WechatMessages } from './WechatMessages'
import type { WechatInsight } from './api'

const insights: WechatInsight[] = [
  { id: 'i1', kind: 'action', title: '周五前提交材料', detail: '发送最终版本', group: '测试群', createdAt: '2026-11-25T10:00:00Z', sourceCount: 2 },
  { id: 'i2', kind: 'notice', title: '会议改到三点', detail: '时间已经调整', group: '测试群', createdAt: '2026-11-25T10:00:00Z', sourceCount: 1 },
]

describe('WechatMessages', () => {
  it('renders action and notice semantics and opens sources', () => {
    const onSource = vi.fn()
    render(<WechatMessages insights={insights} onSource={onSource} />)

    expect(screen.getByRole('article', { name: '行动' })).toBeVisible()
    expect(screen.getByRole('article', { name: '需要知道' })).toBeVisible()
    expect(screen.getByText('周五前提交材料')).toBeVisible()
    expect(screen.getByText('发送最终版本')).toBeVisible()
    expect(screen.getByText('查看来源 · 2 条')).toBeVisible()
    fireEvent.click(screen.getAllByText(/查看来源/)[0])
    expect(onSource).toHaveBeenCalledWith(insights[0])
  })

  it('renders nothing for an empty insight list', () => {
    const { container } = render(<WechatMessages insights={[]} onSource={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })
})
