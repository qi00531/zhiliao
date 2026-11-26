import { timingSafeEqual } from 'node:crypto'
import { decryptPayload, encryptPayload, hashClientToken, verifyGithubSignature } from './crypto.js'
import type {
  ConnectionStatus,
  DeliveryMetadata,
  EncryptedDeliveryInput,
  EncryptedLeasedTask,
} from './repository.js'
import type { RelayRequest, RelayResponse, SupportedGithubEvent } from './types.js'

export interface CoreRepository {
  isAuthorized(workspaceId: string, installationId: string, repositoryId: string | null): Promise<boolean>
  acceptDelivery(input: EncryptedDeliveryInput): Promise<{ accepted: boolean }>
  recordDelivery(input: DeliveryMetadata): Promise<{ accepted: boolean }>
  forgetDelivery(workspaceId: string, deliveryId: string): Promise<void>
  leaseTasks(
    workspaceId: string,
    tokenHash: string,
    limit: number,
    now: Date,
  ): Promise<EncryptedLeasedTask[]>
  acknowledge(
    workspaceId: string,
    tokenHash: string,
    taskId: string,
    leaseId: string,
    now: Date,
  ): Promise<boolean>
  release(
    workspaceId: string,
    tokenHash: string,
    taskId: string,
    leaseId: string,
    code: string,
    retryable: boolean,
  ): Promise<boolean>
  connectionStatus(workspaceId: string): Promise<ConnectionStatus>
  disconnect(workspaceId: string): Promise<void>
}

export interface CoreInstallService {
  start(workspaceId: string): Promise<{ authorizeUrl: string }>
  complete(input: { code: string; state: string; installationId?: string }): Promise<{
    workspaceId: string
    installationId: string
    repositories: number
  }>
  handleInstallationEvent(payload: unknown): Promise<void>
  handleRepositorySelectionEvent(payload: unknown): Promise<void>
}

export interface RelayCoreDependencies {
  repository: CoreRepository
  install: CoreInstallService
  workspaceId: string
  webhookSecret: string
  payloadKey: Uint8Array
  clientTokenHash: string
  clock?: () => Date
}

const SUPPORTED_EVENTS = new Set<SupportedGithubEvent>([
  'issues',
  'issue_comment',
  'pull_request',
  'pull_request_review',
  'pull_request_review_comment',
  'release',
  'workflow_run',
  'installation',
  'installation_repositories',
])

const CONTROL_EVENTS = new Set<SupportedGithubEvent>(['installation', 'installation_repositories'])
const MAX_WEBHOOK_BYTES = 10 * 1024 * 1024
const MAX_API_BODY_BYTES = 64 * 1024
const MAX_LEASE_LIMIT = 50
const DEFAULT_LEASE_LIMIT = 20

function json(status: number, body: unknown): RelayResponse {
  return { status, headers: { 'content-type': 'application/json' }, body }
}

function apiError(status: number, code: string): RelayResponse {
  return json(status, { error: { code } })
}

function header(request: RelayRequest, name: string): string | undefined {
  const direct = request.headers[name]
  if (direct !== undefined) return direct
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(request.headers)) {
    if (key.toLowerCase() === wanted && typeof value === 'string') return value
  }
  return undefined
}

function idOf(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'string' && value.trim().length > 0) return value.trim()
  return null
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function occurredAtOf(payload: Record<string, unknown>, fallback: Date): Date {
  const candidates = [
    recordOf(payload.issue)?.updated_at,
    recordOf(payload.issue)?.created_at,
    recordOf(payload.pull_request)?.updated_at,
    recordOf(payload.pull_request)?.created_at,
    recordOf(payload.release)?.published_at,
    recordOf(payload.workflow_run)?.updated_at,
    recordOf(payload.workflow_run)?.created_at,
    recordOf(payload.comment)?.updated_at,
    recordOf(payload.comment)?.created_at,
    recordOf(payload.review)?.submitted_at,
    recordOf(payload.review)?.updated_at,
  ]
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue
    const date = new Date(candidate)
    if (!Number.isNaN(date.getTime())) return date
  }
  return fallback
}

function parseJsonBody(rawBody: Uint8Array): Record<string, unknown> | null {
  if (rawBody.length === 0) return {}
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(rawBody))
    return recordOf(value)
  } catch {
    return null
  }
}

function installErrorResponse(error: unknown): RelayResponse {
  const code = error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message)
    ? error.message
    : 'INTERNAL_ERROR'
  const statusByCode: Record<string, number> = {
    INVALID_STATE: 400,
    INVALID_CODE: 400,
    INSTALLATION_NOT_FOUND: 404,
    INSTALLATION_NOT_AUTHORIZED: 403,
    INSTALLATION_REQUIRED: 409,
    GITHUB_AUTH_FAILED: 401,
    GITHUB_RATE_LIMITED: 429,
    GITHUB_UNAVAILABLE: 502,
    GITHUB_REQUEST_FAILED: 502,
    GITHUB_INVALID_RESPONSE: 502,
  }
  return apiError(statusByCode[code] ?? 500, code)
}

export function createGithubRelayCore(dependencies: RelayCoreDependencies) {
  const clock = dependencies.clock ?? (() => new Date())
  const { repository, install, workspaceId, payloadKey, clientTokenHash } = dependencies
  const expectedHash = Buffer.from(clientTokenHash, 'utf8')

  function authenticated(request: RelayRequest): boolean {
    const value = header(request, 'authorization')
    if (!value || !value.startsWith('Bearer ')) return false
    const token = value.slice('Bearer '.length)
    if (!token || token.length > 512) return false
    const actual = Buffer.from(hashClientToken(token), 'utf8')
    return actual.length === expectedHash.length && timingSafeEqual(actual, expectedHash)
  }

  async function handleWebhook(request: RelayRequest): Promise<RelayResponse> {
    if (request.rawBody.length > MAX_WEBHOOK_BYTES) return apiError(413, 'LIMIT_EXCEEDED')

    const signature = header(request, 'x-hub-signature-256')
    if (!verifyGithubSignature(request.rawBody, dependencies.webhookSecret, signature)) {
      return apiError(401, 'INVALID_SIGNATURE')
    }

    const deliveryId = header(request, 'x-github-delivery')?.trim()
    if (!deliveryId) return apiError(400, 'MISSING_DELIVERY')
    const eventName = header(request, 'x-github-event')?.trim()
    if (!eventName) return apiError(400, 'MISSING_EVENT')
    if (!SUPPORTED_EVENTS.has(eventName as SupportedGithubEvent)) {
      return json(202, { accepted: false, reason: 'UNSUPPORTED_EVENT' })
    }
    const event = eventName as SupportedGithubEvent

    const payload = parseJsonBody(request.rawBody)
    if (!payload) return apiError(400, 'INVALID_PAYLOAD')

    const installationId = idOf(recordOf(payload.installation)?.id)
    if (!installationId) return apiError(400, 'INVALID_PAYLOAD')

    const control = CONTROL_EVENTS.has(event)
    const repositoryId = control ? null : idOf(recordOf(payload.repository)?.id)
    if (!control && !repositoryId) return apiError(400, 'INVALID_PAYLOAD')

    if (!(await repository.isAuthorized(workspaceId, installationId, repositoryId))) {
      return json(202, { accepted: false, reason: 'UNAUTHORIZED' })
    }

    const action = typeof payload.action === 'string' ? payload.action : ''

    if (control) {
      const recorded = await repository.recordDelivery({
        workspaceId,
        deliveryId,
        event,
        action,
        installationId,
        repositoryId,
        receivedAt: clock(),
      })
      if (!recorded.accepted) return json(202, { accepted: false, reason: 'DUPLICATE' })
      try {
        if (event === 'installation') await install.handleInstallationEvent(payload)
        else await install.handleRepositorySelectionEvent(payload)
      } catch {
        await repository.forgetDelivery(workspaceId, deliveryId)
        return apiError(502, 'CONTROL_EVENT_FAILED')
      }
      return json(202, { accepted: true, control: true })
    }

    const sealed = encryptPayload(request.rawBody, payloadKey)
    const result = await repository.acceptDelivery({
      workspaceId,
      deliveryId,
      event,
      action,
      installationId,
      repositoryId,
      occurredAt: occurredAtOf(payload, clock()),
      receivedAt: clock(),
      payload: sealed,
    })
    return result.accepted
      ? json(202, { accepted: true })
      : json(202, { accepted: false, reason: 'DUPLICATE' })
  }

  async function handleLease(request: RelayRequest): Promise<RelayResponse> {
    if (!authenticated(request)) return apiError(401, 'GITHUB_RELAY_AUTH_FAILED')
    if (request.rawBody.length > MAX_API_BODY_BYTES) return apiError(413, 'LIMIT_EXCEEDED')

    const body = parseJsonBody(request.rawBody)
    if (!body) return apiError(400, 'INVALID_BODY')
    const requested = typeof body.limit === 'number' && Number.isFinite(body.limit)
      ? Math.trunc(body.limit)
      : DEFAULT_LEASE_LIMIT
    const limit = Math.min(Math.max(requested, 1), MAX_LEASE_LIMIT)

    const leased = await repository.leaseTasks(workspaceId, clientTokenHash, limit, clock())
    const tasks = []
    for (const task of leased) {
      try {
        const raw = decryptPayload(task.payload, payloadKey)
        const payload: unknown = JSON.parse(new TextDecoder().decode(raw))
        tasks.push({
          taskId: task.taskId,
          deliveryId: task.deliveryId,
          event: task.event,
          action: task.action,
          installationId: task.installationId,
          repositoryId: task.repositoryId,
          occurredAt: task.occurredAt,
          leaseId: task.leaseId,
          leaseUntil: task.leaseUntil,
          payload,
        })
      } catch {
        await repository.release(
          workspaceId,
          clientTokenHash,
          task.taskId,
          task.leaseId,
          'PAYLOAD_DECRYPTION_FAILED',
          false,
        )
      }
    }
    return json(200, { tasks })
  }

  async function handleAck(request: RelayRequest, taskId: string): Promise<RelayResponse> {
    if (!authenticated(request)) return apiError(401, 'GITHUB_RELAY_AUTH_FAILED')
    if (request.rawBody.length > MAX_API_BODY_BYTES) return apiError(413, 'LIMIT_EXCEEDED')
    const body = parseJsonBody(request.rawBody)
    if (!body || typeof body.leaseId !== 'string' || body.leaseId.length === 0) {
      return apiError(400, 'INVALID_BODY')
    }
    const acknowledged = await repository.acknowledge(
      workspaceId,
      clientTokenHash,
      taskId,
      body.leaseId,
      clock(),
    )
    return acknowledged ? json(200, { acknowledged: true }) : apiError(409, 'LEASE_MISMATCH')
  }

  async function handleRelease(request: RelayRequest, taskId: string): Promise<RelayResponse> {
    if (!authenticated(request)) return apiError(401, 'GITHUB_RELAY_AUTH_FAILED')
    if (request.rawBody.length > MAX_API_BODY_BYTES) return apiError(413, 'LIMIT_EXCEEDED')
    const body = parseJsonBody(request.rawBody)
    if (!body || typeof body.leaseId !== 'string' || body.leaseId.length === 0) {
      return apiError(400, 'INVALID_BODY')
    }
    const code = typeof body.code === 'string' && body.code.length > 0 ? body.code : 'LOCAL_FAILURE'
    const retryable = body.retryable !== false
    const released = await repository.release(
      workspaceId,
      clientTokenHash,
      taskId,
      body.leaseId,
      code,
      retryable,
    )
    return released ? json(200, { released: true }) : apiError(409, 'LEASE_MISMATCH')
  }

  async function handleCallback(request: RelayRequest): Promise<RelayResponse> {
    try {
      const result = await install.complete({
        code: request.query.get('code') ?? '',
        state: request.query.get('state') ?? '',
        installationId: request.query.get('installation_id') ?? undefined,
      })
      return json(200, {
        connected: true,
        installationId: result.installationId,
        repositories: result.repositories,
      })
    } catch (error) {
      return installErrorResponse(error)
    }
  }

  return {
    async handle(request: RelayRequest): Promise<RelayResponse> {
      const path = request.path.replace(/\/+$/, '') || '/'
      const method = request.method.toUpperCase()

      if (path === '/v1/webhook' && method === 'POST') return handleWebhook(request)
      if (path === '/v1/install/start' && method === 'POST') {
        if (!authenticated(request)) return apiError(401, 'GITHUB_RELAY_AUTH_FAILED')
        const { authorizeUrl } = await install.start(workspaceId)
        return json(200, { authorizeUrl })
      }
      if (path === '/v1/install/callback' && method === 'GET') return handleCallback(request)
      if (path === '/v1/status' && method === 'GET') {
        if (!authenticated(request)) return apiError(401, 'GITHUB_RELAY_AUTH_FAILED')
        const status = await repository.connectionStatus(workspaceId)
        return json(200, {
          ...status,
          managementUrl: 'https://github.com/settings/installations',
        })
      }
      if (path === '/v1/tasks/lease' && method === 'POST') return handleLease(request)
      if (path === '/v1/disconnect' && method === 'POST') {
        if (!authenticated(request)) return apiError(401, 'GITHUB_RELAY_AUTH_FAILED')
        await repository.disconnect(workspaceId)
        return json(200, { disconnected: true })
      }

      const taskMatch = /^\/v1\/tasks\/([^/]+)\/(ack|release)$/.exec(path)
      if (taskMatch && method === 'POST') {
        return taskMatch[2] === 'ack'
          ? handleAck(request, decodeURIComponent(taskMatch[1]))
          : handleRelease(request, decodeURIComponent(taskMatch[1]))
      }

      return apiError(404, 'NOT_FOUND')
    },
  }
}
