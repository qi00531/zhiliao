import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SourceConnections } from './SourceConnections'
import type { SourceConnection } from './types'

const sources: SourceConnection[] = [
  { id: 'rss', name: 'RSS', status: 'running', experimental: false, canToggle: true, canManage: true },
  { id: 'github', name: 'GitHub', status: 'running', experimental: false, canToggle: false, canManage: true },
  { id: 'wechat-groups', name: '微信群聊', status: 'attention', experimental: false, canToggle: false, canManage: true },
  { id: 'wechat-official', name: '微信公众号', status: 'paused', experimental: false, canToggle: false, canManage: true },
  { id: 'chatgpt', name: 'ChatGPT', status: 'disconnected', experimental: false, canToggle: false, canManage: false },
  { id: 'collections', name: '收藏与喜欢', status: 'disconnected', experimental: true, canToggle: false, canManage: false },
]

describe('SourceConnections', () => {
  it('shows only names, concise statuses and available actions', () => {
    render(<SourceConnections sources={sources} busyId={null} onToggle={vi.fn()} onManage={vi.fn()} />)
    expect(screen.getAllByTestId('source-connection')).toHaveLength(6)
    expect(screen.getAllByText('运行中')).toHaveLength(2)
    expect(screen.getByText('已暂停')).toBeVisible()
    expect(screen.getByText('需要处理')).toBeVisible()
    expect(screen.getAllByText('未连接')).toHaveLength(2)
    expect(screen.queryByText(/最近|已授权|个公众号|尽快|WAL|游标/)).not.toBeInTheDocument()
  })

  it('always renders switches but enables only controls backed by a real API', async () => {
    const onToggle = vi.fn()
    render(<SourceConnections sources={sources} busyId={null} onToggle={onToggle} onManage={vi.fn()} />)
    const rss = screen.getByTestId('source-connection-rss')
    await userEvent.click(within(rss).getByRole('switch', { name: '暂停 RSS' }))
    expect(onToggle).toHaveBeenCalledWith('rss', false)
    expect(screen.getAllByRole('switch')).toHaveLength(6)
    expect(within(screen.getByTestId('source-connection-github')).getByRole('switch', { name: '暂停 GitHub' })).toBeDisabled()
    expect(within(screen.getByTestId('source-connection-chatgpt')).getByRole('switch', { name: '开启 ChatGPT' })).toBeDisabled()
  })

  it('routes management and marks only the experimental source', async () => {
    const onManage = vi.fn()
    render(<SourceConnections sources={sources} busyId={null} onToggle={vi.fn()} onManage={onManage} />)
    await userEvent.click(within(screen.getByTestId('source-connection-github')).getByRole('button', { name: '管理 GitHub' }))
    expect(onManage).toHaveBeenCalledWith('github')
    expect(screen.getAllByText('实验性')).toHaveLength(1)
  })
})
