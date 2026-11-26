export interface RelayRequest {
  method: string
  path: string
  headers: Record<string, string | undefined>
  rawBody: Uint8Array
  query: URLSearchParams
}

export interface RelayResponse {
  status: number
  headers?: Record<string, string>
  body?: unknown
}

export interface RelayHandler {
  handle(request: RelayRequest): Promise<RelayResponse>
}

export type SupportedGithubEvent =
  | 'issues' | 'issue_comment' | 'pull_request' | 'pull_request_review'
  | 'pull_request_review_comment' | 'release' | 'workflow_run'
  | 'installation' | 'installation_repositories'

export interface GithubRelayTask {
  taskId: string
  deliveryId: string
  event: SupportedGithubEvent
  action: string
  installationId: string
  repositoryId: string | null
  occurredAt: string
  payload: unknown
  leaseId: string
  leaseUntil: string
}
