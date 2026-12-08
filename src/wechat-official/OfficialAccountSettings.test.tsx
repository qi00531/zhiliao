import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { OfficialAccountSettings } from './OfficialAccountSettings'

describe('OfficialAccountSettings', () => {
  it('renders the controlled manager and explains the baseline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ articles: [], nextCursor: null })))
    const onSelect = vi.fn(async () => undefined)
    const user = userEvent.setup()
    render(<OfficialAccountSettings accounts={[{ id: 'a', displayName: '测试号', selected: false }]} onSelect={onSelect} />)

    expect(screen.getByRole('textbox', { name: '搜索公众号' })).toBeVisible()
    expect(screen.getByText('从现在开始记录新文章，不导入历史内容。取消选择后，已有来源记录仍会保留。')).toBeVisible()
    expect(screen.queryByText(/WAL|游标|数据库路径/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('checkbox'))
    expect(onSelect).toHaveBeenCalledWith('a', true)
  })
})
