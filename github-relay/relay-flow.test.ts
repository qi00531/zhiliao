// @vitest-environment node
import { createHmac, randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrateGithubRelay } from '../scripts/github-relay-migrate'
import { createGithubRelayCore } from './core'
import { hashClientToken } from './crypto'
import { GithubRelayRepository } from './repository'
import type { RelayRequest } from './types'

const databaseUrl = process.env.TEST_GITHUB_RELAY_DATABASE_URL
const describeDatabase = databaseUrl ? describe : describe.skip

const webhookSecret = 'w'.repeat(32)
const payloadKey = Buffer.alloc(32, 9)
const clientToken = 'c'.repeat(32)
const clientTokenHash = hashClientToken(clientToken)
const workspaceId = 'default'
const installationId = '123'
const repositoryId = '456'
const startedAt = new Date('2026-11-25T10:00:00.000Z')

describeDatabase('GitHub relay end-to-end lifecycle', { timeout: 30_000 }, () => {
  const schema = `relay_flow_${randomUUID().replace(/-/g, '')}`
  let admin: Pool
  let pool: Pool
  let repository: GithubRelayRepository
  let core: ReturnType<typeof createGithubRelayCore>
  const clock = { now: startedAt }

  function sign(rawBody: Uint8Array): string {
    return `sha256=${createHmac('sha256', webhookSecret).update(rawBody).digest('hex')}`
  }

  function webhook(payload: unknown, deliveryId: string): RelayRequest {
    const rawBody = Buffer.from(JSON.stringify(payload))
    return {
      method: 'POST',
      path: '/v1/webhook',
      headers: {
        'x-hub-signature-256': sign(rawBody),
        'x-github-delivery': deliveryId,
        'x-github-event': 'issues',
        'content-type': 'application/json',
      },
      rawBody: new Uint8Array(rawBody),
      query: new URLSearchParams(),
    }
  }

  function api(path: string, body?: unknown, token = clientToken): RelayRequest {
    return {
      method: 'POST',
      path,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      rawBody: new Uint8Array(body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body))),
      query: new URLSearchParams(),
    }
  }

  function issuePayload(number: number, updatedAt: Date) {
    return {
      action: 'assigned',
      installation: { id: Number(installationId) },
      repository: { id: Number(repositoryId), full_name: 'octocat/test-repo' },
      issue: {
        number,
        title: `Fix the build ${number}`,
        updated_at: updatedAt.toISOString(),
        html_url: `https://github.com/octocat/test-repo/issues/${number}`,
      },
      sender: { login: 'octocat' },
      assignee: { login: 'me' },
    }
  }

  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl })
    await admin.query(`create schema "${schema}"`)
    pool = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}` })
    await migrateGithubRelay(pool)
    repository = new GithubRelayRepository(pool)
    await repository.registerClient(workspaceId, clientTokenHash)
    await repository.upsertInstallation({
      workspaceId,
      installationId,
      accountLogin: 'octocat',
      accountId: '42',
      repositorySelection: 'selected',
    })
    await repository.replaceAuthorizedRepositories(workspaceId, installationId, [
      { repositoryId, fullName: 'octocat/test-repo', private: true },
    ])
    core = createGithubRelayCore({
      repository,
      install: {
        async start() { return { authorizeUrl: 'https://github.com/login/oauth/authorize' } },
        async complete() { return { workspaceId, installationId, repositories: 1 } },
        async handleInstallationEvent() { return undefined },
        async handleRepositorySelectionEvent() { return undefined },
      },
      workspaceId,
      webhookSecret,
      payloadKey,
      clientTokenHash,
      clock: () => clock.now,
    })
  })

  afterAll(async () => {
    await pool?.end()
    if (admin) {
      await admin.query(`drop schema if exists "${schema}" cascade`)
      await admin.end()
    }
  })

  it('stores, leases once, acknowledges, and clears the encrypted payload', async () => {
    const payload = issuePayload(1, startedAt)
    const first = await core.handle(webhook(payload, 'delivery-1'))
    expect(first.status).toBe(202)
    expect(first.body).toMatchObject({ accepted: true })

    const duplicate = await core.handle(webhook(payload, 'delivery-1'))
    expect(duplicate.status).toBe(202)
    expect(duplicate.body).toMatchObject({ accepted: false, reason: 'DUPLICATE' })

    const before = await pool.query(
      'select status, encrypted_payload, iv, auth_tag from github_relay_tasks where delivery_id = $1',
      ['delivery-1'],
    )
    expect(before.rowCount).toBe(1)
    expect(before.rows[0].status).toBe('pending')
    expect(before.rows[0].encrypted_payload).not.toBeNull()
    expect(Buffer.from(before.rows[0].encrypted_payload)).not.toEqual(Buffer.from(JSON.stringify(payload)))

    const leased = await core.handle(api('/v1/tasks/lease', { limit: 20 }))
    expect(leased.status).toBe(200)
    const tasks = (leased.body as { tasks: { taskId: string; leaseId: string; payload: unknown }[] }).tasks
    expect(tasks).toHaveLength(1)
    expect(tasks[0].payload).toEqual(payload)

    const acknowledged = await core.handle(api(`/v1/tasks/${tasks[0].taskId}/ack`, { leaseId: tasks[0].leaseId }))
    expect(acknowledged.status).toBe(200)

    const after = await pool.query(
      'select status, encrypted_payload, iv, auth_tag, acknowledged_at from github_relay_tasks where delivery_id = $1',
      ['delivery-1'],
    )
    expect(after.rows[0].status).toBe('acknowledged')
    expect(after.rows[0].encrypted_payload).toBeNull()
    expect(after.rows[0].iv).toBeNull()
    expect(after.rows[0].auth_tag).toBeNull()
    expect(after.rows[0].acknowledged_at).not.toBeNull()

    const delivery = await pool.query('select delivery_id from github_deliveries where delivery_id = $1', ['delivery-1'])
    expect(delivery.rowCount).toBe(1)

    const empty = await core.handle(api('/v1/tasks/lease', { limit: 20 }))
    expect((empty.body as { tasks: unknown[] }).tasks).toHaveLength(0)
  })

  it('expires an unacknowledged task after seven days and removes ciphertext', async () => {
    const payload = issuePayload(2, clock.now)
    const accepted = await core.handle(webhook(payload, 'delivery-2'))
    expect(accepted.body).toMatchObject({ accepted: true })

    const pending = await pool.query(
      'select encrypted_payload from github_relay_tasks where delivery_id = $1',
      ['delivery-2'],
    )
    expect(pending.rows[0].encrypted_payload).not.toBeNull()

    clock.now = new Date(startedAt.getTime() + 8 * 24 * 60 * 60_000)
    const expired = await core.handle(api('/v1/tasks/lease', { limit: 20 }))
    expect((expired.body as { tasks: unknown[] }).tasks).toHaveLength(0)

    const row = await pool.query(
      'select status, encrypted_payload, iv, auth_tag from github_relay_tasks where delivery_id = $1',
      ['delivery-2'],
    )
    expect(row.rows[0]).toMatchObject({ status: 'expired', encrypted_payload: null, iv: null, auth_tag: null })
  })
})
