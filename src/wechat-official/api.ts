import type { OfficialAccount, OfficialAccountStatus, OfficialArticle, OfficialInsight, OfficialInsightDetail } from './types'

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) throw new Error(`公众号服务返回 ${response.status}`)
  return response.json() as Promise<T>
}

export const officialAccountApi = {
  status: (signal?: AbortSignal) => json<OfficialAccountStatus>('/api/wechat/official-accounts/status', { signal }),
  accounts: (signal?: AbortSignal) => json<{ accounts: OfficialAccount[] }>('/api/wechat/official-accounts', { signal }).then((value) => value.accounts),
  insights: (signal?: AbortSignal) => json<{ insights: OfficialInsight[] }>('/api/wechat/official-accounts/insights', { signal }).then((value) => value.insights),
  insight: (id: string) => json<OfficialInsightDetail>(`/api/wechat/official-accounts/insights/${encodeURIComponent(id)}`),
  select: (id: string, selected: boolean) => json<{ id: string; selected: boolean }>(`/api/wechat/official-accounts/${encodeURIComponent(id)}/selection`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ selected }),
  }),
  articles: (options: { accountId?: string; cursor?: string; limit?: number } = {}, signal?: AbortSignal) => {
    const query = new URLSearchParams()
    if (options.accountId) query.set('accountId', options.accountId)
    if (options.cursor) query.set('cursor', options.cursor)
    query.set('limit', String(options.limit ?? 50))
    return json<{ articles: OfficialArticle[]; nextCursor: string | null }>(`/api/wechat/official-accounts/articles?${query}`, { signal })
  },
}
