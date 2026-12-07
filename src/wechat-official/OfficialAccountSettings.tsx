import { Search, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { officialAccountApi } from './api'
import { OfficialAccountSources } from './OfficialAccountSources'
import type { OfficialAccount, OfficialAccountStatus, OfficialArticle } from './types'

const labels = { not_started: '尚未开始', awaiting_selection: '等待选择公众号', connected: '正在关注', needs_attention: '需要处理' }

export function OfficialAccountSettings({ status, accounts, loading, error, onSelect }: {
  status: OfficialAccountStatus | null; accounts: OfficialAccount[]; loading: boolean; error: string | null
  onSelect: (id: string, selected: boolean) => Promise<void>
}) {
  const [open, setOpen] = useState(false); const [query, setQuery] = useState(''); const [accountId, setAccountId] = useState('')
  const [articles, setArticles] = useState<OfficialArticle[]>([]); const [cursor, setCursor] = useState<string | null>(null)
  const filtered = useMemo(() => accounts.filter((account) => account.displayName.toLowerCase().includes(query.toLowerCase())), [accounts, query])
  const load = async (append = false, nextCursor?: string) => {
    const result = await officialAccountApi.articles({ accountId: accountId || undefined, cursor: nextCursor, limit: 30 })
    setArticles((current) => append ? [...current, ...result.articles] : result.articles); setCursor(result.nextCursor)
  }
  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [open, accountId]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = async (account: OfficialAccount) => { await onSelect(account.id, !account.selected) }
  return <><div className={`setting-line official-status official-status--${status?.status ?? 'not_started'}`}><span><strong>{loading && !status ? '正在读取…' : error ? '公众号同步暂时不可用' : labels[status?.status ?? 'not_started']}</strong><small>{status?.selectedCount ?? 0} 个公众号 · 尽快{status?.lastSuccessAt ? ` · 最近更新 ${new Date(status.lastSuccessAt).toLocaleString('zh-CN')}` : ''}</small></span><button className="quiet-button" onClick={() => setOpen(true)}>管理公众号</button></div>
    {open && <div className="drawer-layer"><button className="drawer-backdrop" aria-label="关闭公众号管理" onClick={() => setOpen(false)} /><aside className="drawer official-manager" role="dialog" aria-modal="true" aria-label="管理公众号"><div className="drawer__header"><div><span className="eyebrow">WECHAT SOURCES</span><h2>管理公众号</h2></div><button className="icon-button" aria-label="关闭" onClick={() => setOpen(false)}><X size={20} /></button></div>
      <label className="official-search"><Search size={15} /><input aria-label="搜索公众号" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索公众号" /></label>
      <div className="official-account-list">{filtered.map((account) => <label key={account.id}><span><strong>{account.displayName}</strong><small>{account.selected ? '持续记录新文章' : '未关注'}</small></span><input type="checkbox" checked={account.selected} onChange={() => { void toggle(account) }} /></label>)}</div>
      <p className="official-baseline-note">从现在开始记录新文章，不导入历史内容。取消选择后，已有来源记录仍会保留。</p>
      <OfficialAccountSources articles={articles} accounts={accounts} accountId={accountId} onAccount={setAccountId} hasMore={Boolean(cursor)} onMore={() => { if (cursor) void load(true, cursor) }} />
    </aside></div>}
  </>
}
