import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { OfficialAccountSettings } from './OfficialAccountSettings'

describe('OfficialAccountSettings', () => {
  it('keeps the compact settings row and explains the baseline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ articles: [], nextCursor: null })))
    render(<OfficialAccountSettings status={{ status: 'connected', selectedCount: 1, lastSuccessAt: null, frequency: 'immediate' }} accounts={[{ id: 'a', displayName: '测试号', selected: false }]} loading={false} error={null} onSelect={vi.fn()} />)
    expect(screen.getByText('正在关注')).toBeVisible(); expect(screen.getByText('1 个公众号 · 尽快')).toBeVisible()
    expect(screen.queryByText(/WAL|游标|数据库路径/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '管理公众号' }))
    expect(screen.getByText('从现在开始记录新文章，不导入历史内容。取消选择后，已有来源记录仍会保留。')).toBeVisible()
  })
})
