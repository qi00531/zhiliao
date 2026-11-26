// @vitest-environment node
import Fastify from 'fastify'
import { describe, expect, it, vi } from 'vitest'
import { registerGithubRoutes, type GithubRouteDependencies } from './github'

function fakeRelay(overrides: Record<string, unknown> = {}) {
  return {
    startInstall: vi.fn(async () => ({
      authorizeUrl: 'https://github.com/apps/zhiliao-github-relay-dev/installations/new?state=x',
    })),
    status: vi.fn(async () => ({
      connected: true,
      reconnectRequired: false,
      repositoryCount: 1,
      lastDeliveryAt: '2026-11-25T10:00:00.000Z',
      managementUrl: 'https://github.com/settings/installations',
    })),
    disconnect: vi.fn(async () => undefined),
    ...overrides,
  }
}

function fakeRepository(overrides: Record<string, unknown> = {}) {
  return {
    listInsights: vi.fn(async () => []),
    getInsight: vi.fn(async () => null),
    latestStatus: vi.fn(async () => null),
    ...overrides,
  }
}

function build(overrides: Partial<GithubRouteDependencies> = {}) {
  const app = Fastify({ logger: false })
  const deps: GithubRouteDependencies = {
    relay: fakeRelay(),
    repository: fakeRepository(),
    githubHost: 'github.com',
    ...overrides,
  }
  registerGithubRoutes(app, deps as never)
  return { app, deps }
}

describe('GitHub routes', () => {
  it('returns only the product connection fields by default', async () => {
    const { app } = build()
    const response = await app.inject({ method: 'GET', url: '/api/github/status' })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      status: 'connected',
      repositoryCount: 1,
      managementUrl: 'https://github.com/settings/installations',
    })
  })

  it('returns reconnect guidance and hides operational details by default', async () => {
    const relay = fakeRelay({
      status: vi.fn(async () => ({
        connected: false,
        reconnectRequired: true,
        repositoryCount: 0,
        lastDeliveryAt: '2026-11-25T10:00:00.000Z',
        managementUrl: 'https://github.com/settings/installations',
      })),
    })
    const repository = fakeRepository({
      latestStatus: vi.fn(async () => ({
        status: 'failed',
        model: 'fixture-model',
        errorCode: 'AI_TIMEOUT',
        completedAt: new Date('2026-11-25T10:01:00.000Z'),
      })),
    })
    const { app } = build({ relay, repository })

    const compact = (await app.inject({ method: 'GET', url: '/api/github/status' })).json()
    expect(compact).toEqual({
      status: 'reconnect_required',
      repositoryCount: 0,
      managementUrl: 'https://github.com/settings/installations',
      message: 'GitHub 连接需要重新授权。',
    })
    expect(compact).not.toHaveProperty('lastDeliveryAt')
    expect(compact).not.toHaveProperty('latestBatch')

    const detailed = (await app.inject({ method: 'GET', url: '/api/github/status?details=1' })).json()
    expect(detailed.details).toEqual({
      lastDeliveryAt: '2026-11-25T10:00:00.000Z',
      latestBatch: {
        status: 'failed',
        model: 'fixture-model',
        errorCode: 'AI_TIMEOUT',
        completedAt: '2026-11-25T10:01:00.000Z',
      },
    })
  })

  it('reports not_connected when the relay is not configured', async () => {
    const { app } = build({ relay: null, repository: null })
    const response = await app.inject({ method: 'GET', url: '/api/github/status' })
    expect(response.json()).toEqual({
      status: 'not_connected',
      repositoryCount: 0,
      managementUrl: null,
      message: '尚未连接 GitHub。',
    })
  })

  it('returns an allowed GitHub installation URL', async () => {
    const { app } = build()
    const response = await app.inject({ method: 'POST', url: '/api/github/connect' })
    expect(response.statusCode).toBe(200)
    expect((response.json() as { authorizeUrl: string }).authorizeUrl)
      .toBe('https://github.com/apps/zhiliao-github-relay-dev/installations/new?state=x')
  })

  it('rejects outbound URLs outside the configured GitHub host', async () => {
    const relay = fakeRelay({
      startInstall: vi.fn(async () => ({ authorizeUrl: 'https://evil.example/apps/x/installations/new' })),
    })
    const { app } = build({ relay })
    const response = await app.inject({ method: 'POST', url: '/api/github/connect' })
    expect(response.statusCode).toBe(502)
    expect(response.json()).toEqual({ error: { code: 'INVALID_GITHUB_URL' } })
    expect(response.body).not.toContain('evil.example')
  })

  it('returns 503 when connect is requested without a relay', async () => {
    const { app } = build({ relay: null })
    const response = await app.inject({ method: 'POST', url: '/api/github/connect' })
    expect(response.statusCode).toBe(503)
    expect(response.json()).toEqual({ error: { code: 'GITHUB_NOT_CONFIGURED' } })
  })

  it('lists overview insights', async () => {
    const repository = fakeRepository({
      listInsights: vi.fn(async () => [{
        id: 'insight-1', kind: 'action', title: '处理 Issue', detail: 'Issue 已指派给你',
        repositoryId: '456', repository: 'octocat/test-repo', objectType: 'issue', objectId: '1001',
        number: 7, objectTitle: 'Fix the build', state: 'unread', sourceCount: 2,
        createdAt: new Date('2026-11-25T10:00:00.000Z'),
      }]),
    })
    const { app } = build({ repository })
    const response = await app.inject({ method: 'GET', url: '/api/github/overview' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ insights: [{
      id: 'insight-1', kind: 'action', title: '处理 Issue', detail: 'Issue 已指派给你',
      repository: 'octocat/test-repo', objectType: 'issue', objectId: '1001', number: 7,
      objectTitle: 'Fix the build', state: 'unread', sourceCount: 2,
      createdAt: '2026-11-25T10:00:00.000Z',
    }] })
  })

  it('returns insight sources with validated GitHub URLs', async () => {
    const repository = fakeRepository({
      getInsight: vi.fn(async () => ({
        id: 'insight-1', kind: 'action', title: '处理 Issue', detail: 'Issue 已指派给你',
        repositoryId: '456', repository: 'octocat/test-repo', objectType: 'issue', objectId: '1001',
        number: 7, objectTitle: 'Fix the build', state: 'unread', sourceCount: 1,
        createdAt: new Date('2026-11-25T10:00:00.000Z'),
        sources: [{
          eventId: 'event-1', eventType: 'issues', action: 'assigned', actor: 'alice',
          occurredAt: new Date('2026-11-25T09:59:00.000Z'), body: 'Details',
          sourceUrl: 'https://github.com/octocat/test-repo/issues/7', title: 'Fix the build',
          number: 7, objectType: 'issue',
        }],
      })),
    })
    const { app } = build({ repository })
    const response = await app.inject({ method: 'GET', url: '/api/github/insights/insight-1' })
    expect(response.statusCode).toBe(200)
    const body = response.json() as { sources: { sourceUrl: string; occurredAt: string }[] }
    expect(body.sources[0].sourceUrl).toBe('https://github.com/octocat/test-repo/issues/7')
    expect(body.sources[0].occurredAt).toBe('2026-11-25T09:59:00.000Z')
  })

  it('returns 404 for a missing insight', async () => {
    const { app } = build()
    const response = await app.inject({ method: 'GET', url: '/api/github/insights/missing' })
    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: { code: 'INSIGHT_NOT_FOUND' } })
  })

  it('rejects insight source URLs outside the GitHub host', async () => {
    const repository = fakeRepository({
      getInsight: vi.fn(async () => ({
        id: 'insight-1', kind: 'action', title: '处理 Issue', detail: 'Issue 已指派给你',
        repositoryId: '456', repository: 'octocat/test-repo', objectType: 'issue', objectId: '1001',
        number: 7, objectTitle: 'Fix the build', state: 'unread', sourceCount: 1,
        createdAt: new Date('2026-11-25T10:00:00.000Z'),
        sources: [{
          eventId: 'event-1', eventType: 'issues', action: 'assigned', actor: 'alice',
          occurredAt: new Date('2026-11-25T09:59:00.000Z'), body: 'Details',
          sourceUrl: 'https://evil.example/issues/7', title: 'Fix the build',
          number: 7, objectType: 'issue',
        }],
      })),
    })
    const { app } = build({ repository })
    const response = await app.inject({ method: 'GET', url: '/api/github/insights/insight-1' })
    expect(response.statusCode).toBe(502)
    expect(response.json()).toEqual({ error: { code: 'INVALID_GITHUB_URL' } })
    expect(response.body).not.toContain('evil.example')
  })

  it('disconnects through the relay', async () => {
    const relay = fakeRelay()
    const { app } = build({ relay })
    const response = await app.inject({ method: 'POST', url: '/api/github/disconnect' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ disconnected: true })
    expect(relay.disconnect).toHaveBeenCalledTimes(1)
  })

  it('returns 503 when disconnect is requested without a relay', async () => {
    const { app } = build({ relay: null })
    const response = await app.inject({ method: 'POST', url: '/api/github/disconnect' })
    expect(response.statusCode).toBe(503)
    expect(response.json()).toEqual({ error: { code: 'GITHUB_NOT_CONFIGURED' } })
  })
})
