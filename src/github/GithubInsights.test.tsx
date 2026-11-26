import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { GithubInsight } from './api'
import { GithubInsights } from './GithubInsights'

const action: GithubInsight = {
  id: 'g1', kind: 'action', title: '处理构建失败', detail: 'Issue 已指派给你',
  repository: 'octocat/test-repo', objectType: 'issue', objectId: '1001', number: 7,
  objectTitle: 'Fix the build', state: 'unread', sourceCount: 2, createdAt: '2026-11-25T10:00:00.000Z',
}

const notice: GithubInsight = {
  ...action,
  id: 'g2', kind: 'notice', title: 'Release 已发布', detail: '新版本已发布',
  objectType: 'release', objectId: '2001', number: null, objectTitle: 'Release 1.0.0', sourceCount: 1,
}

describe('GithubInsights', () => {
  it('renders action and notice cards with repository, object, detail, and source count', () => {
    render(<GithubInsights insights={[action, notice]} onSource={vi.fn()} />)

    const cards = screen.getAllByTestId('github-insight')
    expect(cards).toHaveLength(2)
    expect(within(cards[0]).getByText('行动')).toBeVisible()
    expect(within(cards[0]).getByText('octocat/test-repo · #7')).toBeVisible()
    expect(within(cards[0]).getByText('Fix the build')).toBeVisible()
    expect(within(cards[0]).getByText('Issue 已指派给你')).toBeVisible()
    expect(within(cards[0]).getByRole('button', { name: '查看来源 · 2 条' })).toBeVisible()

    expect(within(cards[1]).getByText('需要知道')).toBeVisible()
    expect(within(cards[1]).getByText('octocat/test-repo')).toBeVisible()
    expect(within(cards[1]).getByText('Release 1.0.0')).toBeVisible()
    expect(within(cards[1]).getByRole('button', { name: '查看来源 · 1 条' })).toBeVisible()
  })

  it('opens the source drawer for the selected insight', async () => {
    const onSource = vi.fn()
    const user = userEvent.setup()
    render(<GithubInsights insights={[action]} onSource={onSource} />)

    await user.click(screen.getByRole('button', { name: '查看来源 · 2 条' }))
    expect(onSource).toHaveBeenCalledWith(action)
  })
})
