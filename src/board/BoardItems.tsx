import { sourceLabels, type BoardEntry } from './types'

export function BoardItems({ items }: { items: BoardEntry[] }) {
  return <>{items.map(item => <article key={item.id} className="signal" data-source={item.source}>
    <div className="signal__body">
      <div className="signal__meta">{sourceLabels[item.source]} · {item.sourceLabel} · {item.publishedAt.slice(0, 10)}</div>
      <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">
        {item.imageUrl && <img src={item.imageUrl} referrerPolicy="no-referrer" alt="" loading="lazy"
          style={{ width: '100%', aspectRatio: '16/9', objectFit: 'cover' }}
          onError={event => { event.currentTarget.hidden = true }} />}
        <h2>{item.title}</h2>
      </a>
      <p>{item.summary || (item.status === 'pending' || item.status === 'processing' ? '等待分析' : '暂无摘要')}</p>
      <div className="signal__meta">{item.tags.map(tag => <span key={tag}>{tag}</span>)}</div>
    </div>
  </article>)}</>
}
