export interface GithubInsight {
  id: string
  kind: 'action' | 'notice'
  title: string
  detail: string
  repository: string
  objectType: 'issue' | 'pull_request' | 'release' | 'workflow_run'
  objectId: string
  number: number | null
  objectTitle: string
  state: string
  sourceCount: number
  createdAt: string
}

export interface GithubInsightSource {
  eventId: string
  eventType: string
  action: string
  actor: string
  occurredAt: string
  body: string
  sourceUrl: string
  title: string
  number: number | null
  objectType: 'issue' | 'pull_request' | 'release' | 'workflow_run'
}

export interface GithubInsightDetail extends GithubInsight {
  sources: GithubInsightSource[]
}

export interface GithubLatestBatchView {
  status: string
  model: string | null
  errorCode: string | null
  completedAt: string | null
}

export interface GithubStatus {
  status: 'connected' | 'reconnect_required' | 'not_connected'
  repositoryCount: number
  managementUrl: string | null
  message?: string
  details?: {
    lastDeliveryAt: string | null
    latestBatch: GithubLatestBatchView | null
  }
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { accept: 'application/json', ...(init.headers ?? {}) },
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { code?: string } } | null
    throw new Error(body?.error?.code ?? 'GITHUB_REQUEST_FAILED')
  }
  return response.json() as Promise<T>
}

export const githubApi = {
  status(details = false, signal?: AbortSignal): Promise<GithubStatus> {
    return request(`/api/github/status${details ? '?details=1' : ''}`, { signal })
  },
  overview(signal?: AbortSignal): Promise<GithubInsight[]> {
    return request<{ insights: GithubInsight[] }>('/api/github/overview', { signal })
      .then((result) => result.insights)
  },
  insight(id: string): Promise<GithubInsightDetail> {
    return request(`/api/github/insights/${encodeURIComponent(id)}`)
  },
  connect(): Promise<{ authorizeUrl: string }> {
    return request('/api/github/connect', { method: 'POST' })
  },
  async disconnect(): Promise<void> {
    await request('/api/github/disconnect', { method: 'POST' })
  },
}
