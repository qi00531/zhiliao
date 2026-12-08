import { Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { officialAccountApi } from './api'
import { OfficialAccountSources } from './OfficialAccountSources'
import type { OfficialAccount, OfficialArticle } from './types'

export function OfficialAccountSettings({ accounts, onSelect }: {
  accounts: OfficialAccount[]
  onSelect: (id: string, selected: boolean) => Promise<void>
  // Temporary compatibility with the pre-unification settings layout; removed in Task 4.
  status?: unknown
  loading?: boolean
  error?: string | null
}) {
  const [query, setQuery] = useState('')
  const [accountId, setAccountId] = useState('')
  const [articles, setArticles] = useState<OfficialArticle[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const filtered = useMemo(() => accounts.filter((account) => account.displayName.toLowerCase().includes(query.toLowerCase())), [accounts, query])
  const load = async (append = false, nextCursor?: string) => {
    const result = await officialAccountApi.articles({ accountId: accountId || undefined, cursor: nextCursor, limit: 30 })
    setArticles((current) => append ? [...current, ...result.articles] : result.articles)
    setCursor(result.nextCursor)
  }
  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [accountId]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = async (account: OfficialAccount) => { await onSelect(account.id, !account.selected) }
  return <>
    <label className="official-search"><Search size={15} /><input aria-label="搜索公众号" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索公众号" /></label>
    <div className="official-account-list">{filtered.map((account) => <label key={account.id}><span><strong>{account.displayName}</strong><small>{account.selected ? '持续记录新文章' : '未关注'}</small></span><input type="checkbox" checked={account.selected} onChange={() => { void toggle(account) }} /></label>)}</div>
    <p className="official-baseline-note">从现在开始记录新文章，不导入历史内容。取消选择后，已有来源记录仍会保留。</p>
    <OfficialAccountSources articles={articles} accounts={accounts} accountId={accountId} onAccount={setAccountId} hasMore={Boolean(cursor)} onMore={() => { if (cursor) void load(true, cursor) }} />
  </>
}
