import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react'
import type { ChatKnowledgeSuggestion, KnowledgeSource, KnowledgeTopicDetail, KnowledgeTopicSummary } from './types'

export function KnowledgeView({ topics, chatSuggestions = [], selected, onSelect, onEvidence, onLink = () => {}, onConfirmChat = () => {} }: {
  topics: KnowledgeTopicSummary[]
  chatSuggestions?: ChatKnowledgeSuggestion[]
  selected: KnowledgeTopicDetail | null
  onSelect: (id: string | null) => void
  onEvidence: (source: KnowledgeSource) => void
  onLink?: (id: string, relatedId: string) => void
  onConfirmChat?: (snapshotId: string) => void
}) {
  if (selected) return <section className="knowledge-page">
    <button className="back-button" onClick={() => onSelect(null)}><ArrowLeft size={15} />知识库</button>
    <span className="eyebrow">{selected.primaryCategory}</span>
    <h1>{selected.title}</h1>
    <p className="knowledge-summary">{selected.summary}</p>
    {!!selected.keyPoints?.length && <ol className="knowledge-points">{selected.keyPoints.map((point, index) => <li key={`${index}-${point}`}>{point}</li>)}</ol>}
    <div className="knowledge-related"><span>关联知识</span>{selected.related?.map((topic) => <button key={topic.id} onClick={() => onSelect(topic.id)}>{topic.title}<ArrowRight size={13} /></button>)}
      {topics.some((topic) => topic.id !== selected.id && !selected.related?.some((linked) => linked.id === topic.id)) && <select aria-label="关联知识" value="" onChange={(event) => { if (event.target.value) onLink(selected.id, event.target.value) }}><option value="">添加关联</option>{topics.filter((topic) => topic.id !== selected.id && !selected.related?.some((linked) => linked.id === topic.id)).map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}</select>}</div>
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
    {chatSuggestions.length > 0 && <section className="knowledge-sources chat-suggestions" aria-label="待确认知识">
      <h2>待确认知识 <span>· {chatSuggestions.length}</span></h2>
      <div className="chat-suggestion-list">{chatSuggestions.slice(0, 3).map((item) => <article key={item.snapshotId} className="chat-suggestion">
        <strong>{item.topicSuggestion || item.title}</strong><p>{item.summary}</p>{!!item.keyPoints?.length && <ol className="chat-suggestion__points">{item.keyPoints.map((point, index) => <li key={`${index}-${point}`}>{point}</li>)}</ol>}<small>{item.title} · {item.locator}</small>
        <div><button onClick={() => onEvidence({ snapshotId: item.snapshotId, title: item.title, kind: 'chatgpt', sourceUrl: item.sourceUrl, locator: item.locator, excerpt: item.excerpt, capturedAt: '', relationReason: item.relationReason })}>查看来源</button>
          <button onClick={() => onConfirmChat(item.snapshotId)}>保存到知识库</button></div>
      </article>)}</div>
      {chatSuggestions.length > 3 && <details className="knowledge-more"><summary>查看其余 {chatSuggestions.length - 3} 条</summary><div className="chat-suggestion-list">{chatSuggestions.slice(3).map((item) => <article key={item.snapshotId} className="chat-suggestion">
        <strong>{item.topicSuggestion || item.title}</strong><p>{item.summary}</p>{!!item.keyPoints?.length && <ol className="chat-suggestion__points">{item.keyPoints.map((point, index) => <li key={`${index}-${point}`}>{point}</li>)}</ol>}<small>{item.title} · {item.locator}</small>
        <div><button onClick={() => onEvidence({ snapshotId: item.snapshotId, title: item.title, kind: 'chatgpt', sourceUrl: item.sourceUrl, locator: item.locator, excerpt: item.excerpt, capturedAt: '', relationReason: item.relationReason })}>查看来源</button><button onClick={() => onConfirmChat(item.snapshotId)}>保存到知识库</button></div>
      </article>)}</div></details>}
    </section>}
    {topics.length === 0 ? chatSuggestions.length === 0 && <div className="knowledge-empty"><strong>还没有知识</strong><span>保存可复用内容后，它会按主题出现在这里。</span></div> :
      <div className="category-list">{groups.map((group) => <section className="category-group" key={group.category}>
        <div className="category-heading"><h2>{group.category}</h2><span>{group.topics.length} 个主题</span></div>
        <div className="knowledge-list">{group.topics.map((topic) => <button key={topic.id} onClick={() => onSelect(topic.id)}>
          <span className="knowledge-list__mark">{topic.title.slice(0, 1)}</span>
          <span><strong>{topic.title}</strong><small>{topic.summary}</small><em>{topic.sourceCount} 个来源</em></span><ArrowRight size={16} />
        </button>)}</div>
      </section>)}</div>}
  </section>
}
