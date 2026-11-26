import { createSign } from 'node:crypto'
import type { RepositoryInput } from './repository.js'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export type GithubApiErrorCode =
  | 'GITHUB_AUTH_FAILED'
  | 'GITHUB_RATE_LIMITED'
  | 'GITHUB_UNAVAILABLE'
  | 'GITHUB_REQUEST_FAILED'
  | 'GITHUB_INVALID_RESPONSE'

export class GithubApiError extends Error {
  constructor(readonly code: GithubApiErrorCode) {
    super(code)
    this.name = 'GithubApiError'
  }
}

export interface GithubApiOptions {
  appId: number
  clientId: string
  clientSecret: string
  privateKey: string
  fetch: FetchLike
  apiBaseUrl?: string
  oauthBaseUrl?: string
  now?: () => Date
}

export interface GithubUser {
  id: string
  login: string
}

export interface GithubUserInstallation {
  installationId: string
  accountLogin: string | null
  accountId: string | null
}

const MAX_RESPONSE_BYTES = 1_048_576
const JWT_LIFETIME_SECONDS = 540
const JWT_BACKDATE_SECONDS = 60

function toId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'string' && value.length > 0) return value
  return null
}

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url')
}

export class GithubApi {
  private readonly appId: number
  private readonly clientId: string
  private readonly clientSecret: string
  private readonly privateKey: string
  private readonly fetch: FetchLike
  private readonly apiBaseUrl: string
  private readonly oauthBaseUrl: string
  private readonly clock: () => Date

  constructor(options: GithubApiOptions) {
    this.appId = options.appId
    this.clientId = options.clientId
    this.clientSecret = options.clientSecret
    this.privateKey = options.privateKey
    this.fetch = options.fetch
    this.apiBaseUrl = (options.apiBaseUrl ?? 'https://api.github.com').replace(/\/$/, '')
    this.oauthBaseUrl = (options.oauthBaseUrl ?? 'https://github.com').replace(/\/$/, '')
    this.clock = options.now ?? (() => new Date())
  }

  private apiHeaders(authorization?: string): Record<string, string> {
    return {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'zhiliao-github-relay',
      ...(authorization ? { authorization } : {}),
    }
  }

  private mapError(response: Response): GithubApiError {
    if (response.status === 401) return new GithubApiError('GITHUB_AUTH_FAILED')
    if (response.status === 403) {
      const remaining = response.headers.get('x-ratelimit-remaining')
      return new GithubApiError(remaining === '0' ? 'GITHUB_RATE_LIMITED' : 'GITHUB_AUTH_FAILED')
    }
    if (response.status === 429) return new GithubApiError('GITHUB_RATE_LIMITED')
    if (response.status >= 500) return new GithubApiError('GITHUB_UNAVAILABLE')
    return new GithubApiError('GITHUB_REQUEST_FAILED')
  }

  private async requestJson(url: string, init: RequestInit): Promise<Record<string, unknown>> {
    const response = await this.fetch(url, init)
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
      throw new GithubApiError('GITHUB_INVALID_RESPONSE')
    }
    if (!response.ok) throw this.mapError(response)
    try {
      const value: unknown = JSON.parse(text)
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('not an object')
      }
      return value as Record<string, unknown>
    } catch {
      throw new GithubApiError('GITHUB_INVALID_RESPONSE')
    }
  }

  private createAppJwt(): string {
    const nowSeconds = Math.floor(this.clock().getTime() / 1000)
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
    const payload = base64url(JSON.stringify({
      iat: nowSeconds - JWT_BACKDATE_SECONDS,
      exp: nowSeconds - JWT_BACKDATE_SECONDS + JWT_LIFETIME_SECONDS,
      iss: this.appId,
    }))
    const signer = createSign('RSA-SHA256')
    signer.update(`${header}.${payload}`)
    signer.end()
    return `${header}.${payload}.${signer.sign(this.privateKey).toString('base64url')}`
  }

  async exchangeCode(code: string): Promise<{ accessToken: string }> {
    const body = await this.requestJson(`${this.oauthBaseUrl}/login/oauth/access_token`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'zhiliao-github-relay' },
      body: JSON.stringify({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        code,
      }),
    })
    if (typeof body.error === 'string') throw new GithubApiError('GITHUB_AUTH_FAILED')
    if (typeof body.access_token !== 'string' || body.access_token.length === 0) {
      throw new GithubApiError('GITHUB_INVALID_RESPONSE')
    }
    return { accessToken: body.access_token }
  }

  async getUser(accessToken: string): Promise<GithubUser> {
    const body = await this.requestJson(`${this.apiBaseUrl}/user`, {
      headers: this.apiHeaders(`Bearer ${accessToken}`),
    })
    const id = toId(body.id)
    if (!id || typeof body.login !== 'string' || body.login.length === 0) {
      throw new GithubApiError('GITHUB_INVALID_RESPONSE')
    }
    return { id, login: body.login }
  }

  async listUserInstallations(accessToken: string): Promise<GithubUserInstallation[]> {
    const body = await this.requestJson(`${this.apiBaseUrl}/user/installations`, {
      headers: this.apiHeaders(`Bearer ${accessToken}`),
    })
    if (!Array.isArray(body.installations)) throw new GithubApiError('GITHUB_INVALID_RESPONSE')
    return body.installations.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object') throw new GithubApiError('GITHUB_INVALID_RESPONSE')
      const record = entry as Record<string, unknown>
      const installationId = toId(record.id)
      if (!installationId) throw new GithubApiError('GITHUB_INVALID_RESPONSE')
      const account = record.account && typeof record.account === 'object'
        ? record.account as Record<string, unknown>
        : null
      return {
        installationId,
        accountLogin: typeof account?.login === 'string' ? account.login : null,
        accountId: toId(account?.id),
      }
    })
  }

  async createInstallationToken(installationId: string): Promise<string> {
    const body = await this.requestJson(
      `${this.apiBaseUrl}/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
      {
        method: 'POST',
        headers: this.apiHeaders(`Bearer ${this.createAppJwt()}`),
      },
    )
    if (typeof body.token !== 'string' || body.token.length === 0) {
      throw new GithubApiError('GITHUB_INVALID_RESPONSE')
    }
    return body.token
  }

  async listInstallationRepositories(installationToken: string): Promise<RepositoryInput[]> {
    const body = await this.requestJson(`${this.apiBaseUrl}/installation/repositories`, {
      headers: this.apiHeaders(`Bearer ${installationToken}`),
    })
    if (!Array.isArray(body.repositories)) throw new GithubApiError('GITHUB_INVALID_RESPONSE')
    return body.repositories.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object') throw new GithubApiError('GITHUB_INVALID_RESPONSE')
      const record = entry as Record<string, unknown>
      const repositoryId = toId(record.id)
      if (!repositoryId || typeof record.full_name !== 'string' || record.full_name.length === 0) {
        throw new GithubApiError('GITHUB_INVALID_RESPONSE')
      }
      return {
        repositoryId,
        fullName: record.full_name,
        private: record.private !== false,
      }
    })
  }
}
