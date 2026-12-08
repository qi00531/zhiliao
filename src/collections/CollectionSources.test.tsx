import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { CollectionSources } from './CollectionSources'

describe('CollectionSources', () => {
  it('restores favorite and liked content with original links', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    render(<CollectionSources items={[
      { id: '1', platform: 'xiaohongshu', title: '产品分析', creatorName: '作者甲', sourceUrl: 'https://www.xiaohongshu.com/explore/1', kinds: ['favorites'] },
      { id: '2', platform: 'douyin', title: '交互案例', creatorName: '作者乙', sourceUrl: 'https://www.douyin.com/video/2', kinds: ['likes'] },
    ]} loading={false} error={null} />)

    expect(screen.getByText('产品分析')).toBeVisible()
    expect(screen.getByText('交互案例')).toBeVisible()
    expect(screen.getByText('收藏')).toBeVisible()
    expect(screen.getByText('喜欢')).toBeVisible()
    await userEvent.click(screen.getAllByRole('button', { name: '打开原始内容' })[0])
    expect(open).toHaveBeenCalledWith('https://www.xiaohongshu.com/explore/1', '_blank', 'noopener,noreferrer')
  })

  it('distinguishes loading, error and empty states', () => {
    const { rerender } = render(<CollectionSources items={[]} loading error={null} />)
    expect(screen.getByText('正在读取收藏内容')).toBeVisible()
    rerender(<CollectionSources items={[]} loading={false} error="收藏内容暂时不可用" />)
    expect(screen.getByText('收藏内容暂时不可用')).toBeVisible()
    rerender(<CollectionSources items={[]} loading={false} error={null} />)
    expect(screen.getByText('还没有同步收藏或喜欢的内容')).toBeVisible()
  })
})
