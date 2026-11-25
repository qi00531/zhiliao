export interface WechatInsight {
  id: string
  kind: 'action' | 'notice'
  title: string
  detail: string
  group: string
  createdAt: string
  sourceCount: number
}

export interface WechatInsightSource {
  snapshotId: string
  senderId: string
  sentAt: string
  text: string
  locator: string
}

export interface WechatAnalysisStatus {
  status: string
  model: string | null
  errorCode: string | null
  errorMessage: string | null
  completedAt: string | null
}

export interface WechatOverview {
  status: 'awaiting_real_sync_verification' | 'not_started' | 'connected' | 'failed'
  lastRun: { status: string; finished_at: string | null; error: string | null; source_mode: 'encrypted_wal' | 'plain_snapshot' } | null
  analysis: WechatAnalysisStatus | null
  insights: WechatInsight[]
}

export const wechatApi = {
  async overview(signal?: AbortSignal): Promise<WechatOverview> {
    const response = await fetch('/api/wechat/overview', { signal })
    if (!response.ok) throw new Error('微信信息暂时无法读取')
    return response.json() as Promise<WechatOverview>
  },
  async insight(id: string): Promise<{
    id: string
    kind: 'action' | 'notice'
    title: string
    detail: string
    group: string
    sources: WechatInsightSource[]
  }> {
    const response = await fetch(`/api/wechat/insights/${encodeURIComponent(id)}`)
    if (!response.ok) throw new Error('来源暂时无法读取')
    return response.json()
  },
}
