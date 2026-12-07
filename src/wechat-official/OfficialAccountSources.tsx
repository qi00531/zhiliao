import { ExternalLink } from 'lucide-react'
import type { OfficialAccount, OfficialArticle } from './types'

function safeUrl(value: string) {
  try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'mp.weixin.qq.com' ? url.href : null } catch { return null }
}

export function OfficialAccountSources({ articles, accounts, accountId, onAccount, onMore, hasMore }: {
  articles: OfficialArticle[]; accounts: OfficialAccount[]; accountId: string; onAccount: (id: string) => void; onMore: () => void; hasMore: boolean
}) {
  return <section className="official-sources"><div className="official-sources__heading"><div><span className="eyebrow">SOURCE ARCHIVE</span><h3>收到的文章</h3></div><select aria-label="筛选公众号" value={accountId} onChange={(event) => onAccount(event.target.value)}><option value="">全部公众号</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.displayName}</option>)}</select></div>
    {articles.length ? <div className="official-source-list">{articles.map((article) => { const url = safeUrl(article.sourceUrl); return <article key={article.id}><div><span>{article.accountName}</span><time>{new Date(article.publishedAt || article.receivedAt).toLocaleString('zh-CN')}</time></div><h4>{article.title}</h4>{url && <button onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>打开文章<ExternalLink size={13} /></button>}</article> })}</div>
      : <p className="official-empty">还没有收到所选公众号的新文章</p>}
    {hasMore && <button className="official-more" onClick={onMore}>加载更多</button>}
  </section>
}
