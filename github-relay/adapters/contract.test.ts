// @vitest-environment node
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { registerGithubRelayFastify } from './fastify'
import { createVercelAdapter, toRelayRequest } from './vercel'
import type { RelayRequest, RelayResponse } from '../types'

const MAX_BYTES = 10 * 1024 * 1024

interface RelayHandlerLike {
  handle(request: RelayRequest): Promise<RelayResponse>
}

function recordingCore(response: RelayResponse | ((request: RelayRequest) => RelayResponse) = {
  status: 200,
  headers: { 'content-type': 'application/json', 'x-relay-test': 'yes' },
  body: { ok: true },
}) {
  const requests: RelayRequest[] = []
  return {
    requests,
    async handle(request: RelayRequest): Promise<RelayResponse> {
      requests.push(request)
      return typeof response === 'function' ? response(request) : response
    },
  }
}

const apps: FastifyInstance[] = []

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
})

async function invokeVercel(
  core: RelayHandlerLike,
  input: { method?: string; path: string; headers?: Record<string, string | string[]>; body?: Uint8Array },
) {
  const adapter = createVercelAdapter(core)
  const headers = new Headers()
  for (const [name, value] of Object.entries(input.headers ?? {})) {
    for (const entry of Array.isArray(value) ? value : [value]) headers.append(name, entry)
  }
  const request = new Request(`https://relay.test/api/github${input.path}`, {
    method: input.method ?? 'POST',
    headers,
    body: input.body && input.method !== 'GET' ? (Buffer.from(input.body) as unknown as BodyInit) : undefined,
  })
  const response = await adapter(request)
  const text = await response.text()
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers.entries()),
    body: text ? JSON.parse(text) : null,
  }
}

async function invokeFastify(
  core: RelayHandlerLike,
  input: { method?: string; path: string; headers?: Record<string, string | string[]>; body?: Uint8Array },
) {
  const app = Fastify({ logger: false })
  apps.push(app)
  await app.register(registerGithubRelayFastify, { prefix: '/api/github', core })
  await app.ready()
  const response = await app.inject({
    method: (input.method ?? 'POST') as 'POST',
    url: `/api/github${input.path}`,
    headers: input.headers as Record<string, string | string[]>,
    payload: input.body ? Buffer.from(input.body) : undefined,
  })
  const text = response.body
  return {
    status: response.statusCode,
    headers: response.headers as Record<string, string>,
    body: text ? JSON.parse(text) : null,
  }
}

const drivers = [
  { name: 'Vercel', invoke: invokeVercel },
  { name: 'Fastify', invoke: invokeFastify },
]

describe.each(drivers)('$name adapter contract', ({ invoke }) => {
  it('delivers exact raw bytes to the core', async () => {
    const core = recordingCore()
    const body = new TextEncoder().encode('{"text":"  spaced \\n 中文 ","n":1}')
    await invoke(core, { path: '/v1/webhook', headers: { 'content-type': 'application/json' }, body })

    expect(core.requests).toHaveLength(1)
    expect(Buffer.from(core.requests[0].rawBody)).toEqual(Buffer.from(body))
    expect(core.requests[0].path).toBe('/v1/webhook')
  })

  it('normalizes duplicate headers deterministically and preserves query parameters', async () => {
    const core = recordingCore()
    await invoke(core, {
      method: 'GET',
      path: '/v1/install/callback?code=a%2Bb&state=xyz',
      headers: { 'x-duplicate': ['one', 'two'] },
    })

    // Web Headers join duplicates with ", "; Fastify's inject harness joins with ",".
    expect(core.requests[0].headers['x-duplicate']).toMatch(/^one, ?two$/)
    expect(core.requests[0].query.get('code')).toBe('a+b')
    expect(core.requests[0].query.get('state')).toBe('xyz')
  })

  it('passes status, headers, and JSON body through', async () => {
    const core = recordingCore({
      status: 202,
      headers: { 'content-type': 'application/json', 'x-relay-test': 'yes' },
      body: { accepted: true },
    })
    const result = await invoke(core, { path: '/v1/webhook' })

    expect(result.status).toBe(202)
    expect(result.headers['x-relay-test']).toBe('yes')
    expect(result.body).toEqual({ accepted: true })
  })

  it('rejects requests above 10 MiB before invoking the core', async () => {
    const core = recordingCore()
    const result = await invoke(core, {
      path: '/v1/webhook',
      headers: { 'content-type': 'application/json' },
      body: new Uint8Array(MAX_BYTES + 1),
    })

    expect(result.status).toBe(413)
    expect(core.requests).toHaveLength(0)
  })
})

describe('Vercel request translation', () => {
  it('strips the function mount prefix and lowercases headers', async () => {
    const request = new Request('https://relay.test/api/github/v1/status?details=1', {
      headers: { 'X-Custom': 'Value' },
    })
    const relay = await toRelayRequest(request, '/api/github')
    expect(relay.path).toBe('/v1/status')
    expect(relay.headers['x-custom']).toBe('Value')
    expect(relay.query.get('details')).toBe('1')
  })

  it('accepts the relative URLs and plain header objects supplied by the Vercel Node runtime', async () => {
    const fakeRequest = {
      url: '/api/github?path=v1%2Fwebhook&code=a%2Bb',
      method: 'POST',
      headers: { 'X-Test': 'value', 'x-multi': ['one', 'two'] },
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as Request

    const relay = await toRelayRequest(fakeRequest, '/api/github', 'path')

    expect(relay.path).toBe('/v1/webhook')
    expect(relay.headers['x-test']).toBe('value')
    expect(relay.headers['x-multi']).toBe('one, two')
    expect(relay.query.get('code')).toBe('a+b')
  })

  it('reads raw bytes from the Node-style async iterable body used by Vercel', async () => {
    const fakeRequest = {
      url: '/api/github?path=v1%2Fwebhook',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: (async function* () {
        yield Buffer.from('{"text":"')
        yield Buffer.from('中文"}')
      })(),
    } as unknown as Request

    const relay = await toRelayRequest(fakeRequest, '/api/github', 'path')

    expect(Buffer.from(relay.rawBody).toString('utf8')).toBe('{"text":"中文"}')
  })

  it('restores the relay path from a rewrite query parameter', async () => {
    const core = recordingCore()
    const adapter = createVercelAdapter(core, { pathQueryParam: 'path' })
    const request = new Request('https://relay.test/api/github?path=v1%2Finstall%2Fcallback&code=a%2Bb', {
      method: 'GET',
    })

    await adapter(request)

    expect(core.requests[0].path).toBe('/v1/install/callback')
    expect(core.requests[0].query.get('code')).toBe('a+b')
    expect(core.requests[0].query.get('path')).toBeNull()
  })
})
