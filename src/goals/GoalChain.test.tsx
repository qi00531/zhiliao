import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GoalChain } from './GoalChain'

afterEach(() => vi.unstubAllGlobals())

describe('goal task chain', () => {
  it('keeps the current todo visible when a new suggestion also exists', async () => {
    const active = { id: 'active-chain', goalId: 'goal-1', goalTitle: '准备面试', status: 'active', currentItemId: 'item-1', steps: [
      { id: 'step-1', position: 0, title: '学习面试方法', status: 'current', sources: [{ itemId: 'item-1', title: '面试视频', sourceUrl: 'https://example.com/video', completed: false }] },
    ] }
    const suggested = { ...active, id: 'suggested-chain', status: 'suggested', currentItemId: null }
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ chains: [suggested, active] })))
    render(<GoalChain goal={{ id: 'goal-1', title: '准备面试', status: 'active' }} />)
    expect(within(await screen.findByRole('group', { name: '当前待办' })).getByText('面试视频')).toBeVisible()
    expect(screen.queryByRole('button', { name: '确认任务链' })).not.toBeInTheDocument()
  })

  it('shows sourced steps and keeps a generated chain pending until confirmation', async () => {
    const chain = { id: 'chain-1', goalId: 'goal-1', goalTitle: '准备面试', status: 'suggested', currentItemId: null,
      steps: [{ id: 'step-1', position: 0, title: '整理面试问题', status: 'pending', sources: [{ itemId: 'item-1', title: '面试经验', sourceUrl: 'https://example.com/post', completed: false }] },
        { id: 'step-2', position: 1, title: '准备作品集', status: 'pending', sources: [{ itemId: 'item-2', title: '作品集经验', sourceUrl: 'https://example.com/portfolio', completed: false }] }] }
    const request = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/task-chains') && !init?.method) return Response.json({ chains: [] })
      if (url.endsWith('/generate')) return Response.json({ chain, matched: 1, scanned: 3 })
      if (url.endsWith('/confirm')) return Response.json({ ...chain, status: 'active', currentItemId: 'item-1', steps: [{ ...chain.steps[0], status: 'current' }, chain.steps[1]] })
      if (url.endsWith('/complete-current')) return Response.json({ ...chain, status: 'active', currentItemId: 'item-1', steps: [{ ...chain.steps[0], status: 'current', sources: [{ ...chain.steps[0].sources[0], completed: true }] }, chain.steps[1]] })
      return Response.json({}, { status: 404 })
    })
    vi.stubGlobal('fetch', request)
    const user = userEvent.setup()
    render(<GoalChain goal={{ id: 'goal-1', title: '准备面试', status: 'active' }} />)
    await user.click(screen.getByRole('button', { name: '从收藏和喜欢生成' }))
    expect((await screen.findAllByText('整理面试问题'))[0]).toBeVisible()
    expect(screen.getByRole('button', { name: '确认任务链' })).toBeVisible()
    await user.click(screen.getByText('查看任务链 · 2 步'))
    expect(within(screen.getByRole('list')).getByRole('link', { name: '面试经验' })).toHaveAttribute('href', 'https://example.com/post')
    await user.click(screen.getByRole('button', { name: '确认任务链' }))
    const todo = await screen.findByRole('group', { name: '当前待办' })
    expect(within(todo).getByText('面试经验')).toBeVisible()
    expect(within(todo).getByRole('link', { name: '面试经验' })).toHaveAttribute('href', 'https://example.com/post')
    expect(within(todo).getByRole('link', { name: '面试经验' })).toHaveAttribute('target', '_blank')
    expect(within(todo).queryByText('作品集经验')).not.toBeInTheDocument()
    expect(screen.getByText('任务链 · 2 步').closest('details')).not.toHaveAttribute('open')
    await user.click(within(todo).getByRole('checkbox'))
    expect(await within(todo).findByRole('checkbox')).toBeChecked()
    expect(within(todo).getByRole('link', { name: '面试经验' })).toHaveClass('is-completed')
  })
})
