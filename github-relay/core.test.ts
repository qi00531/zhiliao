// @vitest-environment node
import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { createGithubRelayCore, type CoreRepository, type RelayCoreDependencies } from './core'
import { decryptPayload, encryptPayload, hashClientToken } from './crypto'
import type { EncryptedLeasedTask } from './repository'
import type { RelayRequest } from './types'

const webhookSecret = 'w'.repeat(32)
const payloadKey = Buffer.alloc(32, 7)
const clientToken = 'c'.repeat(32)
const clientTokenHash = hashClientToken(clientToken)
const workspaceId = 'default'
const now = new Date('2026-11-25T10:00:00.000Z')

const issuePayload = {
  action: 'assigned',
  installation: { id: 123 },
  repository: { id: 456, full_name: 'octocat/test-repo' },
  issue: {
    number: 1,
    title: 'Fix the build',
    updated_at: '2026-11-25T09:59:00.000Z',
    html_url: 'https://github.com/octocat/test-repo/issues/1',
  },
  sender: { login: 'octocat' },
  assignee: { login: 'me' },
}

function sign(rawBody: Uint8Array): string {
  return `sha256=${createHmac('sha256', webhookSecret).update(rawBody).digest('hex')}`
}

function webhookRequest(
  payload: unknown,
  options: { event?: string; delivery?: string | null; signature?: string | null } = {},
): RelayRequest {
  const rawBody = Buffer.from(JSON.stringify(payload))
  const headers: Record<string, string | undefined> = {
    'x-hub-signature-256': options.signature === undefined ? sign(rawBody) : options.signature ?? undefined,
    'x-github-event': options.event ?? 'issues',
    'content-type': 'application/json',
  }
  if (options.delivery !== null) headers['x-github-delivery'] = options.delivery ?? 'delivery-1'
  return {
    method: 'POST',
    path: '/v1/webhook',
    headers,
    rawBody: new Uint8Array(rawBody),
    query: new URLSearchParams(),
  }
}

function apiRequest(
  path: string,
  options: { method?: string; token?: string | null; body?: unknown; rawBody?: Uint8Array; query?: URLSearchParams } = {},
): RelayRequest {
  const rawBody = options.rawBody ?? (options.body === undefined
    ? Buffer.alloc(0)
    : Buffer.from(JSON.stringify(options.body)))
  const headers: Record<string, string | undefined> = { 'content-type': 'application/json' }
  if (options.token !== null) headers.authorization = `Bearer ${options.token ?? clientToken}`
  return {
    method: options.method ?? 'POST',
    path,
    headers,
    rawBody: new Uint8Array(rawBody),
    query: options.query ?? new URLSearchParams(),
  }
}

function fakeRepository() {
  return {
    isAuthorized: vi.fn<CoreRepository['isAuthorized']>(async () => true),
    acceptDelivery: vi.fn<CoreRepository['acceptDelivery']>(async () => ({ accepted: true })),
    recordDelivery: vi.fn<CoreRepository['recordDelivery']>(async () => ({ accepted: true })),
    forgetDelivery: vi.fn<CoreRepository['forgetDelivery']>(async () => undefined),
    leaseTasks: vi.fn<CoreRepository['leaseTasks']>(async () => []),
    acknowledge: vi.fn<CoreRepository['acknowledge']>(async () => true),
    release: vi.fn<CoreRepository['release']>(async () => true),
    connectionStatus: vi.fn<CoreRepository['connectionStatus']>(async () => ({
      connected: true,
      reconnectRequired: false,
      repositoryCount: 1,
      lastDeliveryAt: null,
    })),
    disconnect: vi.fn<CoreRepository['disconnect']>(async () => undefined),
  } satisfies CoreRepository
}

function fakeInstall() {
  return {
    start: vi.fn(async () => ({ authorizeUrl: 'https://github.com/login/oauth/authorize?client_id=Iv1.test' })),
    complete: vi.fn(async () => ({ workspaceId, installationId: '123', repositories: 2 })),
    handleInstallationEvent: vi.fn(async () => undefined),
    handleRepositorySelectionEvent: vi.fn(async () => undefined),
  }
}

function build(repository = fakeRepository(), install = fakeInstall()) {
  const deps: RelayCoreDependencies = {
    repository,
    install,
    workspaceId,
    webhookSecret,
    payloadKey,
    clientTokenHash,
    clock: () => now,
  }
  return { core: createGithubRelayCore(deps), repository, install }
}

function leasedTask(payload: unknown, overrides: Partial<EncryptedLeasedTask> = {}): EncryptedLeasedTask {
  const sealed = encryptPayload(Buffer.from(JSON.stringify(payload)), payloadKey)
  return {
    taskId: '11111111-1111-4111-8111-111111111111',
    deliveryId: 'delivery-1',
    event: 'issues',
    action: 'assigned',
    installationId: '123',
    repositoryId: '456',
    occurredAt: now.toISOString(),
    payload: {
      ciphertext: Buffer.from(sealed.ciphertext),
      iv: Buffer.from(sealed.iv),
      authTag: Buffer.from(sealed.authTag),
    },
    leaseId: '22222222-2222-4222-8222-222222222222',
    leaseUntil: new Date(now.getTime() + 5 * 60_000).toISOString(),
    attempts: 1,
    ...overrides,
  }
}

describe('GitHub relay webhook core', () => {
  it('stores the encrypted raw bytes of an accepted Issue delivery', async () => {
    const { core, repository } = build()
    const request = webhookRequest(issuePayload)

    const response = await core.handle(request)

    expect(response.status).toBe(202)
    expect(response.body).toMatchObject({ accepted: true })
    const input = repository.acceptDelivery.mock.calls[0][0]
    expect(input).toMatchObject({
      workspaceId,
      deliveryId: 'delivery-1',
      event: 'issues',
      action: 'assigned',
      installationId: '123',
      repositoryId: '456',
    })
    expect(input.occurredAt.toISOString()).toBe('2026-11-25T09:59:00.000Z')
    expect(Buffer.from(input.payload.ciphertext)).not.toEqual(Buffer.from(request.rawBody))
    expect(Buffer.from(decryptPayload(input.payload, payloadKey))).toEqual(Buffer.from(request.rawBody))
  })

  it('rejects invalid and missing signatures before parsing', async () => {
    const { core, repository } = build()

    expect((await core.handle(webhookRequest(issuePayload, { signature: 'sha256=' + '0'.repeat(64) }))).status).toBe(401)
    expect((await core.handle(webhookRequest(issuePayload, { signature: null }))).status).toBe(401)
    expect(repository.acceptDelivery).not.toHaveBeenCalled()
  })

  it('requires a delivery id and an event name', async () => {
    const { core, repository } = build()
    expect((await core.handle(webhookRequest(issuePayload, { delivery: null }))).body).toMatchObject({ error: { code: 'MISSING_DELIVERY' } })
    expect((await core.handle(webhookRequest(issuePayload, { event: '' }))).body).toMatchObject({ error: { code: 'MISSING_EVENT' } })
    expect(repository.acceptDelivery).not.toHaveBeenCalled()
  })

  it('ignores push and other unsupported events', async () => {
    const { core, repository } = build()
    const response = await core.handle(webhookRequest({ action: 'opened' }, { event: 'push' }))
    expect(response.status).toBe(202)
    expect(response.body).toMatchObject({ accepted: false, reason: 'UNSUPPORTED_EVENT' })
    expect(repository.acceptDelivery).not.toHaveBeenCalled()
  })

  it('rejects invalid JSON only after signature verification', async () => {
    const { core } = build()
    const rawBody = Buffer.from('{not-json')
    const response = await core.handle({
      method: 'POST',
      path: '/v1/webhook',
      headers: {
        'x-hub-signature-256': sign(rawBody),
        'x-github-delivery': 'delivery-1',
        'x-github-event': 'issues',
      },
      rawBody: new Uint8Array(rawBody),
      query: new URLSearchParams(),
    })
    expect(response.status).toBe(400)
    expect(response.body).toMatchObject({ error: { code: 'INVALID_PAYLOAD' } })
  })

  it('does not queue unauthorized repositories', async () => {
    const repository = fakeRepository()
    repository.isAuthorized.mockResolvedValue(false)
    const { core } = build(repository)

    const response = await core.handle(webhookRequest(issuePayload))
    expect(response.status).toBe(202)
    expect(response.body).toMatchObject({ accepted: false, reason: 'UNAUTHORIZED' })
    expect(repository.acceptDelivery).not.toHaveBeenCalled()
  })

  it('returns success for a duplicate delivery without re-creating a task', async () => {
    const repository = fakeRepository()
    repository.acceptDelivery.mockResolvedValue({ accepted: false })
    const { core } = build(repository)

    const response = await core.handle(webhookRequest(issuePayload))
    expect(response.status).toBe(202)
    expect(response.body).toMatchObject({ accepted: false, reason: 'DUPLICATE' })
  })

  it('handles installation control events without storing event snapshots', async () => {
    const { core, repository, install } = build()
    const payload = { action: 'deleted', installation: { id: 123, account: { login: 'octocat', id: 42 } } }

    const response = await core.handle(webhookRequest(payload, { event: 'installation' }))

    expect(response.status).toBe(202)
    expect(repository.recordDelivery).toHaveBeenCalled()
    expect(install.handleInstallationEvent).toHaveBeenCalledWith(payload)
    expect(repository.acceptDelivery).not.toHaveBeenCalled()
  })

  it('deduplicates control events and forgets them if processing fails', async () => {
    const repository = fakeRepository()
    repository.recordDelivery.mockResolvedValueOnce({ accepted: false })
    const { core, install } = build(repository)
    const payload = { action: 'deleted', installation: { id: 123 } }
    await core.handle(webhookRequest(payload, { event: 'installation' }))
    expect(install.handleInstallationEvent).not.toHaveBeenCalled()

    repository.recordDelivery.mockResolvedValueOnce({ accepted: true })
    install.handleInstallationEvent.mockRejectedValueOnce(new Error('upstream'))
    const failed = await core.handle(webhookRequest(payload, { event: 'installation' }))
    expect(failed.status).toBe(502)
    expect(repository.forgetDelivery).toHaveBeenCalled()
  })

  it('rejects webhook bodies above 10 MiB', async () => {
    const { core, repository } = build()
    const response = await core.handle({
      method: 'POST',
      path: '/v1/webhook',
      headers: { 'x-github-event': 'issues' },
      rawBody: new Uint8Array(10 * 1024 * 1024 + 1),
      query: new URLSearchParams(),
    })
    expect(response.status).toBe(413)
    expect(repository.acceptDelivery).not.toHaveBeenCalled()
  })
})

describe('GitHub relay lease API', () => {
  it('requires a valid bearer token', async () => {
    const { core, repository } = build()
    expect((await core.handle(apiRequest('/v1/tasks/lease', { token: null }))).status).toBe(401)
    expect((await core.handle(apiRequest('/v1/tasks/lease', { token: 'wrong'.repeat(8) }))).status).toBe(401)
    expect(repository.leaseTasks).not.toHaveBeenCalled()
  })

  it('leases and decrypts only after authentication', async () => {
    const repository = fakeRepository()
    const payload = { action: 'assigned', issue: { number: 1 } }
    repository.leaseTasks.mockResolvedValue([leasedTask(payload)])
    const { core } = build(repository)

    const response = await core.handle(apiRequest('/v1/tasks/lease', { body: { limit: 20 } }))

    expect(response.status).toBe(200)
    const tasks = (response.body as { tasks: { payload: unknown }[] }).tasks
    expect(tasks).toHaveLength(1)
    expect(tasks[0].payload).toEqual(payload)
    expect(JSON.stringify(response.body)).not.toContain('ciphertext')
    expect(repository.leaseTasks).toHaveBeenCalledWith(workspaceId, clientTokenHash, 20, now)
  })

  it('clamps the lease batch to 50 and rejects oversized bodies', async () => {
    const { core, repository } = build()
    await core.handle(apiRequest('/v1/tasks/lease', { body: { limit: 999 } }))
    expect(repository.leaseTasks).toHaveBeenCalledWith(workspaceId, clientTokenHash, 50, now)

    const oversized = await core.handle(apiRequest('/v1/tasks/lease', {
      rawBody: new Uint8Array(65_537),
    }))
    expect(oversized.status).toBe(413)
  })

  it('releases tasks that cannot be decrypted without failing the lease response', async () => {
    const repository = fakeRepository()
    const broken = leasedTask({ secret: 'x' })
    broken.payload.authTag[0] ^= 1
    repository.leaseTasks.mockResolvedValue([broken])
    const { core } = build(repository)

    const response = await core.handle(apiRequest('/v1/tasks/lease', { body: { limit: 20 } }))
    expect(response.status).toBe(200)
    expect((response.body as { tasks: unknown[] }).tasks).toHaveLength(0)
    expect(repository.release).toHaveBeenCalledWith(
      workspaceId,
      clientTokenHash,
      broken.taskId,
      broken.leaseId,
      'PAYLOAD_DECRYPTION_FAILED',
      false,
    )
  })

  it('acknowledges only a matching lease and reports conflicts', async () => {
    const repository = fakeRepository()
    const { core } = build(repository)

    const ok = await core.handle(apiRequest('/v1/tasks/11111111-1111-4111-8111-111111111111/ack', {
      body: { leaseId: '22222222-2222-4222-8222-222222222222' },
    }))
    expect(ok.status).toBe(200)
    expect(repository.acknowledge).toHaveBeenCalledWith(
      workspaceId,
      clientTokenHash,
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      now,
    )

    repository.acknowledge.mockResolvedValue(false)
    const conflict = await core.handle(apiRequest('/v1/tasks/11111111-1111-4111-8111-111111111111/ack', {
      body: { leaseId: '22222222-2222-4222-8222-222222222222' },
    }))
    expect(conflict.status).toBe(409)
    expect(conflict.body).toMatchObject({ error: { code: 'LEASE_MISMATCH' } })
  })

  it('releases a failed local task with a retryable flag', async () => {
    const repository = fakeRepository()
    const { core } = build(repository)

    const response = await core.handle(apiRequest('/v1/tasks/11111111-1111-4111-8111-111111111111/release', {
      body: { leaseId: '22222222-2222-4222-8222-222222222222', code: 'LOCAL_DB_FAILED', retryable: true },
    }))

    expect(response.status).toBe(200)
    expect(repository.release).toHaveBeenCalledWith(
      workspaceId,
      clientTokenHash,
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      'LOCAL_DB_FAILED',
      true,
    )

    repository.release.mockResolvedValue(false)
    const conflict = await core.handle(apiRequest('/v1/tasks/11111111-1111-4111-8111-111111111111/release', {
      body: { leaseId: '22222222-2222-4222-8222-222222222222', code: 'LOCAL_DB_FAILED', retryable: true },
    }))
    expect(conflict.status).toBe(409)
  })

  it('exposes status, install start, and disconnect behind authentication', async () => {
    const { core, repository, install } = build()

    const status = await core.handle(apiRequest('/v1/status', { method: 'GET' }))
    expect(status.status).toBe(200)
    expect(status.body).toMatchObject({ connected: true, repositoryCount: 1 })

    const started = await core.handle(apiRequest('/v1/install/start'))
    expect(started.status).toBe(200)
    expect((started.body as { authorizeUrl: string }).authorizeUrl).toContain('https://github.com/')

    const disconnected = await core.handle(apiRequest('/v1/disconnect'))
    expect(disconnected.status).toBe(200)
    expect(repository.disconnect).toHaveBeenCalledWith(workspaceId)

    expect((await core.handle(apiRequest('/v1/status', { method: 'GET', token: null }))).status).toBe(401)
    expect((await core.handle(apiRequest('/v1/disconnect', { token: null }))).status).toBe(401)
    expect(install.start).toHaveBeenCalledWith(workspaceId)
  })

  it('completes the install callback without returning tokens', async () => {
    const { core, install } = build()
    const query = new URLSearchParams({ code: 'code-1', state: 'state-1', installation_id: '123' })

    const response = await core.handle({
      method: 'GET',
      path: '/v1/install/callback',
      headers: {},
      rawBody: new Uint8Array(),
      query,
    })

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ connected: true, installationId: '123', repositories: 2 })
    expect(JSON.stringify(response.body)).not.toContain('client-secret')
    expect(install.complete).toHaveBeenCalledWith({ code: 'code-1', state: 'state-1', installationId: '123' })
  })

  it('maps install callback errors to safe status codes', async () => {
    const { core, install } = build()
    install.complete.mockRejectedValueOnce(new Error('INVALID_STATE'))
    const query = new URLSearchParams({ code: 'code-1', state: 'replayed' })
    const response = await core.handle({
      method: 'GET', path: '/v1/install/callback', headers: {}, rawBody: new Uint8Array(), query,
    })
    expect(response.status).toBe(400)
    expect(response.body).toMatchObject({ error: { code: 'INVALID_STATE' } })
  })

  it('returns 404 for unknown paths', async () => {
    const { core } = build()
    const response = await core.handle(apiRequest('/v1/unknown'))
    expect(response.status).toBe(404)
  })
})
