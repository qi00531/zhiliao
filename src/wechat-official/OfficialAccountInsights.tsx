import { Stamp } from '../board/Stamp'
import { Link2 } from 'lucide-react'
import type { OfficialInsight } from './types'

export function OfficialAccountInsights({ insights, onSource }: { insights: OfficialInsight[]; onSource: (value: OfficialInsight) => void }) {
  return insights.map((insight) => <article aria-label="需要知道" className="reading-card signal--new official-insight" key={insight.id} data-testid="official-insight">
    <Stamp source="wechat" />
    <div className="reading-copy"><div className="reading-origin"><span>微信公众号</span></div>
      <h2>{insight.title}</h2><p>{insight.detail}</p><div className="signal__actions"><button className="text-action text-action--evidence" onClick={() => onSource(insight)}><Link2 size={14} />查看来源 · {insight.sourceCount ?? insight.source_count ?? 0} 篇</button></div>
    </div>
  </article>)
}
