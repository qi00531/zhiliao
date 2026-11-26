// @vitest-environment node
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { GithubApi } from './github-api'
import { GithubInstallService, type InstallRepository } from './install'
import type { InstallationInput, RepositoryInput } from './repository'

const now = new Date('2026-11-25T10:00:00.000Z')
const publicUrl = 'https://connector.example.com'

function fakeRepository() {
  const sessions = new Map<string, { workspaceId: string; expiresAt: Date; used: boolean }>()
  const installations = new Map<string, string>()
  const upserts: InstallationInput[] = []
  const replacements: { workspaceId: string; installationId: string; repositories: RepositoryInput[] }[] = []

  const repository: InstallRepository = {
    async createInstallSession(workspaceId, stateHash, expiresAt) {
      sessions.set(stateHash, { workspaceId, expiresAt, used: false })
    },
    async consumeInstallSession(stateHash, at) {
      const session = sessions.get(stateHash)
      if (!session || session.used || session.expiresAt <= at) return null
      session.used = true
      return { workspaceId: session.workspaceId }
    },
    async upsertInstallation(input) {
      upserts.push(input)
      if (!input.removedAt) installations.set(input.installationId, input.workspaceId)
    },
    async replaceAuthorizedRepositories(workspaceId, installationId, repositories) {
      replacements.push({ workspaceId, installationId, repositories })
    },
    async findWorkspaceByInstallation(installationId) {
      return installations.get(installationId) ?? null
    },
  }

  return { repository, sessions, installations, upserts, replacements }
}

function fakeApi(overrides: Partial<GithubApi> = {}) {
  return {
    exchangeCode: vi.fn(async () => ({ accessToken: 'gho_user' })),
    getUser: vi.fn(async () => ({ id: '42', login: 'octocat' })),
    listUserInstallations: vi.fn(async () => [
      { installationId: '111', accountLogin: 'octocat', accountId: '42' },
    ]),
    createInstallationToken: vi.fn(async () => 'ghs_install'),
    listInstallationRepositories: vi.fn(async () => [
      { repositoryId: '456', fullName: 'octocat/test-repo', private: true },
      { repositoryId: '457', fullName: 'octocat/other-repo', private: true },
    ]),
    ...overrides,
  } as unknown as GithubApi
}

function build(api: GithubApi, repository: InstallRepository, clock = () => now) {
  return new GithubInstallService({
    repository,
    api,
    clientId: 'Iv1.test',
    publicUrl,
    clock,
  })
}

function stateFrom(authorizeUrl: string) {
  return new URL(authorizeUrl).searchParams.get('state') ?? ''
}

describe('GithubInstallService', () => {
  it('starts an installation with a 15-minute one-time state', async () => {
    const fake = fakeRepository()
    const service = build(fakeApi(), fake.repository)

    const { authorizeUrl } = await service.start('default')
    const url = new URL(authorizeUrl)
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(url.searchParams.get('client_id')).toBe('Iv1.test')
    expect(url.searchParams.get('redirect_uri')).toBe(`${publicUrl}/api/github/v1/install/callback`)

    const state = stateFrom(authorizeUrl)
    expect(state.length).toBeGreaterThanOrEqual(32)
    const session = fake.sessions.get(createHash('sha256').update(state).digest('hex'))
    expect(session).toBeDefined()
    expect(session?.workspaceId).toBe('default')
    expect(session?.expiresAt.toISOString()).toBe(new Date(now.getTime() + 15 * 60_000).toISOString())
  })

  it('rejects missing, expired, and replayed state before calling GitHub', async () => {
    const fake = fakeRepository()
    const api = fakeApi()
    const service = build(api, fake.repository)

    await expect(service.complete({ code: 'code', state: '' })).rejects.toThrow('INVALID_STATE')

    const { authorizeUrl } = await service.start('default')
    const state = stateFrom(authorizeUrl)

    const expired = build(api, fake.repository, () => new Date(now.getTime() + 16 * 60_000))
    await expect(expired.complete({ code: 'code', state })).rejects.toThrow('INVALID_STATE')

    const replayState = stateFrom((await service.start('default')).authorizeUrl)
    await service.complete({ code: 'code', state: replayState, installationId: '111' })
    await expect(service.complete({ code: 'code', state: replayState, installationId: '111' }))
      .rejects.toThrow('INVALID_STATE')
  })

  it('never trusts an installation id unless the OAuth user can access it', async () => {
    const fake = fakeRepository()
    const api = fakeApi()
    const service = build(api, fake.repository)
    const state = stateFrom((await service.start('default')).authorizeUrl)

    await expect(service.complete({ code: 'code', state, installationId: '999' }))
      .rejects.toThrow('INSTALLATION_NOT_AUTHORIZED')
    expect(fake.upserts).toHaveLength(0)
    expect(api.listInstallationRepositories).not.toHaveBeenCalled()
  })

  it('binds the verified installation and fetches its repositories', async () => {
    const fake = fakeRepository()
    const api = fakeApi()
    const service = build(api, fake.repository)
    const state = stateFrom((await service.start('default')).authorizeUrl)

    const result = await service.complete({ code: 'code', state, installationId: '111' })
    expect(result).toEqual({ workspaceId: 'default', installationId: '111', repositories: 2 })
    expect(result).not.toHaveProperty('accessToken')

    expect(fake.upserts[0]).toMatchObject({
      workspaceId: 'default',
      installationId: '111',
      accountLogin: 'octocat',
      accountId: '42',
    })
    expect(fake.replacements[0].repositories.map((repository) => repository.fullName)).toEqual([
      'octocat/test-repo',
      'octocat/other-repo',
    ])
  })

  it('requires an installation id when the user has several installations', async () => {
    const fake = fakeRepository()
    const api = fakeApi({
      listUserInstallations: vi.fn(async () => [
        { installationId: '111', accountLogin: 'octocat', accountId: '42' },
        { installationId: '222', accountLogin: 'octocat-org', accountId: '43' },
      ]),
    } as Partial<GithubApi>)
    const service = build(api, fake.repository)
    const state = stateFrom((await service.start('default')).authorizeUrl)

    await expect(service.complete({ code: 'code', state })).rejects.toThrow('INSTALLATION_REQUIRED')
  })

  it('uses the only installation automatically and rejects an empty account', async () => {
    const fake = fakeRepository()
    const single = fakeApi()
    const state = stateFrom((await build(single, fake.repository).start('default')).authorizeUrl)
    expect((await build(single, fake.repository).complete({ code: 'code', state })).installationId).toBe('111')

    const empty = build(fakeApi({ listUserInstallations: vi.fn(async () => []) } as Partial<GithubApi>), fake.repository)
    const emptyState = stateFrom((await empty.start('default')).authorizeUrl)
    await expect(empty.complete({ code: 'code', state: emptyState })).rejects.toThrow('INSTALLATION_NOT_FOUND')
  })

  it('marks a deleted installation as removed for its bound workspace', async () => {
    const fake = fakeRepository()
    fake.installations.set('111', 'default')
    const service = build(fakeApi(), fake.repository)

    await service.handleInstallationEvent({
      action: 'deleted',
      installation: { id: 111, account: { login: 'octocat', id: 42 } },
    })

    expect(fake.upserts[0]).toMatchObject({ workspaceId: 'default', installationId: '111' })
    expect(fake.upserts[0].removedAt).toBeInstanceOf(Date)
  })

  it('ignores installation events for unknown installations', async () => {
    const fake = fakeRepository()
    const service = build(fakeApi(), fake.repository)
    await service.handleInstallationEvent({
      action: 'deleted',
      installation: { id: 999, account: { login: 'octocat', id: 42 } },
    })
    expect(fake.upserts).toHaveLength(0)
  })

  it('refreshes authorized repositories after a selection change', async () => {
    const fake = fakeRepository()
    fake.installations.set('111', 'default')
    const api = fakeApi()
    const service = build(api, fake.repository)

    await service.handleRepositorySelectionEvent({
      action: 'added',
      installation: { id: 111, account: { login: 'octocat', id: 42 } },
    })

    expect(api.listInstallationRepositories).toHaveBeenCalledWith('ghs_install')
    expect(fake.replacements[0]).toMatchObject({
      workspaceId: 'default',
      installationId: '111',
    })
    expect(fake.replacements[0].repositories).toHaveLength(2)
  })
})
