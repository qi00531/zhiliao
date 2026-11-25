import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { WechatOverview } from './api'
import { WechatSyncStatus } from './WechatSyncStatus'

function overview(lastRun: WechatOverview['lastRun']): WechatOverview {
  return { status: 'connected', lastRun, analysis: null, insights: [] }
}

describe('WechatSyncStatus', () => {
  it('shows an initial connection state', () => {
    render(<WechatSyncStatus overview={null} loading error={null} />)
    expect(screen.getByText('正在连接微信本地同步')).toBeVisible()
  })

  it('shows an explicit backend error', () => {
    render(<WechatSyncStatus overview={null} loading={false} error="微信同步服务未连接" />)
    expect(screen.getByText('微信同步服务未连接')).toBeVisible()
    expect(screen.getByText('请同时启动知了前端与后端服务')).toBeVisible()
  })

  it('does not claim a connection without a run', () => {
    render(<WechatSyncStatus overview={overview(null)} loading={false} error={null} />)
    expect(screen.getByText('微信本地同步尚未运行')).toBeVisible()
  })

  it('describes a plaintext snapshot honestly', () => {
    render(<WechatSyncStatus overview={overview({ status: 'idle', source_mode: 'plain_snapshot', finished_at: '2026-11-24T00:00:00Z', error: null })} loading={false} error={null} />)
    expect(screen.getByText('微信明文快照已接入')).toBeVisible()
    expect(screen.getByText('新消息依赖外部更新快照')).toBeVisible()
  })

  it('shows a verified encrypted WAL connection', () => {
    render(<WechatSyncStatus overview={overview({ status: 'idle', source_mode: 'encrypted_wal', finished_at: '2026-11-24T00:00:00Z', error: null })} loading={false} error={null} />)
    expect(screen.getByText('微信本地同步已连接')).toBeVisible()
    expect(screen.getByText(/最近运行：idle/)).toBeVisible()
  })

  it('shows the latest failed run', () => {
    render(<WechatSyncStatus overview={overview({ status: 'failed', source_mode: 'encrypted_wal', finished_at: '2026-11-24T00:00:00Z', error: 'helper_failed' })} loading={false} error={null} />)
    expect(screen.getByText('微信本地同步失败')).toBeVisible()
    expect(screen.getByText(/helper_failed/)).toBeVisible()
  })
})
