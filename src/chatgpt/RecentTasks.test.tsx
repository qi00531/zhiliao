import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { RecentTasks } from './RecentTasks'

describe('recent ChatGPT tasks', () => {
  it('shows a source and keeps a suggestion unconfirmed until clicked', async () => {
    const onUpdate = vi.fn(), onSource = vi.fn()
    const task = { id: '1', title: '整理作品集', status: 'suggested' as const,
      conversationTitle: '春招准备', sourceUrl: 'https://chatgpt.com/c/1', locator: '消息 3–5',
      excerpt: '请整理作品集', createdAt: '2026-10-29T00:00:00Z' }
    render(<RecentTasks tasks={[task]} onSource={onSource} onUpdate={onUpdate} />)
    expect(screen.getByText('整理作品集')).toBeVisible()
    expect(onUpdate).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '查看来源' }))
    expect(onSource).toHaveBeenCalledWith(task)
    await userEvent.click(screen.getByRole('button', { name: '确认行动' }))
    expect(onUpdate).toHaveBeenCalledWith('1', 'confirm')
  })
})
