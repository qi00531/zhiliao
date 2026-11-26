import { Link2 } from 'lucide-react'
import type { GithubInsight } from './api'

export function GithubInsights({ insights, onSource }: {
  insights: GithubInsight[]
  onSource: (insight: GithubInsight) => void
}) {
  return insights.map((insight) => <article
    className={`signal github-insight ${insight.kind === 'action' ? 'signal--action' : 'signal--new'}`}
    key={insight.id}
    data-testid="github-insight"
  >
    <div className="signal__rail" aria-hidden="true"><span>{insight.kind === 'action' ? '→' : '+'}</span></div>
    <div className="signal__body">
      <div className="signal__meta">
        <span className="signal__kind">{insight.kind === 'action' ? '行动' : '需要知道'}</span>
        <span>{insight.repository}{insight.number === null ? '' : ` · #${insight.number}`}</span>
      </div>
      <h2>{insight.title}</h2>
      <p className="github-insight__object">{insight.objectTitle}</p>
      <p>{insight.detail}</p>
      <div className="signal__actions">
        <button className="text-action text-action--evidence" onClick={() => onSource(insight)}>
          <Link2 size={14} />查看来源 · {insight.sourceCount} 条
        </button>
      </div>
    </div>
  </article>)
}
