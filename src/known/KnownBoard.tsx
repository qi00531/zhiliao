import { useState } from 'react'
import { ChevronDown, Link2 } from 'lucide-react'
import type { RssItemDto } from '../rss/types'

export function KnownBoard({ items, onSource }: { items: RssItemDto[]; onSource: (item: RssItemDto) => void }) {
  const [openId, setOpenId] = useState<string | null>(null)
  return <aside className="known-board" aria-label="今天你已经知道">
    <div className="known-board__heading"><div><span className="eyebrow">TODAY I KNOW</span><h2>今天你已经知道</h2></div><span className="known-board__count" aria-label={`${items.length} 条已知道`}>{items.length}</span></div>
    {items.length ? <div className="known-list">{items.map((item) => <article className="known-item" key={item.id}>
      <button className="known-item__toggle" aria-expanded={openId === item.id} onClick={() => setOpenId(openId === item.id ? null : item.id)}><span className="known-item__dot known-item__dot--new" /><span className="known-item__summary"><span>{item.sourceTitle}</span><strong>{item.title}</strong></span><ChevronDown className={openId === item.id ? 'is-open' : ''} size={15} /></button>
      {openId === item.id && <div className="known-item__detail"><p>{item.analysis?.summary || item.summaryText}</p><button className="known-item__source" onClick={() => onSource(item)}><Link2 size={13} />查看来源</button></div>}
    </article>)}</div> : <p className="known-empty">点击“知道了”的信息会留在这里。</p>}
  </aside>
}
