import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { OfficialAccountSources } from './OfficialAccountSources'

describe('OfficialAccountSources', () => {
  it('shows every article and only opens normalized WeChat links', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    render(<OfficialAccountSources accounts={[]} accountId="" onAccount={() => {}} onMore={() => {}} hasMore={false} articles={[
      { id: '1', accountId: 'a', accountName: '甲', articleId: 'x', title: '安全链接', sourceUrl: 'https://mp.weixin.qq.com/s/a', publishedAt: '2026-12-07T00:00:00Z', receivedAt: '2026-12-07T00:00:00Z', position: 1 },
      { id: '2', accountId: 'a', accountName: '甲', articleId: 'y', title: '错误域名', sourceUrl: 'https://evil.example/s/a', publishedAt: '2026-12-07T00:00:00Z', receivedAt: '2026-12-07T00:00:00Z', position: 1 },
    ]} />)
    expect(screen.getByText('安全链接')).toBeVisible(); expect(screen.getByText('错误域名')).toBeVisible()
    expect(screen.getAllByRole('button', { name: '打开文章' })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: '打开文章' })); expect(open).toHaveBeenCalledWith('https://mp.weixin.qq.com/s/a', '_blank', 'noopener,noreferrer')
  })
})
