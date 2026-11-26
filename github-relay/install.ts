import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { GithubApi } from './github-api.js'
import type { InstallationInput, RepositoryInput } from './repository.js'

export interface InstallRepository {
  createInstallSession(workspaceId: string, stateHash: string, expiresAt: Date): Promise<void>
  consumeInstallSession(stateHash: string, now: Date): Promise<{ workspaceId: string } | null>
  upsertInstallation(input: InstallationInput): Promise<void>
  replaceAuthorizedRepositories(
    workspaceId: string,
    installationId: string,
    repositories: RepositoryInput[],
  ): Promise<void>
  findWorkspaceByInstallation(installationId: string): Promise<string | null>
}

export interface GithubInstallServiceOptions {
  repository: InstallRepository
  api: GithubApi
  clientId: string
  publicUrl: string
  clock?: () => Date
}

const STATE_TTL_MS = 15 * 60_000

const installationEventSchema = z.object({
  action: z.string().min(1),
  installation: z.object({
    id: z.union([z.number().int(), z.string().min(1)]),
    account: z.object({
      login: z.string().min(1).optional(),
      id: z.union([z.number(), z.string()]).optional(),
    }).optional(),
    repository_selection: z.string().optional(),
  }),
})

function hashState(state: string): string {
  return createHash('sha256').update(state, 'utf8').digest('hex')
}

export class GithubInstallService {
  private readonly repository: InstallRepository
  private readonly api: GithubApi
  private readonly clientId: string
  private readonly publicUrl: string
  private readonly clock: () => Date

  constructor(options: GithubInstallServiceOptions) {
    this.repository = options.repository
    this.api = options.api
    this.clientId = options.clientId
    this.publicUrl = options.publicUrl.replace(/\/$/, '')
    this.clock = options.clock ?? (() => new Date())
  }

  async start(workspaceId: string): Promise<{ authorizeUrl: string }> {
    const state = randomBytes(32).toString('base64url')
    await this.repository.createInstallSession(
      workspaceId,
      hashState(state),
      new Date(this.clock().getTime() + STATE_TTL_MS),
    )
    const url = new URL('https://github.com/login/oauth/authorize')
    url.searchParams.set('client_id', this.clientId)
    url.searchParams.set('state', state)
    url.searchParams.set('redirect_uri', `${this.publicUrl}/api/github/v1/install/callback`)
    return { authorizeUrl: url.toString() }
  }

  async complete(input: {
    code: string
    state: string
    installationId?: string
  }): Promise<{ workspaceId: string; installationId: string; repositories: number }> {
    if (!input.state) throw new Error('INVALID_STATE')
    const session = await this.repository.consumeInstallSession(hashState(input.state), this.clock())
    if (!session) throw new Error('INVALID_STATE')
    if (!input.code) throw new Error('INVALID_CODE')

    const { accessToken } = await this.api.exchangeCode(input.code)
    const user = await this.api.getUser(accessToken)
    const installations = await this.api.listUserInstallations(accessToken)

    const candidate = input.installationId
      ? installations.find((entry) => entry.installationId === String(input.installationId)) ?? null
      : installations.length === 1
        ? installations[0]
        : null

    if (!candidate) {
      if (!input.installationId && installations.length === 0) throw new Error('INSTALLATION_NOT_FOUND')
      if (!input.installationId && installations.length > 1) throw new Error('INSTALLATION_REQUIRED')
      throw new Error('INSTALLATION_NOT_AUTHORIZED')
    }

    const installationToken = await this.api.createInstallationToken(candidate.installationId)
    const repositories = await this.api.listInstallationRepositories(installationToken)

    await this.repository.upsertInstallation({
      workspaceId: session.workspaceId,
      installationId: candidate.installationId,
      accountLogin: candidate.accountLogin ?? user.login,
      accountId: candidate.accountId ?? user.id,
      repositorySelection: 'selected',
    })
    await this.repository.replaceAuthorizedRepositories(
      session.workspaceId,
      candidate.installationId,
      repositories,
    )

    return {
      workspaceId: session.workspaceId,
      installationId: candidate.installationId,
      repositories: repositories.length,
    }
  }

  async handleInstallationEvent(payload: unknown): Promise<void> {
    const parsed = installationEventSchema.safeParse(payload)
    if (!parsed.success) throw new Error('INVALID_EVENT_PAYLOAD')
    const installationId = String(parsed.data.installation.id)
    const workspaceId = await this.repository.findWorkspaceByInstallation(installationId)
    if (!workspaceId) return

    const account = parsed.data.installation.account
    const input: InstallationInput = {
      workspaceId,
      installationId,
      accountLogin: account?.login ?? null,
      accountId: account?.id === undefined ? null : String(account.id),
      repositorySelection: parsed.data.installation.repository_selection ?? null,
    }
    if (parsed.data.action === 'deleted') input.removedAt = this.clock()
    if (parsed.data.action === 'suspend') input.suspendedAt = this.clock()
    if (parsed.data.action === 'unsuspend') input.suspendedAt = null

    await this.repository.upsertInstallation(input)
  }

  async handleRepositorySelectionEvent(payload: unknown): Promise<void> {
    const parsed = installationEventSchema.safeParse(payload)
    if (!parsed.success) throw new Error('INVALID_EVENT_PAYLOAD')
    const installationId = String(parsed.data.installation.id)
    const workspaceId = await this.repository.findWorkspaceByInstallation(installationId)
    if (!workspaceId) return

    const installationToken = await this.api.createInstallationToken(installationId)
    const repositories = await this.api.listInstallationRepositories(installationToken)
    await this.repository.replaceAuthorizedRepositories(workspaceId, installationId, repositories)
  }
}
