import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react'
import type { KnowledgeSource, KnowledgeTopicDetail, KnowledgeTopicSummary } from './types'

export function KnowledgeView({ topics, selected, onSelect, onEvidence }: {
  topics: KnowledgeTopicSummary[]
  selected: KnowledgeTopicDetail | null
  onSelect: (id: string | null) => void
  onEvidence: (source: KnowledgeSource) => void
}) {
  if (selected) return <section className="knowledge-page">
    <button className="back-button" onClick={() => onSelect(null)}><ArrowLeft size={15} />知识库</button>
    <span className="eyebrow">{selected.primaryCategory}</span>
    <h1>{selected.title}</h1>
    <p className="knowledge-summary">{selected.summary}</p>
    <details className="knowledge-sources">
      <summary>{selected.sourceCount} 个来源</summary>
      <div className="source-block">{selected.sources.map((source) => <button key={source.snapshotId} aria-label={`${source.title} ${source.locator}`} onClick={() => onEvidence(source)}>
        <span>{source.title}</span><span>{source.locator}</span><ExternalLink size={14} />
      </button>)}</div>
    </details>
  </section>

  const groups = [...new Set(topics.map((topic) => topic.primaryCategory))].map((category) => ({
    category, topics: topics.filter((topic) => topic.primaryCategory === category),
  }))
  return <section className="knowledge-page">
    <div className="knowledge-header"><div><span className="eyebrow">LIBRARY</span><h1>知识库</h1></div></div>
    {topics.length === 0 ? <div className="knowledge-empty"><strong>还没有知识</strong><span>保存可复用内容后，它会按主题出现在这里。</span></div> :
      <div className="category-list">{groups.map((group) => <section className="category-group" key={group.category}>
        <div className="category-heading"><h2>{group.category}</h2><span>{group.topics.length} 个主题</span></div>
        <div className="knowledge-list">{group.topics.map((topic) => <button key={topic.id} onClick={() => onSelect(topic.id)}>
          <span className="knowledge-list__mark">{topic.title.slice(0, 1)}</span>
          <span><strong>{topic.title}</strong><small>{topic.summary}</small><em>{topic.sourceCount} 个来源</em></span><ArrowRight size={16} />
        </button>)}</div>
      </section>)}</div>}
  </section>
}
