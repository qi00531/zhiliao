import type { SupportedGithubEvent } from './types.js'

export interface QueryResultLike<T = unknown> {
  rows: T[]
  rowCount: number | null
}

export interface Queryable {
  query<T = unknown>(text: string, values?: unknown[]): Promise<QueryResultLike<T>>
}

interface Connectable extends Queryable {
  connect(): Promise<Queryable & { release(): void }>
}

export interface InstallationInput {
  workspaceId: string
  installationId: string
  accountLogin?: string | null
  accountId?: string | null
  repositorySelection?: string | null
  permissions?: Record<string, string> | null
  suspendedAt?: Date | null
  removedAt?: Date | null
}

export interface RepositoryInput {
  repositoryId: string
  fullName: string
  private?: boolean
}

export interface EncryptedDeliveryInput {
  workspaceId: string
  deliveryId: string
  event: SupportedGithubEvent
  action: string
  installationId: string
  repositoryId: string | null
  occurredAt: Date
  receivedAt?: Date
  payload: {
    ciphertext: Uint8Array
    iv: Uint8Array
    authTag: Uint8Array
  }
}

export interface DeliveryMetadata {
  workspaceId: string
  deliveryId: string
  event: SupportedGithubEvent
  action: string
  installationId: string
  repositoryId: string | null
  receivedAt?: Date
}

export interface ConnectionStatus {
  connected: boolean
  reconnectRequired: boolean
  repositoryCount: number
  lastDeliveryAt: string | null
}

export interface EncryptedLeasedTask {
  taskId: string
  deliveryId: string
  event: SupportedGithubEvent
  action: string
  installationId: string
  repositoryId: string | null
  occurredAt: string
  payload: {
    ciphertext: Buffer
    iv: Buffer
    authTag: Buffer
  }
  leaseId: string
  leaseUntil: string
  attempts: number
}

const MAX_LEASE_BATCH = 50
const LEASE_INTERVAL = "interval '5 minutes'"
const MAX_ATTEMPTS = 5
const MAX_ERROR_CODE_LENGTH = 64
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function isConnectable(target: Queryable): target is Connectable {
  return typeof (target as Connectable).connect === 'function'
}

export function safeErrorCode(code: string): string {
  const cleaned = code
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, MAX_ERROR_CODE_LENGTH)
  return cleaned || 'INTERNAL_ERROR'
}

interface TaskRow {
  task_id: string
  delivery_id: string
  event: SupportedGithubEvent
  action: string
  installation_id: string
  repository_id: string | null
  occurred_at: Date | string
  encrypted_payload: Buffer | null
  iv: Buffer | null
  auth_tag: Buffer | null
  lease_id: string
  lease_until: Date | string
  attempts: number
}

export class GithubRelayRepository {
  constructor(private readonly db: Queryable) {}

  private async transaction<T>(work: (target: Queryable) => Promise<T>): Promise<T> {
    if (!isConnectable(this.db)) {
      await this.db.query('begin')
      try {
        const result = await work(this.db)
        await this.db.query('commit')
        return result
      } catch (error) {
        await this.db.query('rollback')
        throw error
      }
    }

    const client = await this.db.connect()
    try {
      await client.query('begin')
      const result = await work(client)
      await client.query('commit')
      return result
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  }

  private async assertClient(target: Queryable, workspaceId: string, tokenHash: string): Promise<void> {
    const result = await target.query(
      'select 1 from github_relay_clients where workspace_id = $1 and client_token_hash = $2',
      [workspaceId, tokenHash],
    )
    if (!result.rowCount) throw new Error('GITHUB_RELAY_AUTH_FAILED')
  }

  async registerClient(workspaceId: string, tokenHash: string): Promise<void> {
    await this.db.query(
      `insert into github_relay_clients (workspace_id, client_token_hash)
       values ($1, $2)
       on conflict (workspace_id) do update
       set client_token_hash = excluded.client_token_hash, updated_at = now()`,
      [workspaceId, tokenHash],
    )
  }

  async createInstallSession(workspaceId: string, stateHash: string, expiresAt: Date): Promise<void> {
    await this.db.query(
      `insert into github_install_sessions (workspace_id, state_hash, expires_at)
       values ($1, $2, $3)`,
      [workspaceId, stateHash, expiresAt],
    )
  }

  async consumeInstallSession(stateHash: string, now: Date): Promise<{ workspaceId: string } | null> {
    const result = await this.db.query<{ workspace_id: string }>(
      `update github_install_sessions
       set consumed_at = $2
       where state_hash = $1 and consumed_at is null and expires_at > $2
       returning workspace_id`,
      [stateHash, now],
    )
    const row = result.rows[0]
    return row ? { workspaceId: row.workspace_id } : null
  }

  async upsertInstallation(input: InstallationInput): Promise<void> {
    await this.db.query(
      `insert into github_installations (
         workspace_id, installation_id, account_login, account_id, repository_selection,
         permissions, suspended_at, removed_at, created_at, updated_at
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
       on conflict (workspace_id, installation_id) do update set
         account_login = coalesce(excluded.account_login, github_installations.account_login),
         account_id = coalesce(excluded.account_id, github_installations.account_id),
         repository_selection = coalesce(excluded.repository_selection, github_installations.repository_selection),
         permissions = coalesce(excluded.permissions, github_installations.permissions),
         suspended_at = excluded.suspended_at,
         removed_at = excluded.removed_at,
         updated_at = excluded.updated_at`,
      [
        input.workspaceId,
        input.installationId,
        input.accountLogin ?? null,
        input.accountId ?? null,
        input.repositorySelection ?? null,
        input.permissions ?? null,
        input.suspendedAt ?? null,
        input.removedAt ?? null,
        new Date(),
      ],
    )
  }

  async replaceAuthorizedRepositories(
    workspaceId: string,
    installationId: string,
    repositories: RepositoryInput[],
  ): Promise<void> {
    await this.transaction(async (target) => {
      const now = new Date()
      await target.query(
        `update github_authorized_repositories
         set removed_at = $3, updated_at = $3
         where workspace_id = $1 and installation_id = $2 and removed_at is null`,
        [workspaceId, installationId, now],
      )
      for (const repository of repositories) {
        await target.query(
          `insert into github_authorized_repositories (
             workspace_id, installation_id, repository_id, full_name, private, created_at, updated_at
           ) values ($1, $2, $3, $4, $5, $6, $6)
           on conflict (workspace_id, installation_id, repository_id) do update set
             full_name = excluded.full_name,
             private = excluded.private,
             removed_at = null,
             updated_at = excluded.updated_at`,
          [workspaceId, installationId, repository.repositoryId, repository.fullName, repository.private ?? true, now],
        )
      }
    })
  }

  async findWorkspaceByInstallation(installationId: string): Promise<string | null> {
    const result = await this.db.query<{ workspace_id: string }>(
      `select workspace_id from github_installations
       where installation_id = $1 and removed_at is null
       order by created_at asc
       limit 1`,
      [installationId],
    )
    return result.rows[0]?.workspace_id ?? null
  }

  async isAuthorized(workspaceId: string, installationId: string, repositoryId: string | null): Promise<boolean> {    const result = await this.db.query(
      `select 1 from github_installations i
       where i.workspace_id = $1
         and i.installation_id = $2
         and i.removed_at is null
         and i.suspended_at is null
         and (
           $3::text is null
           or exists (
             select 1 from github_authorized_repositories r
             where r.workspace_id = i.workspace_id
               and r.installation_id = i.installation_id
               and r.repository_id = $3
               and r.removed_at is null
           )
         )
       limit 1`,
      [workspaceId, installationId, repositoryId],
    )
    return Boolean(result.rowCount)
  }

  async acceptDelivery(input: EncryptedDeliveryInput): Promise<{ accepted: boolean }> {
    const receivedAt = input.receivedAt ?? new Date()
    return this.transaction(async (target) => {
      const delivery = await target.query<{ delivery_id: string }>(
        `insert into github_deliveries (
           workspace_id, delivery_id, event, action, installation_id, repository_id, received_at
         ) values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (workspace_id, delivery_id) do nothing
         returning delivery_id`,
        [input.workspaceId, input.deliveryId, input.event, input.action, input.installationId, input.repositoryId, receivedAt],
      )
      if (!delivery.rowCount) return { accepted: false }

      await target.query(
        `insert into github_relay_tasks (
           workspace_id, delivery_id, event, action, installation_id, repository_id,
           occurred_at, received_at, encrypted_payload, iv, auth_tag, created_at, updated_at, expires_at
         ) values (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $8, $8, $8::timestamptz + interval '7 days'
         )`,
        [
          input.workspaceId,
          input.deliveryId,
          input.event,
          input.action,
          input.installationId,
          input.repositoryId,
          input.occurredAt,
          receivedAt,
          Buffer.from(input.payload.ciphertext),
          Buffer.from(input.payload.iv),
          Buffer.from(input.payload.authTag),
        ],
      )
      return { accepted: true }
    })
  }

  async recordDelivery(input: DeliveryMetadata): Promise<{ accepted: boolean }> {
    const receivedAt = input.receivedAt ?? new Date()
    const result = await this.db.query(
      `insert into github_deliveries (
         workspace_id, delivery_id, event, action, installation_id, repository_id, received_at
       ) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (workspace_id, delivery_id) do nothing
       returning delivery_id`,
      [input.workspaceId, input.deliveryId, input.event, input.action, input.installationId, input.repositoryId, receivedAt],
    )
    return { accepted: Boolean(result.rowCount) }
  }

  async forgetDelivery(workspaceId: string, deliveryId: string): Promise<void> {
    await this.db.query(
      'delete from github_deliveries where workspace_id = $1 and delivery_id = $2',
      [workspaceId, deliveryId],
    )
  }

  async connectionStatus(workspaceId: string): Promise<ConnectionStatus> {
    const result = await this.db.query<{
      installation_id: string
      removed_at: Date | null
      suspended_at: Date | null
      repository_count: number
      last_delivery_at: Date | null
    }>(
      `select i.installation_id,
              i.removed_at,
              i.suspended_at,
              (
                select count(*)::int from github_authorized_repositories r
                where r.workspace_id = i.workspace_id
                  and r.installation_id = i.installation_id
                  and r.removed_at is null
              ) as repository_count,
              (
                select max(d.received_at) from github_deliveries d
                where d.workspace_id = i.workspace_id
              ) as last_delivery_at
       from github_installations i
       where i.workspace_id = $1
       order by i.created_at desc
       limit 1`,
      [workspaceId],
    )
    const row = result.rows[0]
    if (!row) {
      return { connected: false, reconnectRequired: false, repositoryCount: 0, lastDeliveryAt: null }
    }
    const reconnectRequired = Boolean(row.removed_at || row.suspended_at)
    return {
      connected: !reconnectRequired,
      reconnectRequired,
      repositoryCount: row.repository_count,
      lastDeliveryAt: row.last_delivery_at ? new Date(row.last_delivery_at).toISOString() : null,
    }
  }

  async disconnect(workspaceId: string): Promise<void> {
    const now = new Date()
    await this.transaction(async (target) => {
      await target.query(
        `update github_installations
         set removed_at = $2, updated_at = $2
         where workspace_id = $1 and removed_at is null`,
        [workspaceId, now],
      )
      await target.query(
        `update github_authorized_repositories
         set removed_at = $2, updated_at = $2
         where workspace_id = $1 and removed_at is null`,
        [workspaceId, now],
      )
    })
  }

  async leaseTasks(
    workspaceId: string,
    tokenHash: string,
    limit: number,
    now: Date,
  ): Promise<EncryptedLeasedTask[]> {
    const batch = Math.min(Math.max(Math.trunc(limit), 1), MAX_LEASE_BATCH)
    return this.transaction(async (target) => {
      await this.assertClient(target, workspaceId, tokenHash)

      await target.query(
        `update github_relay_tasks
         set status = 'expired', encrypted_payload = null, iv = null, auth_tag = null,
             lease_id = null, lease_until = null, updated_at = $2
         where workspace_id = $1
           and status in ('pending', 'retryable', 'leased')
           and expires_at <= $2`,
        [workspaceId, now],
      )

      await target.query(
        `update github_relay_tasks
         set status = 'pending', lease_id = null, lease_until = null, updated_at = $2
         where workspace_id = $1 and status = 'leased' and lease_until <= $2`,
        [workspaceId, now],
      )

      const claimed = await target.query<TaskRow>(
        `with candidates as (
           select task_id from github_relay_tasks
           where workspace_id = $1
             and status in ('pending', 'retryable')
             and expires_at > $2
           order by created_at asc
           for update skip locked
           limit $3
         )
         update github_relay_tasks t
         set status = 'leased',
             lease_id = gen_random_uuid(),
             lease_until = $2::timestamptz + ${LEASE_INTERVAL},
             attempts = t.attempts + 1,
             updated_at = $2
         from candidates c
         where t.task_id = c.task_id
         returning t.task_id, t.delivery_id, t.event, t.action, t.installation_id, t.repository_id,
                   t.occurred_at, t.encrypted_payload, t.iv, t.auth_tag, t.lease_id, t.lease_until, t.attempts`,
        [workspaceId, now, batch],
      )

      return claimed.rows.map((row) => ({
        taskId: row.task_id,
        deliveryId: row.delivery_id,
        event: row.event,
        action: row.action,
        installationId: row.installation_id,
        repositoryId: row.repository_id,
        occurredAt: new Date(row.occurred_at).toISOString(),
        payload: {
          ciphertext: Buffer.from(row.encrypted_payload ?? []),
          iv: Buffer.from(row.iv ?? []),
          authTag: Buffer.from(row.auth_tag ?? []),
        },
        leaseId: row.lease_id,
        leaseUntil: new Date(row.lease_until).toISOString(),
        attempts: row.attempts,
      }))
    })
  }

  async acknowledge(
    workspaceId: string,
    tokenHash: string,
    taskId: string,
    leaseId: string,
    now: Date,
  ): Promise<boolean> {
    return this.transaction(async (target) => {
      await this.assertClient(target, workspaceId, tokenHash)
      if (!UUID_PATTERN.test(taskId) || !UUID_PATTERN.test(leaseId)) return false
      const result = await target.query(
        `update github_relay_tasks
         set status = 'acknowledged',
             acknowledged_at = $4,
             updated_at = $4,
             encrypted_payload = null,
             iv = null,
             auth_tag = null,
             lease_id = null,
             lease_until = null
         where workspace_id = $1
           and task_id = $2
           and lease_id = $3
           and status = 'leased'
           and lease_until > $4
         returning task_id`,
        [workspaceId, taskId, leaseId, now],
      )
      return Boolean(result.rowCount)
    })
  }

  async release(
    workspaceId: string,
    tokenHash: string,
    taskId: string,
    leaseId: string,
    code: string,
    retryable: boolean,
  ): Promise<boolean> {
    const now = new Date()
    const safeCode = safeErrorCode(code)
    return this.transaction(async (target) => {
      await this.assertClient(target, workspaceId, tokenHash)
      if (!UUID_PATTERN.test(taskId) || !UUID_PATTERN.test(leaseId)) return false
      const result = await target.query(
        `update github_relay_tasks t
         set status = case when $5::boolean and t.attempts < ${MAX_ATTEMPTS} then 'retryable' else 'failed' end,
             last_error_code = $4,
             lease_id = null,
             lease_until = null,
             updated_at = $6,
             encrypted_payload = case when $5::boolean and t.attempts < ${MAX_ATTEMPTS} then t.encrypted_payload else null end,
             iv = case when $5::boolean and t.attempts < ${MAX_ATTEMPTS} then t.iv else null end,
             auth_tag = case when $5::boolean and t.attempts < ${MAX_ATTEMPTS} then t.auth_tag else null end
         where t.workspace_id = $1
           and t.task_id = $2
           and t.lease_id = $3
           and t.status = 'leased'
           and t.lease_until > $6
         returning t.task_id`,
        [workspaceId, taskId, leaseId, safeCode, retryable, now],
      )
      return Boolean(result.rowCount)
    })
  }

  async expire(now: Date): Promise<number> {
    const result = await this.db.query(
      `update github_relay_tasks
       set status = 'expired',
           encrypted_payload = null,
           iv = null,
           auth_tag = null,
           lease_id = null,
           lease_until = null,
           updated_at = $1
       where status in ('pending', 'retryable', 'leased')
         and expires_at <= $1`,
      [now],
    )
    return result.rowCount ?? 0
  }
}
