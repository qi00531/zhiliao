import { createHash } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { InformationRepository, type SnapshotInput, type StoredSnapshot } from '../information/repository'
import type { GithubControlEvent, GithubObjectType, GithubUserRelation, NormalizedGithubEvent } from './types'

export interface GithubInsightCandidate {
  kind: 'action' | 'notice'
  title: string
  detail: string
  sourceEventIds: string[]
  normalizedKey: string
}

export interface GithubInsightAnalysis {
  model: string
  items: GithubInsightCandidate[]
}

export interface GithubIngestResult {
  eventId: string
  created: boolean
  batchId: string | null
}

export interface GithubClaimedBatch {
  batchId: string
  repositoryId: string
  objectType: GithubObjectType
  objectId: string
}

export interface GithubBatchEvent {
  eventId: string
  deliveryId: string
  role: 'current' | 'context'
  eventType: string
  action: string
  repository: string
  repositoryId: string
  objectType: GithubObjectType
  objectId: string
  number: number | null
  title: string
  body: string
  actor: string
  occurredAt: Date
  sourceUrl: string
  currentUserRelation: GithubUserRelation
  snapshotId: string
}

export interface GithubBatchObjectState {
  repositoryId: string
  repository: string
  objectType: GithubObjectType
  objectId: string
  number: number | null
  title: string
  sourceUrl: string
  lastEventType: string
  lastAction: string
  lastOccurredAt: Date
  currentUserRelation: GithubUserRelation
}

export interface GithubBatchInput {
  batchId: string
  object: GithubBatchObjectState
  events: GithubBatchEvent[]
}

export interface GithubInsightSummary {
  id: string
  kind: 'action' | 'notice'
  title: string
  detail: string
  repositoryId: string
  repository: string
  objectType: GithubObjectType
  objectId: string
  number: number | null
  objectTitle: string
  state: string
  sourceCount: number
  createdAt: Date
}

export interface GithubInsightSourceView {
  eventId: string
  eventType: string
  action: string
  actor: string
  occurredAt: Date
  body: string
  sourceUrl: string
  title: string
  number: number | null
  objectType: GithubObjectType
}

export interface GithubInsightDetail extends GithubInsightSummary {
  sources: GithubInsightSourceView[]
}

export interface GithubLatestBatch {
  status: string
  model: string | null
  errorCode: string | null
  completedAt: Date | null
}

export type GithubRepositoryErrorCode =
  | 'GITHUB_INSIGHT_INVALID'
  | 'GITHUB_INSIGHT_SOURCE_INVALID'
  | 'GITHUB_BATCH_NOT_FOUND'
  | 'GITHUB_EVENT_UNAVAILABLE'

export class GithubRepositoryError extends Error {
  constructor(readonly code: GithubRepositoryErrorCode) {
    super(code)
    this.name = 'GithubRepositoryError'
  }
}

interface SnapshotWriter {
  saveSnapshotInTransaction(
    client: PoolClient,
    input: SnapshotInput,
    options?: { enqueueAnalysis?: boolean },
  ): Promise<StoredSnapshot>
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_BATCH_EVENTS = 50
const BATCH_QUIET_MINUTES = 5

export function githubSnapshotInput(event: NormalizedGithubEvent): SnapshotInput {
  const contentText = [
    `event: ${event.eventType}/${event.action}`,
    `repository: ${event.repository}`,
    `object: ${event.objectType} ${event.number === null ? event.objectId : `#${event.number}`} ${event.title}`,
    `actor: ${event.actor}`,
    `relation: ${event.currentUserRelation}`,
    `occurred_at: ${event.occurredAt.toISOString()}`,
    `title: ${event.title}`,
    `body: ${event.body}`,
    `source: ${event.sourceUrl}`,
  ].join('\n')

  return {
    kind: 'github',
    canonicalKey: `github:${event.repositoryId}`,
    stableKey: `github:${event.repositoryId}:${event.objectType}:${event.objectId}:${event.deliveryId}`,
    title: `GitHub · ${event.repository} · ${event.title}`,
    mimeType: 'text/plain',
    contentText,
    contentBytes: null,
    contentSha256: createHash('sha256').update(contentText, 'utf8').digest('hex'),
    sourceUrl: event.sourceUrl,
    locator: `github://${event.repositoryId}/${event.objectType}/${event.objectId}/${event.deliveryId}`,
    excerpt: (event.body || event.title).slice(0, 200),
  }
}

function safeErrorCode(code: string): string {
  const cleaned = code
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 64)
  return cleaned || 'INTERNAL_ERROR'
}

function characterLength(value: string): number {
  return [...value].length
}

function validateCandidate(candidate: GithubInsightCandidate): void {
  const titleLength = characterLength(candidate.title)
  const detailLength = characterLength(candidate.detail)
  if (titleLength < 1 || titleLength > 120) throw new GithubRepositoryError('GITHUB_INSIGHT_INVALID')
  if (detailLength < 1 || detailLength > 1_000) throw new GithubRepositoryError('GITHUB_INSIGHT_INVALID')
  if (!candidate.normalizedKey || candidate.normalizedKey.length > 200) {
    throw new GithubRepositoryError('GITHUB_INSIGHT_INVALID')
  }
  if (candidate.sourceEventIds.length === 0) throw new GithubRepositoryError('GITHUB_INSIGHT_INVALID')
  if (candidate.sourceEventIds.some((id) => !UUID_PATTERN.test(id))) {
    throw new GithubRepositoryError('GITHUB_INSIGHT_SOURCE_INVALID')
  }
}

export class GithubRepository {
  constructor(
    readonly pool: Pool,
    readonly workspaceId = 'default',
    private readonly information: SnapshotWriter = new InformationRepository(pool, workspaceId),
  ) {}

  private async runInTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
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

  async ingestEvent(event: NormalizedGithubEvent): Promise<GithubIngestResult> {
    return this.runInTransaction(async (client) => {
      const existing = await client.query<{ id: string }>(
        'select id from github_events where workspace_id = $1 and delivery_id = $2',
        [this.workspaceId, event.deliveryId],
      )
      if (existing.rows[0]) {
        const membership = await client.query<{ batch_id: string }>(
          'select batch_id from github_context_batch_events where workspace_id = $1 and event_id = $2 limit 1',
          [this.workspaceId, existing.rows[0].id],
        )
        return { eventId: existing.rows[0].id, created: false, batchId: membership.rows[0]?.batch_id ?? null }
      }

      const snapshot = await this.information.saveSnapshotInTransaction(
        client,
        githubSnapshotInput(event),
        { enqueueAnalysis: false },
      )

      const inserted = await client.query<{ id: string }>(
        `insert into github_events (
           workspace_id, delivery_id, event_type, action, installation_id, repository_id, repository,
           object_type, object_id, number, title, body, actor, occurred_at, source_url,
           current_user_relation, snapshot_id
         ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
         on conflict (workspace_id, delivery_id) do nothing
         returning id`,
        [
          this.workspaceId, event.deliveryId, event.eventType, event.action, event.installationId,
          event.repositoryId, event.repository, event.objectType, event.objectId, event.number,
          event.title, event.body, event.actor, event.occurredAt, event.sourceUrl,
          event.currentUserRelation, snapshot.snapshotId,
        ],
      )
      const eventId = inserted.rows[0]?.id
      if (!eventId) {
        const winner = await client.query<{ id: string }>(
          'select id from github_events where workspace_id = $1 and delivery_id = $2',
          [this.workspaceId, event.deliveryId],
        )
        if (!winner.rows[0]) throw new GithubRepositoryError('GITHUB_EVENT_UNAVAILABLE')
        return { eventId: winner.rows[0].id, created: false, batchId: null }
      }

      await client.query(
        `insert into github_objects (
           workspace_id, repository_id, repository, object_type, object_id, number, title, source_url,
           last_event_type, last_action, last_actor, last_occurred_at, current_user_relation, updated_at
         ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         on conflict (workspace_id, repository_id, object_type, object_id) do update set
           repository = excluded.repository,
           number = excluded.number,
           title = excluded.title,
           source_url = excluded.source_url,
           last_event_type = excluded.last_event_type,
           last_action = excluded.last_action,
           last_actor = excluded.last_actor,
           last_occurred_at = excluded.last_occurred_at,
           current_user_relation = excluded.current_user_relation,
           updated_at = now()
         where excluded.last_occurred_at >= github_objects.last_occurred_at`,
        [
          this.workspaceId, event.repositoryId, event.repository, event.objectType, event.objectId,
          event.number, event.title, event.sourceUrl, event.eventType, event.action, event.actor,
          event.occurredAt, event.currentUserRelation, new Date(),
        ],
      )

      const batchId = await this.upsertBatch(client, event)
      await client.query(
        `insert into github_context_batch_events (workspace_id, batch_id, event_id, role, position)
         values ($1,$2,$3,'current',
           coalesce((select max(position) + 1 from github_context_batch_events
                     where workspace_id = $1 and batch_id = $2), 0))
         on conflict (workspace_id, batch_id, event_id) do nothing`,
        [this.workspaceId, batchId, eventId],
      )

      return { eventId, created: true, batchId }
    })
  }

  private async upsertBatch(client: PoolClient, event: NormalizedGithubEvent): Promise<string> {
    const result = await client.query<{ id: string }>(
      `with selected as (
         select id from github_context_batches
         where workspace_id = $1 and repository_id = $2 and object_type = $3
           and object_id = $4 and status = 'open'
         for update
       ), created as (
         insert into github_context_batches
           (workspace_id, repository_id, object_type, object_id, first_event_at, last_event_at, quiet_until)
         select $1,$2,$3,$4,$5::timestamptz,$5::timestamptz,$5::timestamptz + interval '${BATCH_QUIET_MINUTES} minutes'
         where not exists (select 1 from selected)
         on conflict (workspace_id, repository_id, object_type, object_id) where status = 'open' do nothing
         returning id
       ), batch as (
         select id from selected union all select id from created
       ), extended as (
         update github_context_batches b set
           first_event_at = least(b.first_event_at, $5::timestamptz),
           last_event_at = greatest(b.last_event_at, $5::timestamptz),
           quiet_until = greatest(b.last_event_at, $5::timestamptz) + interval '${BATCH_QUIET_MINUTES} minutes',
           updated_at = now()
         from batch where b.id = batch.id
         returning b.id
       )
       select id from extended`,
      [this.workspaceId, event.repositoryId, event.objectType, event.objectId, event.occurredAt],
    )
    let batchId = result.rows[0]?.id
    if (batchId) return batchId

    const winner = await client.query<{ id: string }>(
      `select id from github_context_batches
       where workspace_id = $1 and repository_id = $2 and object_type = $3
         and object_id = $4 and status = 'open'
       limit 1`,
      [this.workspaceId, event.repositoryId, event.objectType, event.objectId],
    )
    batchId = winner.rows[0]?.id
    if (!batchId) throw new GithubRepositoryError('GITHUB_BATCH_NOT_FOUND')
    await client.query(
      `update github_context_batches b set
         first_event_at = least(b.first_event_at, $3::timestamptz),
         last_event_at = greatest(b.last_event_at, $3::timestamptz),
         quiet_until = greatest(b.last_event_at, $3::timestamptz) + interval '${BATCH_QUIET_MINUTES} minutes',
         updated_at = now()
       where b.workspace_id = $1 and b.id = $2`,
      [this.workspaceId, batchId, event.occurredAt],
    )
    return batchId
  }

  async applyControl(_control: GithubControlEvent): Promise<void> {
    // Installation lifecycle is owned by the relay. The local worker only acknowledges control tasks.
  }

  async claimBatch(now = new Date()): Promise<GithubClaimedBatch | null> {
    return this.runInTransaction(async (client) => {
      const due = await client.query<{
        id: string
        repository_id: string
        object_type: GithubObjectType
        object_id: string
      }>(
        `select id, repository_id, object_type, object_id
         from github_context_batches
         where workspace_id = $1
           and status in ('open', 'retryable')
           and quiet_until <= $2::timestamptz
         order by quiet_until, created_at
         for update skip locked
         limit 1`,
        [this.workspaceId, now],
      )
      const row = due.rows[0]
      if (!row) return null
      await client.query(
        `update github_context_batches set
           status = 'processing',
           claimed_at = $2,
           attempt_count = attempt_count + 1,
           updated_at = now()
         where workspace_id = $1 and id = $3`,
        [this.workspaceId, now, row.id],
      )
      return {
        batchId: row.id,
        repositoryId: row.repository_id,
        objectType: row.object_type,
        objectId: row.object_id,
      }
    })
  }

  async loadBatchInput(batchId: string): Promise<GithubBatchInput | null> {
    await this.pool.query(
      `with remaining as (
         select greatest(${MAX_BATCH_EVENTS} - count(*), 0)::int as capacity
         from github_context_batch_events
         where workspace_id = $1 and batch_id = $2 and role = 'current'
       ), candidates as (
         select e.id, row_number() over (order by e.occurred_at desc, e.created_at desc) as position
         from github_context_batches b
         join github_events e
           on e.workspace_id = b.workspace_id
          and e.repository_id = b.repository_id
          and e.object_type = b.object_type
          and e.object_id = b.object_id
         where b.workspace_id = $1 and b.id = $2
           and e.occurred_at >= b.first_event_at - interval '30 minutes'
           and e.occurred_at < b.first_event_at
       )
       insert into github_context_batch_events (workspace_id, batch_id, event_id, role, position)
       select $1,$2,c.id,'context',c.position
       from candidates c, remaining r
       where c.position <= r.capacity
         and not exists (
           select 1 from github_context_batch_events x
           where x.workspace_id = $1 and x.batch_id = $2 and x.role = 'context'
         )
       on conflict (workspace_id, batch_id, event_id) do nothing`,
      [this.workspaceId, batchId],
    )

    const header = await this.pool.query<{
      id: string
      repository_id: string
      object_type: GithubObjectType
      object_id: string
      repository: string
      number: number | null
      title: string
      source_url: string
      last_event_type: string
      last_action: string
      last_occurred_at: Date
      current_user_relation: GithubUserRelation
    }>(
      `select b.id, b.repository_id, b.object_type, b.object_id,
              o.repository, o.number, o.title, o.source_url,
              o.last_event_type, o.last_action, o.last_occurred_at, o.current_user_relation
       from github_context_batches b
       left join github_objects o
         on o.workspace_id = b.workspace_id and o.repository_id = b.repository_id
        and o.object_type = b.object_type and o.object_id = b.object_id
       where b.workspace_id = $1 and b.id = $2`,
      [this.workspaceId, batchId],
    )
    const row = header.rows[0]
    if (!row) return null

    const members = await this.pool.query<{
      id: string
      delivery_id: string
      role: 'current' | 'context'
      event_type: string
      action: string
      repository: string
      repository_id: string
      object_type: GithubObjectType
      object_id: string
      number: number | null
      title: string
      body: string
      actor: string
      occurred_at: Date
      source_url: string
      current_user_relation: GithubUserRelation
      snapshot_id: string
    }>(
      `select e.id, e.delivery_id, be.role, e.event_type, e.action, e.repository, e.repository_id,
              e.object_type, e.object_id, e.number, e.title, e.body, e.actor, e.occurred_at,
              e.source_url, e.current_user_relation, e.snapshot_id
       from github_context_batch_events be
       join github_events e
         on e.workspace_id = be.workspace_id and e.id = be.event_id
       where be.workspace_id = $1 and be.batch_id = $2
       order by e.occurred_at asc, e.created_at asc
       limit ${MAX_BATCH_EVENTS}`,
      [this.workspaceId, batchId],
    )

    return {
      batchId,
      object: {
        repositoryId: row.repository_id,
        repository: row.repository,
        objectType: row.object_type,
        objectId: row.object_id,
        number: row.number,
        title: row.title,
        sourceUrl: row.source_url,
        lastEventType: row.last_event_type,
        lastAction: row.last_action,
        lastOccurredAt: row.last_occurred_at,
        currentUserRelation: row.current_user_relation,
      },
      events: members.rows.map((entry) => ({
        eventId: entry.id,
        deliveryId: entry.delivery_id,
        role: entry.role,
        eventType: entry.event_type,
        action: entry.action,
        repository: entry.repository,
        repositoryId: entry.repository_id,
        objectType: entry.object_type,
        objectId: entry.object_id,
        number: entry.number,
        title: entry.title,
        body: entry.body,
        actor: entry.actor,
        occurredAt: entry.occurred_at,
        sourceUrl: entry.source_url,
        currentUserRelation: entry.current_user_relation,
        snapshotId: entry.snapshot_id,
      })),
    }
  }

  async completeBatch(batchId: string, analysis: GithubInsightAnalysis): Promise<void> {
    for (const item of analysis.items) validateCandidate(item)

    await this.runInTransaction(async (client) => {
      const batch = await client.query(
        'select 1 from github_context_batches where workspace_id = $1 and id = $2',
        [this.workspaceId, batchId],
      )
      if (!batch.rowCount) throw new GithubRepositoryError('GITHUB_BATCH_NOT_FOUND')

      for (const item of analysis.items) {
        const sourceIds = [...new Set(item.sourceEventIds)]
        const valid = await client.query<{ event_id: string }>(
          `select event_id from github_context_batch_events
           where workspace_id = $1 and batch_id = $2 and role = 'current'
             and event_id = any($3::uuid[])`,
          [this.workspaceId, batchId, sourceIds],
        )
        if (valid.rowCount !== sourceIds.length) {
          throw new GithubRepositoryError('GITHUB_INSIGHT_SOURCE_INVALID')
        }

        const inserted = await client.query<{ id: string }>(
          `insert into github_insights (
             workspace_id, batch_id, repository_id, repository, object_type, object_id,
             kind, title, detail, normalized_key, model
           )
           select $1, b.id, b.repository_id, o.repository, b.object_type, b.object_id, $3, $4, $5, $6, $7
           from github_context_batches b
           join github_objects o
             on o.workspace_id = b.workspace_id and o.repository_id = b.repository_id
            and o.object_type = b.object_type and o.object_id = b.object_id
           where b.workspace_id = $1 and b.id = $2
           on conflict (workspace_id, batch_id, normalized_key) do nothing
           returning id`,
          [this.workspaceId, batchId, item.kind, item.title, item.detail, item.normalizedKey, analysis.model],
        )
        let insightId = inserted.rows[0]?.id
        if (!insightId) {
          const existing = await client.query<{ id: string }>(
            `select id from github_insights
             where workspace_id = $1 and batch_id = $2 and normalized_key = $3`,
            [this.workspaceId, batchId, item.normalizedKey],
          )
          insightId = existing.rows[0]?.id
        }
        if (!insightId) throw new GithubRepositoryError('GITHUB_BATCH_NOT_FOUND')

        for (const [position, eventId] of sourceIds.entries()) {
          await client.query(
            `insert into github_insight_sources (workspace_id, insight_id, event_id, position)
             values ($1,$2,$3,$4)
             on conflict (workspace_id, insight_id, event_id) do nothing`,
            [this.workspaceId, insightId, eventId, position],
          )
        }
      }

      const status = analysis.items.length > 0 ? 'completed' : 'empty'
      await client.query(
        `update github_context_batches set
           status = $3,
           model = $4,
           completed_at = now(),
           claimed_at = null,
           last_error_code = null,
           updated_at = now()
         where workspace_id = $1 and id = $2`,
        [this.workspaceId, batchId, status, analysis.model],
      )
    })
  }

  async markNotConfigured(batchId: string): Promise<void> {
    await this.pool.query(
      `update github_context_batches set
         status = 'not_configured',
         claimed_at = null,
         last_error_code = 'AI_NOT_CONFIGURED',
         updated_at = now()
       where workspace_id = $1 and id = $2`,
      [this.workspaceId, batchId],
    )
  }

  async markBatchFailure(batchId: string, code: string, retryable: boolean): Promise<void> {
    await this.pool.query(
      `update github_context_batches set
         status = case when $3 and attempt_count < 3 then 'retryable' else 'failed' end,
         claimed_at = null,
         last_error_code = $2,
         updated_at = now()
       where workspace_id = $1 and id = $4`,
      [this.workspaceId, safeErrorCode(code), retryable, batchId],
    )
  }

  async recoverStaleBatches(now = new Date()): Promise<number> {
    const result = await this.pool.query(
      `update github_context_batches set
         status = 'retryable', claimed_at = null, updated_at = now()
       where workspace_id = $1
         and status = 'processing'
         and claimed_at < $2::timestamptz - interval '10 minutes'`,
      [this.workspaceId, now],
    )
    return result.rowCount ?? 0
  }

  async listInsights(limit = 20): Promise<GithubInsightSummary[]> {
    const bounded = Math.min(Math.max(Math.trunc(limit), 1), 100)
    const result = await this.pool.query<{
      id: string
      kind: 'action' | 'notice'
      title: string
      detail: string
      repository_id: string
      repository: string
      object_type: GithubObjectType
      object_id: string
      number: number | null
      object_title: string
      state: string
      source_count: number
      created_at: Date
    }>(
      `select i.id, i.kind, i.title, i.detail, i.repository_id, i.repository,
              i.object_type, i.object_id, o.number, o.title as object_title,
              i.state, i.created_at,
              (select count(*)::int from github_insight_sources s
               where s.workspace_id = i.workspace_id and s.insight_id = i.id) as source_count
       from github_insights i
       left join github_objects o
         on o.workspace_id = i.workspace_id and o.repository_id = i.repository_id
        and o.object_type = i.object_type and o.object_id = i.object_id
       where i.workspace_id = $1
       order by i.created_at desc
       limit $2`,
      [this.workspaceId, bounded],
    )
    return result.rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      detail: row.detail,
      repositoryId: row.repository_id,
      repository: row.repository,
      objectType: row.object_type,
      objectId: row.object_id,
      number: row.number,
      objectTitle: row.object_title,
      state: row.state,
      sourceCount: row.source_count,
      createdAt: row.created_at,
    }))
  }

  async getInsight(id: string): Promise<GithubInsightDetail | null> {
    const header = await this.pool.query<{
      id: string
      kind: 'action' | 'notice'
      title: string
      detail: string
      repository_id: string
      repository: string
      object_type: GithubObjectType
      object_id: string
      number: number | null
      object_title: string
      state: string
      source_count: number
      created_at: Date
    }>(
      `select i.id, i.kind, i.title, i.detail, i.repository_id, i.repository,
              i.object_type, i.object_id, o.number, o.title as object_title,
              i.state, i.created_at,
              (select count(*)::int from github_insight_sources s
               where s.workspace_id = i.workspace_id and s.insight_id = i.id) as source_count
       from github_insights i
       left join github_objects o
         on o.workspace_id = i.workspace_id and o.repository_id = i.repository_id
        and o.object_type = i.object_type and o.object_id = i.object_id
       where i.workspace_id = $1 and i.id = $2`,
      [this.workspaceId, id],
    )
    const row = header.rows[0]
    if (!row) return null

    const sources = await this.pool.query<{
      event_id: string
      event_type: string
      action: string
      actor: string
      occurred_at: Date
      body: string
      source_url: string
      title: string
      number: number | null
      object_type: GithubObjectType
    }>(
      `select e.id as event_id, e.event_type, e.action, e.actor, e.occurred_at,
              e.body, e.source_url, e.title, e.number, e.object_type
       from github_insight_sources s
       join github_events e on e.workspace_id = s.workspace_id and e.id = s.event_id
       where s.workspace_id = $1 and s.insight_id = $2
       order by e.occurred_at asc, s.position asc`,
      [this.workspaceId, id],
    )

    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      detail: row.detail,
      repositoryId: row.repository_id,
      repository: row.repository,
      objectType: row.object_type,
      objectId: row.object_id,
      number: row.number,
      objectTitle: row.object_title,
      state: row.state,
      sourceCount: row.source_count,
      createdAt: row.created_at,
      sources: sources.rows.map((source) => ({
        eventId: source.event_id,
        eventType: source.event_type,
        action: source.action,
        actor: source.actor,
        occurredAt: source.occurred_at,
        body: source.body,
        sourceUrl: source.source_url,
        title: source.title,
        number: source.number,
        objectType: source.object_type,
      })),
    }
  }

  async latestStatus(): Promise<GithubLatestBatch | null> {
    const result = await this.pool.query<{
      status: string
      model: string | null
      last_error_code: string | null
      completed_at: Date | null
    }>(
      `select status, model, last_error_code, completed_at
       from github_context_batches
       where workspace_id = $1
       order by updated_at desc
       limit 1`,
      [this.workspaceId],
    )
    const row = result.rows[0]
    return row
      ? { status: row.status, model: row.model, errorCode: row.last_error_code, completedAt: row.completed_at }
      : null
  }
}
