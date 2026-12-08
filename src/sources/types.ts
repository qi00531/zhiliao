export type SourceConnectionId =
  | 'rss'
  | 'github'
  | 'wechat-groups'
  | 'wechat-official'
  | 'chatgpt'
  | 'collections'

export type SourceConnectionStatus =
  | 'running'
  | 'paused'
  | 'disconnected'
  | 'attention'
  | 'connecting'

export interface SourceConnection {
  id: SourceConnectionId
  name: string
  status: SourceConnectionStatus
  experimental: boolean
  canToggle: boolean
  canManage: boolean
}
