import { z } from 'zod'

export type RelayRequestFn = (url: string, init?: RequestInit) => Promise<Response>

export interface GithubConnectionStatus {
  connected: boolean
  reconnectRequired: boolean
  repositoryCount: number
  lastDeliveryAt: string | null
  managementUrl?: string
}

export interface GithubRelayTask {
  taskId: string
  deliveryId: string
  event: string
  action: string
  installationId: string
  repositoryId: string | null
  occurredAt: string
  leaseId: string
  leaseUntil: string
  payload: unknown
}

export type GithubRelayErrorCode =
  | 'GITHUB_RELAY_AUTH_FAILED'
  | 'GITHUB_RELAY_RATE_LIMITED'
  | 'GITHUB_RELAY_UNAVAILABLE'
  | 'GITHUB_RELAY_REQUEST_FAILED'
  | 'GITHUB_RELAY_INVALID_RESPONSE'
  | 'GITHUB_RELAY_TIMEOUT'
  | 'GITHUB_RELAY_LEASE_MISMATCH'

export class GithubRelayError extends Error {
  constructor(
    readonly code: GithubRelayErrorCode,
    readonly retryable: boolean,
  ) {
    super(code)
    this.name = 'GithubRelayError'
  }
}

const taskSchema = z.object({
  taskId: z.string().min(1),
  deliveryId: z.string().min(1),
  event: z.string().min(1),
  action: z.string(),
  installationId: z.string().min(1),
  repositoryId: z.string().nullable(),
  occurredAt: z.string().min(1),
  leaseId: z.string().min(1),
  leaseUntil: z.string().min(1),
  payload: z.unknown(),
})

const leaseResponseSchema = z.object({ tasks: z.array(taskSchema) })
const statusSchema = z.object({
  connected: z.boolean(),
  reconnectRequired: z.boolean(),
  repositoryCount: z.number().int().nonnegative(),
  lastDeliveryAt: z.string().nullable(),
  managementUrl: z.string().optional(),
})
const installResponseSchema = z.object({ authorizeUrl: z.string().url() })
const ackResponseSchema = z.object({ acknowledged: z.literal(true) })
const releaseResponseSchema = z.object({ released: z.literal(true) })

const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_RESPONSE_BYTES = 8 * 1024 * 1024
const MAX_LEASE_LIMIT = 20

export interface GithubRelayClientOptions {
  relayUrl: string
  clientToken: string
  request?: RelayRequestFn
  timeoutMs?: number
  maxResponseBytes?: number
}

export class GithubRelayClient {
  private readonly relayUrl: string
  private readonly clientToken: string
  private readonly request: RelayRequestFn
  private readonly timeoutMs: number
  private readonly maxResponseBytes: number

  constructor(options: GithubRelayClientOptions) {
    this.relayUrl = options.relayUrl.replace(/\/$/, '')
    this.clientToken = options.clientToken
    this.request = options.request ?? ((url, init) => fetch(url, init))
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
  }

  private mapStatus(status: number): GithubRelayError {
    if (status === 401 || status === 403) return new GithubRelayError('GITHUB_RELAY_AUTH_FAILED', false)
    if (status === 409) return new GithubRelayError('GITHUB_RELAY_LEASE_MISMATCH', false)
    if (status === 429) return new GithubRelayError('GITHUB_RELAY_RATE_LIMITED', true)
    if (status >= 500) return new GithubRelayError('GITHUB_RELAY_UNAVAILABLE', true)
    return new GithubRelayError('GITHUB_RELAY_REQUEST_FAILED', false)
  }

  private async requestJson(path: string, init: RequestInit): Promise<unknown> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const headers: Record<string, string> = {
        accept: 'application/json',
        authorization: `Bearer ${this.clientToken}`,
      }
      if (init.body !== undefined) headers['content-type'] = 'application/json'
      const response = await this.request(`${this.relayUrl}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      })
      const text = await response.text()
      if (Buffer.byteLength(text, 'utf8') > this.maxResponseBytes) {
        throw new GithubRelayError('GITHUB_RELAY_INVALID_RESPONSE', true)
      }
      if (!response.ok) throw this.mapStatus(response.status)
      if (!text) return null
      try {
        return JSON.parse(text) as unknown
      } catch {
        throw new GithubRelayError('GITHUB_RELAY_INVALID_RESPONSE', true)
      }
    } catch (error) {
      if (error instanceof GithubRelayError) throw error
      if (error instanceof Error && error.name === 'AbortError') {
        throw new GithubRelayError('GITHUB_RELAY_TIMEOUT', true)
      }
      throw new GithubRelayError('GITHUB_RELAY_UNAVAILABLE', true)
    } finally {
      clearTimeout(timer)
    }
  }

  private parse<T>(schema: z.ZodType<T>, value: unknown): T {
    const result = schema.safeParse(value)
    if (!result.success) throw new GithubRelayError('GITHUB_RELAY_INVALID_RESPONSE', true)
    return result.data
  }

  async startInstall(): Promise<{ authorizeUrl: string }> {
    const body = await this.requestJson('/v1/install/start', { method: 'POST' })
    return this.parse(installResponseSchema, body)
  }

  async status(): Promise<GithubConnectionStatus> {
    const body = await this.requestJson('/v1/status', { method: 'GET' })
    return this.parse(statusSchema, body)
  }

  async lease(limit: number): Promise<GithubRelayTask[]> {
    const clamped = Math.min(Math.max(Math.trunc(limit), 1), MAX_LEASE_LIMIT)
    const body = await this.requestJson('/v1/tasks/lease', {
      method: 'POST',
      body: JSON.stringify({ limit: clamped }),
    })
    return this.parse(leaseResponseSchema, body).tasks
  }

  async ack(taskId: string, leaseId: string): Promise<void> {
    const body = await this.requestJson(`/v1/tasks/${encodeURIComponent(taskId)}/ack`, {
      method: 'POST',
      body: JSON.stringify({ leaseId }),
    })
    this.parse(ackResponseSchema, body)
  }

  async release(
    taskId: string,
    leaseId: string,
    error: { code: string; retryable: boolean },
  ): Promise<void> {
    const body = await this.requestJson(`/v1/tasks/${encodeURIComponent(taskId)}/release`, {
      method: 'POST',
      body: JSON.stringify({ leaseId, code: error.code, retryable: error.retryable }),
    })
    this.parse(releaseResponseSchema, body)
  }

  async disconnect(): Promise<void> {
    const body = await this.requestJson('/v1/disconnect', { method: 'POST' })
    this.parse(z.object({ disconnected: z.literal(true) }), body)
  }
}
