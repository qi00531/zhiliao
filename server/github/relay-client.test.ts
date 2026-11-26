// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { GithubRelayClient, GithubRelayError, type RelayRequestFn } from './relay-client'

const token = 'c'.repeat(32)
const relayUrl = 'https://relay.example.com'

const task = {
  taskId: '11111111-1111-4111-8111-111111111111',
  deliveryId: 'delivery-1',
  event: 'issues',
  action: 'assigned',
  installationId: '123',
  repositoryId: '456',
  occurredAt: '2026-11-25T10:00:00.000Z',
  leaseId: '22222222-2222-4222-8222-222222222222',
  leaseUntil: '2026-11-25T10:05:00.000Z',
  payload: { action: 'assigned', issue: { number: 1 } },
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function recorder(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = []
  const request: RelayRequestFn = async (url, init) => {
    calls.push({ url, init })
    return handler(url, init)
  }
  return { request, calls }
}

function client(request: RelayRequestFn, overrides: Partial<ConstructorParameters<typeof GithubRelayClient>[0]> = {}) {
  return new GithubRelayClient({ relayUrl, clientToken: token, request, ...overrides })
}

async function capture(promise: Promise<unknown>): Promise<GithubRelayError> {
  try {
    await promise
    throw new Error('expected the promise to reject')
  } catch (error) {
    expect(error).toBeInstanceOf(GithubRelayError)
    return error as GithubRelayError
  }
}

describe('GithubRelayClient', () => {
  it('starts an installation with bearer authorization', async () => {
    const { request, calls } = recorder(() => json({
      authorizeUrl: 'https://github.com/apps/zhiliao/installations/new?state=x',
    }))

    const result = await client(request).startInstall()

    expect(result.authorizeUrl).toContain('https://github.com/apps/')
    expect(calls[0].url).toBe(`${relayUrl}/v1/install/start`)
    expect(calls[0].init?.method).toBe('POST')
    const headers = new Headers(calls[0].init?.headers)
    expect(headers.get('authorization')).toBe(`Bearer ${token}`)
    expect(headers.get('accept')).toBe('application/json')
  })

  it('reads connection status', async () => {
    const { request, calls } = recorder(() => json({
      connected: true,
      reconnectRequired: false,
      repositoryCount: 1,
      lastDeliveryAt: null,
      managementUrl: 'https://github.com/settings/installations',
    }))

    const status = await client(request).status()

    expect(status).toMatchObject({ connected: true, repositoryCount: 1 })
    expect(calls[0].url).toBe(`${relayUrl}/v1/status`)
    expect(calls[0].init?.method).toBe('GET')
  })

  it('leases at most 20 tasks and parses the payload envelope', async () => {
    const { request, calls } = recorder(() => json({ tasks: [task] }))

    const tasks = await client(request).lease(999)

    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ taskId: task.taskId, event: 'issues', payload: task.payload })
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ limit: 20 })
    expect(calls[0].url).toBe(`${relayUrl}/v1/tasks/lease`)

    const low = await client(request).lease(0)
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ limit: 1 })
    expect(low).toHaveLength(1)
  })

  it('acknowledges a task with its lease id', async () => {
    const { request, calls } = recorder(() => json({ acknowledged: true }))

    await client(request).ack('task-1', 'lease-1')

    expect(calls[0].url).toBe(`${relayUrl}/v1/tasks/task-1/ack`)
    expect(calls[0].init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ leaseId: 'lease-1' })
  })

  it('releases a task with a safe code and retryable flag', async () => {
    const { request, calls } = recorder(() => json({ released: true }))

    await client(request).release('task-1', 'lease-1', { code: 'LOCAL_DB_FAILED', retryable: true })

    expect(calls[0].url).toBe(`${relayUrl}/v1/tasks/task-1/release`)
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      leaseId: 'lease-1',
      code: 'LOCAL_DB_FAILED',
      retryable: true,
    })
  })

  it('disconnects the relay client', async () => {
    const { request, calls } = recorder(() => json({ disconnected: true }))

    await client(request).disconnect()

    expect(calls[0].url).toBe(`${relayUrl}/v1/disconnect`)
    expect(calls[0].init?.method).toBe('POST')
  })

  it('maps 401 to a non-retryable auth failure without leaking secrets', async () => {
    const { request } = recorder(() => json({ error: { code: 'GITHUB_RELAY_AUTH_FAILED' }, echo: token }, 401))
    const error = await capture(client(request).status())
    expect(error.code).toBe('GITHUB_RELAY_AUTH_FAILED')
    expect(error.retryable).toBe(false)
    expect(error.message).not.toContain(token)
  })

  it('maps 429 and 5xx to retryable failures', async () => {
    const rate = await capture(client(recorder(() => json({}, 429)).request).status())
    expect(rate).toMatchObject({ code: 'GITHUB_RELAY_RATE_LIMITED', retryable: true })

    const unavailable = await capture(client(recorder(() => json({}, 503)).request).status())
    expect(unavailable).toMatchObject({ code: 'GITHUB_RELAY_UNAVAILABLE', retryable: true })
  })

  it('maps a lease conflict to a non-retryable mismatch', async () => {
    const { request } = recorder(() => json({ error: { code: 'LEASE_MISMATCH' } }, 409))
    const error = await capture(client(request).ack('task-1', 'lease-1'))
    expect(error).toMatchObject({ code: 'GITHUB_RELAY_LEASE_MISMATCH', retryable: false })
  })

  it('rejects invalid JSON and invalid response shapes', async () => {
    const invalidJson = await capture(client(recorder(() => new Response('not-json')).request).status())
    expect(invalidJson.code).toBe('GITHUB_RELAY_INVALID_RESPONSE')

    const invalidShape = await capture(client(recorder(() => json({ connected: 'yes' })).request).status())
    expect(invalidShape.code).toBe('GITHUB_RELAY_INVALID_RESPONSE')

    const invalidTasks = await capture(client(recorder(() => json({ tasks: 'nope' })).request).lease(20))
    expect(invalidTasks.code).toBe('GITHUB_RELAY_INVALID_RESPONSE')
  })

  it('rejects responses above the configured size bound', async () => {
    const { request } = recorder(() => new Response(JSON.stringify({ data: 'x'.repeat(200) })))
    const error = await capture(client(request, { maxResponseBytes: 64 }).status())
    expect(error.code).toBe('GITHUB_RELAY_INVALID_RESPONSE')
  })

  it('times out stalled requests with a retryable error', async () => {
    const request: RelayRequestFn = (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      })
    })
    const error = await capture(client(request, { timeoutMs: 20 }).status())
    expect(error).toMatchObject({ code: 'GITHUB_RELAY_TIMEOUT', retryable: true })
  })

  it('maps network failures to a retryable unavailable error', async () => {
    const request: RelayRequestFn = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    const error = await capture(client(request).status())
    expect(error).toMatchObject({ code: 'GITHUB_RELAY_UNAVAILABLE', retryable: true })
  })
})
