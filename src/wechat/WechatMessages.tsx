import { Link2 } from 'lucide-react'
import type { WechatInsight } from './api'

export function WechatMessages({ insights, onSource }: {
  insights: WechatInsight[]
  onSource: (insight: WechatInsight) => void
}) {
  return insights.map((insight) => <article
    className={`signal wechat-message wechat-message--${insight.kind} ${insight.kind === 'action' ? 'signal--action' : 'signal--new'}`}
    key={insight.id}
  >
    <div className="signal__rail" aria-hidden="true"><span>{insight.kind === 'action' ? '→' : '+'}</span></div>
    <div className="signal__body">
      <div className="signal__meta">
        <span className="signal__kind">{insight.kind === 'action' ? '行动' : '需要知道'}</span>
        <span>{insight.group} · {new Date(insight.createdAt).toLocaleString('zh-CN')}</span>
      </div>
      <h2>{insight.title}</h2>
      <p className="wechat-message__detail">{insight.detail}</p>
      <div className="signal__actions">
        <button className="text-action text-action--evidence" onClick={() => onSource(insight)}>
          <Link2 size={14} />查看来源 · {insight.sourceCount} 条
        </button>
      </div>
    </div>
  </article>)
}
