import { Stamp } from '../board/Stamp'
import { Link2 } from 'lucide-react'
import type { GithubInsight } from './api'

export function GithubInsights({ insights, onSource }: {
  insights: GithubInsight[]
  onSource: (insight: GithubInsight) => void
}) {
  return insights.map((insight) => <article aria-label={insight.kind === 'action' ? '行动' : '需要知道'}
    className={`reading-card github-insight ${insight.kind === 'action' ? 'signal--action' : 'signal--new'}`}
    key={insight.id}
    data-testid="github-insight"
  >
    <Stamp source="github" />
    <div className="reading-copy">
      <div className="reading-origin">
        <span>GitHub · </span>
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
