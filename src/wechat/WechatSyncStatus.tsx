import type { WechatOverview } from './api'

export function WechatSyncStatus({ overview, loading, error }: {
  overview: WechatOverview | null
  loading: boolean
  error: string | null
}) {
  if (error) return <div className="setting-line wechat-sync-status wechat-sync-status--error"><span><strong>{error}</strong><small>请同时启动知了前端与后端服务</small></span></div>
  if (loading && !overview) return <div className="setting-line wechat-sync-status"><span><strong>正在连接微信本地同步</strong><small>正在读取本机连接状态</small></span></div>
  const run = overview?.lastRun
  if (!run) return <div className="setting-line wechat-sync-status"><span><strong>微信本地同步尚未运行</strong><small>启动本机同步后会显示最近状态</small></span></div>
  if (run.status === 'failed') return <div className="setting-line wechat-sync-status wechat-sync-status--error"><span><strong>微信本地同步失败</strong><small>{run.error ? `最近失败：${run.error}` : '请检查本机同步服务'}</small></span></div>
  if (run.source_mode === 'plain_snapshot') return <div className="setting-line wechat-sync-status"><span><strong>微信明文快照已接入</strong><small>新消息依赖外部更新快照</small></span></div>
  return <div className="setting-line wechat-sync-status wechat-sync-status--connected"><span><strong>微信本地同步已连接</strong><small>最近运行：{run.status}{run.finished_at ? ` · ${new Date(run.finished_at).toLocaleString('zh-CN')}` : ''}</small></span></div>
}
