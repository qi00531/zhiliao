import type { SourceConnection, SourceConnectionId, SourceConnectionStatus } from './types'

const statusLabels: Record<SourceConnectionStatus, string> = {
  running: '运行中',
  paused: '已暂停',
  disconnected: '未连接',
  attention: '需要处理',
  connecting: '连接中',
}

export function SourceConnectionRow({ source, busy, onToggle, onManage }: {
  source: SourceConnection
  busy: boolean
  onToggle: (id: SourceConnectionId, enabled: boolean) => void
  onManage: (id: SourceConnectionId) => void
}) {
  const enabled = source.status === 'running'
  return <div className="source-connection" data-testid={`source-connection-${source.id}`}>
    <div className="source-connection__name">
      <strong>{source.name}</strong>
      {source.experimental && <span className="source-connection__experimental">实验性</span>}
    </div>
    <span className={`source-connection__status source-connection__status--${source.status}`}>
      <span className="source-connection__dot" aria-hidden="true" />
      {statusLabels[source.status]}
    </span>
    {source.canToggle
      ? <button
          type="button"
          role="switch"
          className="source-switch"
          aria-checked={enabled}
          aria-label={`${enabled ? '暂停' : '开启'} ${source.name}`}
          aria-busy={busy || undefined}
          disabled={busy}
          onClick={() => onToggle(source.id, !enabled)}
        ><span className="source-switch__track" aria-hidden="true"><span className="source-switch__thumb" /></span></button>
      : <span />}
    {source.canManage
      ? <button
          type="button"
          className="source-connection__manage"
          aria-label={`管理 ${source.name}`}
          onClick={() => onManage(source.id)}
        >管理</button>
      : <span />}
  </div>
}
