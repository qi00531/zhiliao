// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../db/migrate'
import {
  GithubRepository,
  GithubRepositoryError,
  githubSnapshotInput,
  type GithubBatchInput,
  type GithubInsightCandidate,
} from './repository'
import type { NormalizedGithubEvent } from './types'

const databaseUrl = process.env.TEST_DATABASE_URL
const describeDatabase = databaseUrl ? describe : describe.skip
const startedAt = new Date('2026-11-25T10:00:00.000Z')

function event(overrides: Partial<NormalizedGithubEvent> = {}): NormalizedGithubEvent {
  return {
    kind: 'event',
    deliveryId: `delivery-${randomUUID()}`,
    eventType: 'issues',
    action: 'assigned',
    installationId: '123',
    repositoryId: '456',
    repository: 'octocat/test-repo',
    objectType: 'issue',
    objectId: '1001',
    number: 7,
    title: 'Fix the build',
    body: 'Details',
    actor: 'alice',
    occurredAt: startedAt,
    sourceUrl: 'https://github.com/octocat/test-repo/issues/7',
    currentUserRelation: 'assignee',
    ...overrides,
  }
}

function offset(base: Date, minutes: number): Date {
  return new Date(base.getTime() + minutes * 60_000)
}

describe('githubSnapshotInput', () => {
  it('builds deterministic source, document, locator, and text', () => {
    const input = event({ deliveryId: 'delivery-1' })
    const snapshot = githubSnapshotInput(input)

    expect(snapshot).toMatchObject({
      kind: 'github',
      canonicalKey: 'github:456',
      stableKey: 'github:456:issue:1001:delivery-1',
      title: 'GitHub · octocat/test-repo · Fix the build',
      locator: 'github://456/issue/1001/delivery-1',
      sourceUrl: 'https://github.com/octocat/test-repo/issues/7',
      mimeType: 'text/plain',
    })
    expect(snapshot.contentText).toContain('issues/assigned')
    expect(snapshot.contentText).toContain('Fix the build')
    expect(snapshot.contentText).toContain('alice')
    expect(snapshot.contentText).toContain('assignee')
    expect(snapshot.contentText).toContain('Details')
    expect(snapshot.contentText).toContain('2026-11-25T10:00:00.000Z')
    expect(snapshot.contentSha256).toMatch(/^[0-9a-f]{64}$/)
  })
})

describeDatabase('GithubRepository with PostgreSQL', { timeout: 30_000 }, () => {
  let pool: Pool
  let repository: GithubRepository
  const workspaceId = `github-local-${randomUUID()}`

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl })
    await migrate(pool)
    repository = new GithubRepository(pool, workspaceId)
  })

  afterEach(async () => {
    await pool.query(
      `update github_context_batches set status = 'completed', claimed_at = null, updated_at = now()
       where workspace_id = $1 and status in ('open', 'retryable', 'processing')`,
      [workspaceId],
    )
  })

  afterAll(async () => {
    if (!pool) return
    await pool.query('delete from github_insight_sources where workspace_id = $1', [workspaceId])
    await pool.query('delete from github_insights where workspace_id = $1', [workspaceId])
    await pool.query('delete from github_context_batch_events where workspace_id = $1', [workspaceId])
    await pool.query('delete from github_context_batches where workspace_id = $1', [workspaceId])
    await pool.query('delete from github_events where workspace_id = $1', [workspaceId])
    await pool.query('delete from github_objects where workspace_id = $1', [workspaceId])
    await pool.query(
      `delete from content_analysis_jobs
       where snapshot_id in (
         select s.id from information_snapshots s
         join information_documents d on d.id = s.document_id
         join information_sources src on src.id = d.source_id
         where src.workspace_id = $1 and src.kind = 'github'
       )`,
      [workspaceId],
    )
    await pool.query(
      `delete from information_evidence
       where snapshot_id in (
         select s.id from information_snapshots s
         join information_documents d on d.id = s.document_id
         join information_sources src on src.id = d.source_id
         where src.workspace_id = $1 and src.kind = 'github'
       )`,
      [workspaceId],
    )
    await pool.query(
      `delete from information_snapshots
       where document_id in (
         select d.id from information_documents d
         join information_sources src on src.id = d.source_id
         where src.workspace_id = $1 and src.kind = 'github'
       )`,
      [workspaceId],
    )
    await pool.query(
      `delete from information_documents
       where source_id in (
         select id from information_sources where workspace_id = $1 and kind = 'github'
       )`,
      [workspaceId],
    )
    await pool.query("delete from information_sources where workspace_id = $1 and kind = 'github'", [workspaceId])
    await pool.end()
  })

  it('ingests an event, snapshot, object, and open batch in one transaction', async () => {
    const input = event()
    const result = await repository.ingestEvent(input)
    expect(result.created).toBe(true)

    const stored = await pool.query(
      'select * from github_events where workspace_id = $1 and delivery_id = $2',
      [workspaceId, input.deliveryId],
    )
    expect(stored.rowCount).toBe(1)
    expect(stored.rows[0]).toMatchObject({
      event_type: 'issues',
      action: 'assigned',
      object_type: 'issue',
      object_id: '1001',
      number: 7,
      title: 'Fix the build',
      current_user_relation: 'assignee',
    })

    const snapshot = await pool.query(
      `select s.content_text, s.content_sha256
       from information_snapshots s
       join github_events e on e.snapshot_id = s.id
       where e.workspace_id = $1 and e.delivery_id = $2`,
      [workspaceId, input.deliveryId],
    )
    expect(snapshot.rows[0].content_text).toContain('issues/assigned')
    expect(snapshot.rows[0].content_text).toContain('Fix the build')
    expect(snapshot.rows[0].content_sha256).toMatch(/^[0-9a-f]{64}$/)

    const jobs = await pool.query('select 1 from content_analysis_jobs where snapshot_id = $1', [stored.rows[0].snapshot_id])
    expect(jobs.rowCount).toBe(0)

    const object = await pool.query(
      'select * from github_objects where workspace_id = $1 and repository_id = $2 and object_type = $3 and object_id = $4',
      [workspaceId, '456', 'issue', '1001'],
    )
    expect(object.rows[0]).toMatchObject({ repository: 'octocat/test-repo', title: 'Fix the build', last_action: 'assigned' })

    const batch = await pool.query(
      "select * from github_context_batches where workspace_id = $1 and object_id = $2 and status = 'open'",
      [workspaceId, '1001'],
    )
    expect(batch.rowCount).toBe(1)
    const quietMinutes = await pool.query(
      "select extract(epoch from (quiet_until - last_event_at)) as seconds from github_context_batches where id = $1",
      [batch.rows[0].id],
    )
    expect(Number(quietMinutes.rows[0].seconds)).toBe(300)

    const membership = await pool.query(
      'select * from github_context_batch_events where workspace_id = $1 and batch_id = $2',
      [workspaceId, batch.rows[0].id],
    )
    expect(membership.rowCount).toBe(1)
    expect(membership.rows[0].role).toBe('current')
  })

  it('returns the existing event for a repeated delivery without extending the batch', async () => {
    const input = event()
    const first = await repository.ingestEvent(input)
    const batchBefore = await pool.query(
      'select last_event_at, quiet_until from github_context_batches where id = $1',
      [first.batchId],
    )

    const second = await repository.ingestEvent(input)
    expect(second.created).toBe(false)
    expect(second.eventId).toBe(first.eventId)

    const membership = await pool.query(
      'select count(*)::int as count from github_context_batch_events where workspace_id = $1 and batch_id = $2',
      [workspaceId, first.batchId],
    )
    expect(membership.rows[0].count).toBe(1)
    const batchAfter = await pool.query(
      'select last_event_at, quiet_until from github_context_batches where id = $1',
      [first.batchId],
    )
    expect(batchAfter.rows[0].last_event_at).toEqual(batchBefore.rows[0].last_event_at)
    expect(batchAfter.rows[0].quiet_until).toEqual(batchBefore.rows[0].quiet_until)
  })

  it('extends one quiet-window batch per object and isolates different objects', async () => {
    const base = offset(startedAt, 60)
    const first = event({ objectId: '2001', deliveryId: `d-${randomUUID()}`, occurredAt: base })
    const second = event({ objectId: '2001', deliveryId: `d-${randomUUID()}`, occurredAt: offset(base, 2) })
    const other = event({ objectId: '2002', deliveryId: `d-${randomUUID()}`, occurredAt: base })

    await repository.ingestEvent(first)
    await repository.ingestEvent(second)
    await repository.ingestEvent(other)

    const batches = await pool.query(
      "select object_id, last_event_at, quiet_until from github_context_batches where workspace_id = $1 and object_id in ('2001','2002') and status = 'open'",
      [workspaceId],
    )
    expect(batches.rowCount).toBe(2)
    const batch = batches.rows.find((row) => row.object_id === '2001')
    expect(new Date(batch.last_event_at).toISOString()).toBe(offset(base, 2).toISOString())
    expect(new Date(batch.quiet_until).toISOString()).toBe(offset(base, 7).toISOString())
  })

  it('claims after the quiet window and freezes previous events as context', async () => {
    const base = offset(startedAt, 120)
    const contextEvent = event({ objectId: '3001', deliveryId: `d-${randomUUID()}`, occurredAt: base })
    const contextIngest = await repository.ingestEvent(contextEvent)
    expect(await repository.claimBatch(offset(base, 6))).toMatchObject({ batchId: contextIngest.batchId })
    await repository.completeBatch(contextIngest.batchId!, { model: 'fixture-model', items: [] })

    const currentEvent = event({
      objectId: '3001',
      deliveryId: `d-${randomUUID()}`,
      occurredAt: offset(base, 10),
      action: 'closed',
    })
    const currentIngest = await repository.ingestEvent(currentEvent)
    expect(await repository.claimBatch(offset(base, 16))).toMatchObject({ batchId: currentIngest.batchId })

    const loaded = await repository.loadBatchInput(currentIngest.batchId!)
    expect(loaded?.events.map((entry) => entry.role)).toEqual(['context', 'current'])
    expect(loaded?.events.map((entry) => entry.deliveryId)).toEqual([contextEvent.deliveryId, currentEvent.deliveryId])
    expect(loaded?.object).toMatchObject({ objectId: '3001', title: 'Fix the build' })
  })

  it('completes grounded insights, exposes sources, and rejects out-of-batch sources', async () => {
    const base = offset(startedAt, 180)
    const first = event({ objectId: '4001', deliveryId: `d-${randomUUID()}`, occurredAt: base })
    const second = event({ objectId: '4001', deliveryId: `d-${randomUUID()}`, occurredAt: offset(base, 1), action: 'edited' })
    const firstIngest = await repository.ingestEvent(first)
    await repository.ingestEvent(second)
    const claimed = await repository.claimBatch(offset(base, 8))
    expect(claimed?.batchId).toBe(firstIngest.batchId)

    const loaded = await repository.loadBatchInput(claimed!.batchId)
    expect(loaded?.events).toHaveLength(2)
    const currentIds = loaded!.events.filter((entry) => entry.role === 'current').map((entry) => entry.eventId)

    const candidate: GithubInsightCandidate = {
      kind: 'action',
      title: '处理 Issue',
      detail: 'Issue 已指派给你',
      sourceEventIds: currentIds,
      normalizedKey: 'action-1',
    }
    await repository.completeBatch(claimed!.batchId, { model: 'fixture-model', items: [candidate] })

    const insights = await repository.listInsights(20)
    const insight = insights.find((entry) => entry.title === '处理 Issue')
    expect(insight).toMatchObject({
      kind: 'action',
      repository: 'octocat/test-repo',
      number: 7,
      sourceCount: 2,
    })
    const detail = await repository.getInsight(insight!.id)
    expect(detail?.sources.map((source) => source.eventId)).toEqual(currentIds)
    expect(detail?.sources[0].sourceUrl).toContain('github.com')

    const batch = await pool.query('select status, model from github_context_batches where id = $1', [claimed!.batchId])
    expect(batch.rows[0]).toMatchObject({ status: 'completed', model: 'fixture-model' })
  })

  it('rejects forged and context-only source events', async () => {
    const base = offset(startedAt, 240)
    const contextEvent = event({ objectId: '5001', deliveryId: `d-${randomUUID()}`, occurredAt: base })
    const contextIngest = await repository.ingestEvent(contextEvent)
    await repository.claimBatch(offset(base, 6))
    await repository.completeBatch(contextIngest.batchId!, { model: 'fixture-model', items: [] })

    const currentEvent = event({ objectId: '5001', deliveryId: `d-${randomUUID()}`, occurredAt: offset(base, 10) })
    const currentIngest = await repository.ingestEvent(currentEvent)
    await repository.claimBatch(offset(base, 16))
    const loaded = await repository.loadBatchInput(currentIngest.batchId!)
    const contextId = loaded!.events.find((entry) => entry.role === 'context')!.eventId
    const currentId = loaded!.events.find((entry) => entry.role === 'current')!.eventId

    const sourceError = async (sourceEventIds: string[]) => {
      try {
        await repository.completeBatch(currentIngest.batchId!, {
          model: 'fixture-model',
          items: [{ kind: 'notice', title: '伪造来源', detail: '不应入库', sourceEventIds, normalizedKey: 'notice-forged' }],
        })
        throw new Error('expected source rejection')
      } catch (error) {
        expect(error).toBeInstanceOf(GithubRepositoryError)
        expect((error as GithubRepositoryError).code).toBe('GITHUB_INSIGHT_SOURCE_INVALID')
      }
    }

    await sourceError([contextId])
    await sourceError([randomUUID()])

    const before = await pool.query('select count(*)::int as count from github_insights where batch_id = $1', [currentIngest.batchId])
    expect(before.rows[0].count).toBe(0)

    await repository.completeBatch(currentIngest.batchId!, {
      model: 'fixture-model',
      items: [{ kind: 'notice', title: '有效来源', detail: '只引用当前批次', sourceEventIds: [currentId], normalizedKey: 'notice-valid' }],
    })
    const after = await pool.query('select count(*)::int as count from github_insights where batch_id = $1', [currentIngest.batchId])
    expect(after.rows[0].count).toBe(1)
  })

  it('retries failed batches up to three attempts and recovers stale claims', async () => {
    const base = offset(startedAt, 300)
    const input = event({ objectId: '6001', deliveryId: `d-${randomUUID()}`, occurredAt: base })
    const ingest = await repository.ingestEvent(input)

    const first = await repository.claimBatch(offset(base, 6))
    expect(first?.batchId).toBe(ingest.batchId)
    await repository.markBatchFailure(ingest.batchId!, 'AI_TIMEOUT', true)

    const second = await repository.claimBatch(offset(base, 7))
    expect(second?.batchId).toBe(ingest.batchId)
    await repository.markBatchFailure(ingest.batchId!, 'AI_TIMEOUT', true)

    const third = await repository.claimBatch(offset(base, 8))
    expect(third?.batchId).toBe(ingest.batchId)
    await repository.markBatchFailure(ingest.batchId!, 'AI_TIMEOUT', true)

    const failed = await pool.query('select status, attempt_count from github_context_batches where id = $1', [ingest.batchId])
    expect(failed.rows[0]).toMatchObject({ status: 'failed', attempt_count: 3 })

    const stale = event({ objectId: '6002', deliveryId: `d-${randomUUID()}`, occurredAt: base })
    const staleIngest = await repository.ingestEvent(stale)
    await repository.claimBatch(offset(base, 6))
    await pool.query(
      "update github_context_batches set claimed_at = now() - interval '11 minutes' where id = $1",
      [staleIngest.batchId],
    )
    expect(await repository.recoverStaleBatches(new Date())).toBeGreaterThanOrEqual(1)
    const recovered = await pool.query('select status from github_context_batches where id = $1', [staleIngest.batchId])
    expect(recovered.rows[0].status).toBe('retryable')
  })

  it('rolls back all writes when the snapshot writer fails', async () => {
    const failing = new GithubRepository(pool, workspaceId, {
      async saveSnapshotInTransaction() {
        throw new Error('snapshot failed')
      },
    } as never)
    const input = event({ objectId: '7001', deliveryId: `d-${randomUUID()}` })

    await expect(failing.ingestEvent(input)).rejects.toThrow('snapshot failed')

    const events = await pool.query(
      'select 1 from github_events where workspace_id = $1 and delivery_id = $2',
      [workspaceId, input.deliveryId],
    )
    expect(events.rowCount).toBe(0)
    const objects = await pool.query(
      'select 1 from github_objects where workspace_id = $1 and object_id = $2',
      [workspaceId, '7001'],
    )
    expect(objects.rowCount).toBe(0)
    const batches = await pool.query(
      'select 1 from github_context_batches where workspace_id = $1 and object_id = $2',
      [workspaceId, '7001'],
    )
    expect(batches.rowCount).toBe(0)
  })

  it('reports the latest batch status', async () => {
    const status = await repository.latestStatus()
    expect(status).not.toBeNull()
    expect(typeof status?.status).toBe('string')
  })
})
