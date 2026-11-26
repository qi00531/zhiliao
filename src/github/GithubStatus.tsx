import { useState } from 'react'
import type { GithubStatus as GithubStatusValue } from './api'

export function GithubStatus({ status, loading, error, onConnect, onDisconnect, loadDetails }: {
  status: GithubStatusValue | null
  loading: boolean
  error: string | null
  onConnect: () => void
  onDisconnect: () => void
  loadDetails?: () => Promise<GithubStatusValue>
}) {
  const [expanded, setExpanded] = useState(false)
  const [details, setDetails] = useState<GithubStatusValue | null>(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [detailsError, setDetailsError] = useState(false)

  const detailData = details ?? status
  const showDetailsControl = status?.status === 'reconnect_required' || Boolean(error)

  const toggleDetails = async () => {
    const next = !expanded
    setExpanded(next)
    if (!next || details || !loadDetails) return
    setDetailsLoading(true)
    setDetailsError(false)
    try {
      setDetails(await loadDetails())
    } catch {
      setDetailsError(true)
    } finally {
      setDetailsLoading(false)
    }
  }

  return <section className="github-status">
    {error && !status && <div className="setting-line github-status__error"><span><strong>GitHub 连接状态不可用</strong><small>暂时无法读取连接状态</small></span></div>}
    {loading && !status && <div className="setting-line"><span><strong>正在读取 GitHub 连接状态</strong><small>请稍候</small></span></div>}
    {status && <>
      <div className="setting-line">
        <span>
          <strong>{status.status === 'connected'
            ? 'GitHub 已连接'
            : status.status === 'reconnect_required' ? 'GitHub 需要重新连接' : '尚未连接 GitHub'}</strong>
          <small>已授权仓库 {status.repositoryCount}</small>
        </span>
      </div>
      <div className="github-status__actions">
        {status.managementUrl && <a className="quiet-button" href={status.managementUrl} target="_blank" rel="noreferrer">管理授权仓库</a>}
        {status.status !== 'connected' && <button className="quiet-button" onClick={onConnect}>连接 GitHub</button>}
        {status.status !== 'not_connected' && <button className="quiet-button" onClick={onDisconnect}>断开连接</button>}
      </div>
    </>}
    {showDetailsControl && <div className="github-status__details">
      <button className="text-action" aria-expanded={expanded} onClick={() => { void toggleDetails() }}>
        连接详情
      </button>
      {expanded && <dl className="github-status__detail-list">
        {detailsLoading && <p>正在读取连接详情…</p>}
        {detailsError && <p>连接详情暂时不可用</p>}
        {!detailsLoading && !detailsError && <>
          <div><dt>最近 Webhook</dt><dd>{detailData?.details?.lastDeliveryAt
            ? new Date(detailData.details.lastDeliveryAt).toLocaleString('zh-CN')
            : '暂无'}</dd></div>
          <div><dt>最近任务</dt><dd>{detailData?.details?.latestBatch
            ? `${detailData.details.latestBatch.status}${detailData.details.latestBatch.errorCode ? ` · ${detailData.details.latestBatch.errorCode}` : ''}`
            : '暂无'}</dd></div>
        </>}
      </dl>}
    </div>}
  </section>
}
