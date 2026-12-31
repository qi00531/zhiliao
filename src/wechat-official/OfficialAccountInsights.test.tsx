import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { OfficialAccountInsights } from './OfficialAccountInsights'

describe('OfficialAccountInsights', () => {
  it('shows only insight cards and opens exact sources', async () => {
    const onSource = vi.fn(); const insight = { id: 'i1', title: 'GitHub 权限更新', detail: '与当前目标相关', sourceCount: 2 }
    render(<OfficialAccountInsights insights={[insight]} onSource={onSource} />)
    expect(screen.getByRole('article', { name: '需要知道' })).toBeVisible(); expect(screen.getByText('GitHub 权限更新')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: '查看来源 · 2 篇' })); expect(onSource).toHaveBeenCalledWith(insight)
  })
})
