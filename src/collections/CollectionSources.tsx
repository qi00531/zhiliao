import { ExternalLink } from 'lucide-react'
import type { CollectionItem } from './api'

const platformNames: Record<string, string> = {
  douyin: '抖音', xiaohongshu: '小红书', bilibili: 'B站',
}

function safeUrl(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' ? url.href : null
  } catch { return null }
}

export function CollectionSources({ items, loading, error }: {
  items: CollectionItem[]
  loading: boolean
  error: string | null
}) {
  if (loading) return <p className="collection-sources__empty">正在读取收藏内容</p>
  if (error) return <p className="collection-sources__empty collection-sources__empty--error">{error}</p>
  if (!items.length) return <p className="collection-sources__empty">还没有同步收藏或喜欢的内容</p>
  return <div className="collection-source-list">{items.map((item) => {
    const url = safeUrl(item.sourceUrl)
    return <article key={item.id}>
      <div className="collection-source-list__meta">
        <span>{platformNames[item.platform] ?? item.platform}</span>
        {item.kinds.includes('favorites') && <span>收藏</span>}
        {item.kinds.includes('likes') && <span>喜欢</span>}
      </div>
      <h3>{item.title}</h3>
      {item.creatorName && <p>{item.creatorName}</p>}
      {url && <button onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>打开原始内容<ExternalLink size={13} /></button>}
    </article>
  })}</div>
}
