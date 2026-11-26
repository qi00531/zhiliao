export type GithubObjectType = 'issue' | 'pull_request' | 'release' | 'workflow_run'

export type GithubUserRelation = 'assignee' | 'reviewer' | 'author' | 'participant' | 'none'

export interface NormalizedGithubEvent {
  kind: 'event'
  deliveryId: string
  eventType: string
  action: string
  installationId: string
  repositoryId: string
  repository: string
  objectType: GithubObjectType
  objectId: string
  number: number | null
  title: string
  body: string
  actor: string
  occurredAt: Date
  sourceUrl: string
  currentUserRelation: GithubUserRelation
}

export interface GithubInstallationControl {
  kind: 'control'
  controlType: 'installation'
  action: string
  installationId: string
  accountLogin: string | null
  accountId: string | null
}

export interface GithubInstallationRepositoriesControl {
  kind: 'control'
  controlType: 'installation_repositories'
  action: 'added' | 'removed'
  installationId: string
  repositoryIds: string[]
}

export type GithubControlEvent = GithubInstallationControl | GithubInstallationRepositoriesControl

export type NormalizedGithubTask = NormalizedGithubEvent | GithubControlEvent
