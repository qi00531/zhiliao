export type IntakeInitialMode = 'latest-20' | 'from-now'
export type IntakeKind = 'text' | 'feed' | 'webpage' | 'file' | 'chatgpt'
export type IntakeStatus = 'connected' | 'saved' | 'authorization_required' | 'temporarily_unavailable' | 'possibly_incomplete'

export interface IntakeResult {
  id: string
  kind: IntakeKind
  status: IntakeStatus
  title: string
  message: string
  sourceId?: string
  analysisStatus?: 'pending' | 'waiting_for_parser'
  conversationCount?: number
  newSegments?: number
}
