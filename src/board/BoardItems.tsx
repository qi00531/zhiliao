import { Stamp } from './Stamp'
import { sourceLabels, type BoardEntry } from './types'

export function BoardItems({ items }: { items: BoardEntry[] }) {
  return <>{items.map(item => <article key={item.id} className="reading-card" data-source={item.source}>
    <a className="reading-link" href={item.sourceUrl} aria-label={item.title} target="_blank" rel="noopener noreferrer">
      <Stamp source={item.source} image={item.imageUrl} />
      <div className="reading-copy">
        <h2>{item.title}</h2>
        {item.summary && <p>{item.summary}</p>}
        <div className="reading-origin">{sourceLabels[item.source]} · {item.sourceLabel}</div>
      </div>
    </a>
    <details className="reading-detail">
      <summary aria-label={'查看详情：' + item.title}>···</summary>
      <div>{item.title}</div>
      {item.summary && <div>{item.summary}</div>}
      <small>{item.publishedAt.slice(0, 10)} {item.tags.map(tag => <span key={tag}>{tag}</span>)}</small>
    </details>
  </article>)}</>
}
