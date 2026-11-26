// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrateGithubRelay } from '../scripts/github-relay-migrate'
import { hashClientToken } from './crypto'
import {
  GithubRelayRepository,
  type EncryptedDeliveryInput,
  type Queryable,
  type QueryResultLike,
} from './repository'

const databaseUrl = process.env.TEST_GITHUB_RELAY_DATABASE_URL
const describeDatabase = databaseUrl ? describe : describe.skip

const encoder = new TextEncoder()
const TASK_UUID = '11111111-1111-4111-8111-111111111111'
const LEASE_UUID = '22222222-2222-4222-8222-222222222222'

function encryptedPayload(text = '{"private":true}') {
  return {
    ciphertext: encoder.encode(`cipher:${text}`),
    iv: Buffer.alloc(12, 1),
    authTag: Buffer.alloc(16, 2),
  }
}

function deliveryInput(overrides: Partial<EncryptedDeliveryInput> = {}): EncryptedDeliveryInput {
  const occurredAt = new Date('2026-11-25T10:00:00.000Z')
  return {
    workspaceId: 'default',
    deliveryId: 'delivery-1',
    event: 'issues',
    action: 'assigned',
    installationId: '123',
    repositoryId: '456',
    occurredAt,
    receivedAt: occurredAt,
    payload: encryptedPayload(),
    ...overrides,
  }
}

interface Handler {
  match: RegExp
  result: QueryResultLike
}

function fakeDb(handlers: Handler[]) {
  const calls: { text: string; values?: unknown[] }[] = []
  const db: Queryable = {
    async query<T>(text: string, values?: unknown[]): Promise<QueryResultLike<T>> {
      calls.push({ text, values })
      const handler = handlers.find((entry) => entry.match.test(text))
      return (handler?.result ?? { rows: [], rowCount: 0 }) as QueryResultLike<T>
    },
  }
  return { db, calls }
}

describe('GithubRelayRepository unit behavior', () => {
  it('stores one encrypted task per delivery', async () => {
    const { db, calls } = fakeDb([
      { match: /insert into github_deliveries/, result: { rows: [{ delivery_id: 'delivery-1' }], rowCount: 1 } },
      { match: /insert into github_relay_tasks/, result: { rows: [{ task_id: 'task-1' }], rowCount: 1 } },
    ])
    const repository = new GithubRelayRepository(db)

    expect(await repository.acceptDelivery(deliveryInput())).toEqual({ accepted: true })

    const deliveryCall = calls.find((call) => /insert into github_deliveries/.test(call.text))
    const taskCall = calls.find((call) => /insert into github_relay_tasks/.test(call.text))
    expect(deliveryCall?.text).toContain('on conflict (workspace_id, delivery_id) do nothing')
    expect(taskCall?.text).toContain('encrypted_payload')
    expect(taskCall?.text).toContain("interval '7 days'")
    expect(taskCall?.values).toContainEqual(Buffer.from(encoder.encode('cipher:{"private":true}')))
  })

  it('returns accepted false for a duplicate delivery without creating a task', async () => {
    const { db, calls } = fakeDb([
      { match: /insert into github_deliveries/, result: { rows: [], rowCount: 0 } },
    ])
    const repository = new GithubRelayRepository(db)

    expect(await repository.acceptDelivery(deliveryInput())).toEqual({ accepted: false })
    expect(calls.some((call) => /insert into github_relay_tasks/.test(call.text))).toBe(false)
  })

  it('leases pending tasks atomically with skip locked and a 50 task cap', async () => {
    const { db, calls } = fakeDb([
      { match: /from github_relay_clients/, result: { rows: [{ ok: 1 }], rowCount: 1 } },
      {
        match: /for update skip locked/,
        result: {
          rows: [{
            task_id: 'task-1', delivery_id: 'delivery-1', event: 'issues', action: 'assigned',
            installation_id: '123', repository_id: '456', occurred_at: new Date('2026-11-25T10:00:00.000Z'),
            encrypted_payload: Buffer.from('cipher'), iv: Buffer.from('iv'), auth_tag: Buffer.from('tag'),
            lease_id: 'lease-1', lease_until: new Date('2026-11-25T10:05:00.000Z'), attempts: 1,
          }],
          rowCount: 1,
        },
      },
    ])
    const repository = new GithubRelayRepository(db)

    const tasks = await repository.leaseTasks('default', hashClientToken('token'), 500, new Date('2026-11-25T10:00:00.000Z'))

    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ taskId: 'task-1', leaseId: 'lease-1', attempts: 1 })
    const claimCall = calls.find((call) => /for update skip locked/.test(call.text))
    expect(claimCall?.text).toContain('for update skip locked')
    expect(claimCall?.values).toContain(50)
    expect(claimCall?.text).toContain("interval '5 minutes'")
  })

  it('acknowledges only the matching active lease and clears ciphertext', async () => {
    const { db, calls } = fakeDb([
      { match: /from github_relay_clients/, result: { rows: [{ ok: 1 }], rowCount: 1 } },
      { match: /update github_relay_tasks/, result: { rows: [{ task_id: 'task-1' }], rowCount: 1 } },
    ])
    const repository = new GithubRelayRepository(db)

    expect(await repository.acknowledge('default', hashClientToken('token'), TASK_UUID, LEASE_UUID, new Date())).toBe(true)
    const ackCall = calls.find((call) => /status = 'acknowledged'/.test(call.text))
    expect(ackCall?.text).toContain('lease_id = $3')
    expect(ackCall?.text).toContain('encrypted_payload = null')
    expect(ackCall?.text).toContain('iv = null')
    expect(ackCall?.text).toContain('auth_tag = null')
  })

  it('truncates unsafe error codes on release', async () => {
    const { db, calls } = fakeDb([
      { match: /from github_relay_clients/, result: { rows: [{ ok: 1 }], rowCount: 1 } },
      { match: /update github_relay_tasks/, result: { rows: [{ task_id: 'task-1' }], rowCount: 1 } },
    ])
    const repository = new GithubRelayRepository(db)

    await repository.release('default', hashClientToken('token'), TASK_UUID, LEASE_UUID, 'bad code with spaces ' + 'x'.repeat(120), true)
    const releaseCall = calls.find((call) => /last_error_code = \$4/.test(call.text))
    const storedCode = String(releaseCall?.values?.[3])
    expect(storedCode).toMatch(/^[A-Z0-9_]{1,64}$/)
  })

  it('expires stale tasks and removes their ciphertext', async () => {
    const { db, calls } = fakeDb([
      { match: /update github_relay_tasks/, result: { rows: [], rowCount: 3 } },
    ])
    const repository = new GithubRelayRepository(db)

    expect(await repository.expire(new Date())).toBe(3)
    const expireCall = calls.find((call) => /status = 'expired'/.test(call.text))
    expect(expireCall?.text).toContain('encrypted_payload = null')
    expect(expireCall?.text).toContain('expires_at <= $1')
  })
})

describeDatabase('GithubRelayRepository with PostgreSQL', { timeout: 30_000 }, () => {
  let pool: Pool
  let repository: GithubRelayRepository
  const workspaceId = `relay-${randomUUID()}`
  const token = `token-${randomUUID()}`
  const tokenHash = hashClientToken(token)
  const installationId = '9001'
  const repositoryId = '7001'
  const now = new Date('2026-11-25T10:00:00.000Z')

  function databaseDelivery(overrides: Partial<EncryptedDeliveryInput> = {}) {
    return deliveryInput({
      workspaceId,
      installationId,
      repositoryId,
      occurredAt: now,
      receivedAt: now,
      deliveryId: `delivery-${randomUUID()}`,
      ...overrides,
    })
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl })
    await migrateGithubRelay(pool)
    repository = new GithubRelayRepository(pool)
    await repository.registerClient(workspaceId, tokenHash)
    await repository.upsertInstallation({
      workspaceId,
      installationId,
      accountLogin: 'octocat',
      accountId: '1',
      repositorySelection: 'selected',
      permissions: { issues: 'read', pull_requests: 'read', contents: 'read', actions: 'read', metadata: 'read' },
    })
    await repository.replaceAuthorizedRepositories(workspaceId, installationId, [
      { repositoryId, fullName: 'octocat/test-repo', private: true },
    ])
  })

  afterAll(async () => {
    if (!pool) return
    await pool.query('delete from github_relay_clients where workspace_id = $1', [workspaceId])
    await pool.end()
  })

  it('checks authorization from the stored repository selection', async () => {
    expect(await repository.isAuthorized(workspaceId, installationId, repositoryId)).toBe(true)
    expect(await repository.isAuthorized(workspaceId, installationId, 'other')).toBe(false)
    expect(await repository.isAuthorized(workspaceId, 'unknown', null)).toBe(false)
  })

  it('finds the bound workspace for an installation', async () => {
    expect(await repository.findWorkspaceByInstallation(installationId)).toBe(workspaceId)
    expect(await repository.findWorkspaceByInstallation('missing-installation')).toBeNull()
  })

  it('reports the connected installation and repository count', async () => {
    await expect(repository.connectionStatus(workspaceId)).resolves.toMatchObject({
      connected: true,
      reconnectRequired: false,
      repositoryCount: 1,
    })
  })

  it('accepts a delivery once, leases it, and clears ciphertext after acknowledgement', async () => {
    const input = databaseDelivery()
    expect(await repository.acceptDelivery(input)).toEqual({ accepted: true })
    expect(await repository.acceptDelivery(input)).toEqual({ accepted: false })

    const leased = await repository.leaseTasks(workspaceId, tokenHash, 20, now)
    expect(leased).toHaveLength(1)
    expect(leased[0].payload).toEqual({
      ciphertext: Buffer.from(input.payload.ciphertext),
      iv: Buffer.from(input.payload.iv),
      authTag: Buffer.from(input.payload.authTag),
    })

    expect(await repository.acknowledge(workspaceId, tokenHash, leased[0].taskId, 'wrong-lease', now)).toBe(false)
    const stillStored = await pool.query('select encrypted_payload from github_relay_tasks where task_id = $1', [leased[0].taskId])
    expect(stillStored.rows[0].encrypted_payload).not.toBeNull()

    expect(await repository.acknowledge(workspaceId, tokenHash, leased[0].taskId, leased[0].leaseId, now)).toBe(true)
    const row = await pool.query(
      'select status, encrypted_payload, iv, auth_tag from github_relay_tasks where task_id = $1',
      [leased[0].taskId],
    )
    expect(row.rows[0]).toMatchObject({ status: 'acknowledged', encrypted_payload: null, iv: null, auth_tag: null })
    expect(await repository.leaseTasks(workspaceId, tokenHash, 20, new Date(now.getTime() + 1_000))).toHaveLength(0)

    const delivery = await pool.query('select delivery_id from github_deliveries where delivery_id = $1', [input.deliveryId])
    expect(delivery.rowCount).toBe(1)
  })

  it('returns an expired lease to pending', async () => {
    const input = databaseDelivery()
    await repository.acceptDelivery(input)
    const first = await repository.leaseTasks(workspaceId, tokenHash, 20, now)
    const again = await repository.leaseTasks(workspaceId, tokenHash, 20, new Date(now.getTime() + 6 * 60_000))
    expect(again.map((task) => task.taskId)).toContain(first[0].taskId)
    expect(again.find((task) => task.taskId === first[0].taskId)?.leaseId).not.toBe(first[0].leaseId)
  })

  it('expires tasks older than seven days and clears their ciphertext', async () => {
    const receivedAt = new Date(now.getTime() + 10 * 60_000)
    const input = databaseDelivery({ occurredAt: receivedAt, receivedAt })
    await repository.acceptDelivery(input)
    const leased = await repository.leaseTasks(workspaceId, tokenHash, 20, receivedAt)
    expect(leased).toHaveLength(1)

    const expired = await repository.expire(new Date(receivedAt.getTime() + 8 * 24 * 60 * 60_000))
    expect(expired).toBeGreaterThanOrEqual(1)
    const row = await pool.query(
      'select status, encrypted_payload, iv, auth_tag from github_relay_tasks where task_id = $1',
      [leased[0].taskId],
    )
    expect(row.rows[0]).toMatchObject({ status: 'expired', encrypted_payload: null, iv: null, auth_tag: null })
  })

  it('stops authorizing repositories after removal', async () => {
    await repository.replaceAuthorizedRepositories(workspaceId, installationId, [])
    expect(await repository.isAuthorized(workspaceId, installationId, repositoryId)).toBe(false)
  })

  it('rejects task operations for a mismatched client token', async () => {
    await expect(repository.leaseTasks(workspaceId, hashClientToken('other-token'), 20, now))
      .rejects.toThrow('GITHUB_RELAY_AUTH_FAILED')
  })

  it('disconnects and reports reconnect required', async () => {
    await repository.disconnect(workspaceId)
    await expect(repository.connectionStatus(workspaceId)).resolves.toMatchObject({
      connected: false,
      reconnectRequired: true,
      repositoryCount: 0,
    })
  })
})
