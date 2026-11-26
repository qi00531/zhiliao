// @vitest-environment node
import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { GithubApi, GithubApiError, type FetchLike } from './github-api'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function recorder(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init })
    return handler(url, init)
  }
  return { fetch, calls }
}

function createApi(fetch: FetchLike) {
  return new GithubApi({
    appId: 123,
    clientId: 'Iv1.test',
    clientSecret: 'client-secret',
    privateKey: privatePem,
    fetch,
    now: () => new Date('2026-11-25T10:00:00.000Z'),
  })
}

describe('GithubApi', () => {
  it('exchanges an OAuth code for a user token', async () => {
    const { fetch, calls } = recorder(() => json({ access_token: 'gho_user' }))
    const api = createApi(fetch)

    expect(await api.exchangeCode('code-1')).toEqual({ accessToken: 'gho_user' })
    expect(calls[0].url).toBe('https://github.com/login/oauth/access_token')
    expect(calls[0].init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({
      client_id: 'Iv1.test',
      client_secret: 'client-secret',
      code: 'code-1',
    })
  })

  it('looks up the authenticated GitHub user', async () => {
    const { fetch, calls } = recorder(() => json({ id: 42, login: 'octocat' }))
    const api = createApi(fetch)

    expect(await api.getUser('gho_user')).toEqual({ id: '42', login: 'octocat' })
    expect(calls[0].url).toBe('https://api.github.com/user')
    expect(new Headers(calls[0].init?.headers).get('authorization')).toBe('Bearer gho_user')
  })

  it('lists installations accessible to the OAuth user', async () => {
    const { fetch } = recorder(() => json({
      installations: [{ id: 111, account: { login: 'octocat', id: 42 } }],
    }))
    const api = createApi(fetch)

    expect(await api.listUserInstallations('gho_user')).toEqual([
      { installationId: '111', accountLogin: 'octocat', accountId: '42' },
    ])
  })

  it('creates a short-lived RS256 installation token JWT', async () => {
    const { fetch, calls } = recorder(() => json({ token: 'ghs_install', expires_at: '2026-11-25T11:00:00.000Z' }))
    const api = createApi(fetch)

    expect(await api.createInstallationToken('111')).toBe('ghs_install')
    expect(calls[0].url).toBe('https://api.github.com/app/installations/111/access_tokens')
    expect(calls[0].init?.method).toBe('POST')

    const authorization = new Headers(calls[0].init?.headers).get('authorization') ?? ''
    expect(authorization.startsWith('Bearer ')).toBe(true)
    const jwt = authorization.slice('Bearer '.length)
    const [header, payload] = jwt.split('.')
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' })
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
    expect(claims.iss).toBe(123)
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600)
    expect(claims.iat).toBeLessThanOrEqual(Math.floor(new Date('2026-11-25T10:00:00.000Z').getTime() / 1000) - 50)
  })

  it('lists repositories granted to an installation', async () => {
    const { fetch, calls } = recorder(() => json({
      repositories: [{ id: 456, full_name: 'octocat/test-repo', private: true }],
    }))
    const api = createApi(fetch)

    expect(await api.listInstallationRepositories('ghs_install')).toEqual([
      { repositoryId: '456', fullName: 'octocat/test-repo', private: true },
    ])
    expect(calls[0].url).toBe('https://api.github.com/installation/repositories')
    expect(new Headers(calls[0].init?.headers).get('authorization')).toBe('Bearer ghs_install')
  })

  it('maps upstream failures to safe typed errors without leaking bodies', async () => {
    const cases: [number, Record<string, string>, string][] = [
      [401, {}, 'GITHUB_AUTH_FAILED'],
      [403, { 'x-ratelimit-remaining': '0' }, 'GITHUB_RATE_LIMITED'],
      [429, {}, 'GITHUB_RATE_LIMITED'],
      [503, {}, 'GITHUB_UNAVAILABLE'],
      [404, {}, 'GITHUB_REQUEST_FAILED'],
    ]

    for (const [status, headers, code] of cases) {
      const { fetch } = recorder(() => json({ message: 'secret-upstream-body', token: 'gho_leak' }, status, headers))
      const api = createApi(fetch)
      const error = await api.getUser('gho_user').catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(GithubApiError)
      expect((error as GithubApiError).code).toBe(code)
      expect((error as Error).message).not.toContain('secret-upstream-body')
      expect((error as Error).message).not.toContain('gho_leak')
    }
  })

  it('rejects invalid JSON responses', async () => {
    const { fetch } = recorder(() => new Response('<html>nope</html>', { status: 200 }))
    const api = createApi(fetch)
    await expect(api.getUser('gho_user')).rejects.toThrow('GITHUB_INVALID_RESPONSE')
  })
})
