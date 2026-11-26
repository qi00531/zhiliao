import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { GithubStatus as GithubStatusValue } from './api'
import { GithubStatus } from './GithubStatus'

const connected: GithubStatusValue = {
  status: 'connected',
  repositoryCount: 1,
  managementUrl: 'https://github.com/settings/installations',
}

describe('GithubStatus', () => {
  it('shows only connection state, repository count, manage, and disconnect by default', () => {
    render(<GithubStatus status={connected} loading={false} error={null} onConnect={vi.fn()} onDisconnect={vi.fn()} />)

    expect(screen.getByText('GitHub 已连接')).toBeVisible()
    expect(screen.getByText('已授权仓库 1')).toBeVisible()
    expect(screen.getByRole('link', { name: '管理授权仓库' })).toBeVisible()
    expect(screen.getByRole('button', { name: '断开连接' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '连接详情' })).not.toBeInTheDocument()
    expect(screen.queryByText('最近 Webhook')).not.toBeInTheDocument()
    expect(screen.queryByText('AI_TIMEOUT')).not.toBeInTheDocument()
  })

  it('reveals webhook and task diagnostics only after expanding connection details on an error', async () => {
    const reconnecting: GithubStatusValue = {
      status: 'reconnect_required',
      repositoryCount: 0,
      managementUrl: 'https://github.com/settings/installations',
    }
    const detailed: GithubStatusValue = {
      ...reconnecting,
      details: {
        lastDeliveryAt: '2026-11-25T10:00:00.000Z',
        latestBatch: { status: 'failed', model: 'fixture-model', errorCode: 'AI_TIMEOUT', completedAt: '2026-11-25T10:01:00.000Z' },
      },
    }
    const loadDetails = vi.fn().mockResolvedValue(detailed)
    const user = userEvent.setup()
    render(<GithubStatus
      status={reconnecting}
      loading={false}
      error={null}
      onConnect={vi.fn()}
      onDisconnect={vi.fn()}
      loadDetails={loadDetails}
    />)

    expect(screen.getByText('GitHub 需要重新连接')).toBeVisible()
    expect(screen.queryByText('最近 Webhook')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '连接详情' }))

    expect(loadDetails).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('最近 Webhook')).toBeVisible()
    expect(screen.getByText('最近任务')).toBeVisible()
    expect(screen.getByText(/AI_TIMEOUT/)).toBeVisible()
  })

  it('offers connection for a disconnected account', async () => {
    const onConnect = vi.fn()
    const user = userEvent.setup()
    render(<GithubStatus
      status={{ status: 'not_connected', repositoryCount: 0, managementUrl: null }}
      loading={false}
      error={null}
      onConnect={onConnect}
      onDisconnect={vi.fn()}
    />)

    expect(screen.getByText('尚未连接 GitHub')).toBeVisible()
    expect(screen.queryByRole('button', { name: '断开连接' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '连接 GitHub' }))
    expect(onConnect).toHaveBeenCalledTimes(1)
  })

  it('disconnects through the provided callback', async () => {
    const onDisconnect = vi.fn()
    const user = userEvent.setup()
    render(<GithubStatus status={connected} loading={false} error={null} onConnect={vi.fn()} onDisconnect={onDisconnect} />)

    await user.click(screen.getByRole('button', { name: '断开连接' }))
    expect(onDisconnect).toHaveBeenCalledTimes(1)
  })
})
