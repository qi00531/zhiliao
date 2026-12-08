import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SourceManagementDrawer } from './SourceManagementDrawer'
import type { SourceConnectionId } from './types'

const rssSources = [
  { id: 'feed-a', title: 'Feed A', url: 'https://a.test/feed', status: 'active' as const, frequency: 'adaptive' as const },
]

const githubStatus = { status: 'connected' as const, repositoryCount: 1, managementUrl: null }

function props(sourceId: SourceConnectionId | null) {
  return {
    sourceId,
    onClose: vi.fn(),
    rssSources,
    onRssUpdate: vi.fn(),
    onRssRun: vi.fn(),
    githubStatus,
    githubLoading: false,
    githubError: null,
    onGithubConnect: vi.fn(),
    onGithubDisconnect: vi.fn(),
    loadGithubDetails: vi.fn(async () => githubStatus),
    wechat: null,
    wechatLoading: false,
    wechatError: null,
    officialAccounts: [{ id: 'a', displayName: '测试号', selected: true }],
    onOfficialSelect: vi.fn(async () => undefined),
    collectionItems: [{ id: 'c1', platform: 'xiaohongshu', title: '产品分析', creatorName: '作者', sourceUrl: 'https://www.xiaohongshu.com/explore/1', kinds: ['favorites'] }],
    collectionsLoading: false,
    collectionsError: null,
  }
}

describe('SourceManagementDrawer', () => {
  it('routes RSS to the existing feed manager', () => {
    render(<SourceManagementDrawer {...props('rss')} />)
    expect(screen.getByRole('dialog', { name: '管理 RSS' })).toBeVisible()
    expect(screen.getByText('Feed A')).toBeVisible()
  })

  it('routes GitHub to the existing connection manager', () => {
    render(<SourceManagementDrawer {...props('github')} />)
    expect(screen.getByRole('dialog', { name: '管理 GitHub' })).toBeVisible()
    expect(screen.getByText('GitHub 已连接')).toBeVisible()
  })

  it('routes WeChat groups without technical fields', () => {
    render(<SourceManagementDrawer {...props('wechat-groups')} />)
    expect(screen.getByRole('dialog', { name: '管理 微信群聊' })).toBeVisible()
    expect(screen.queryByText(/WAL|游标|路径/)).not.toBeInTheDocument()
  })

  it('routes the official accounts to the controlled manager body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ articles: [], nextCursor: null })))
    render(<SourceManagementDrawer {...props('wechat-official')} />)
    expect(screen.getByRole('dialog', { name: '管理 微信公众号' })).toBeVisible()
    expect(await screen.findByText('从现在开始记录新文章，不导入历史内容。取消选择后，已有来源记录仍会保留。')).toBeVisible()
  })

  it('closes from the backdrop and the close button', async () => {
    const user = userEvent.setup()
    const first = props('github')
    const { unmount } = render(<SourceManagementDrawer {...first} />)
    await user.click(screen.getByRole('button', { name: '关闭管理 GitHub' }))
    expect(first.onClose).toHaveBeenCalledTimes(1)
    unmount()

    const second = props('github')
    render(<SourceManagementDrawer {...second} />)
    await user.click(screen.getByRole('button', { name: '关闭' }))
    expect(second.onClose).toHaveBeenCalledTimes(1)
  })

  it('renders nothing for sources without a real manager', () => {
    render(<SourceManagementDrawer {...props('chatgpt')} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('restores collection content in its manager', () => {
    render(<SourceManagementDrawer {...props('collections')} />)
    expect(screen.getByRole('dialog', { name: '管理 收藏与喜欢' })).toBeVisible()
    expect(screen.getByText('产品分析')).toBeVisible()
  })
})
