// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { migrate } from '../db/migrate'
import { createGithubContextWorker } from './context-worker'
import { createGithubIngestWorker } from './ingest-worker'
import type { GithubContextAnalysis } from './analyzer'
import type { GithubRelayTask } from './relay-client'
import { GithubRepository, type GithubBatchInput } from './repository'

const databaseUrl = process.env.TEST_DATABASE_URL
const describeDatabase = databaseUrl ? describe : describe.skip
const startedAt = new Date('2026-11-25T10:00:00.000Z')

const installation = { id: 123 }
const repository = { id: 456, full_name: 'octocat/test-repo' }
const issue = {
  id: 1001, number: 7, title: 'Fix the build', body: '构建失败，已指派给你',
  html_url: 'https://github.com/octocat/test-repo/issues/7',
  user: { login: 'alice' }, assignee: { login: 'me' }, assignees: [{ login: 'me' }],
  updated_at: startedAt.toISOString(),
}
const pullRequest = {
  id: 3001, number: 12, title: 'Add feature', body: 'PR body',
  html_url: 'https://github.com/octocat/test-repo/pull/12',
  user: { login: 'alice' }, requested_reviewers: [{ login: 'me' }], assignees: [],
  updated_at: startedAt.toISOString(),
}
const workflowRun = {
  id: 7001, name: 'CI', html_url: 'https://github.com/octocat/test-repo/actions/runs/7001',
  status: 'completed', conclusion: 'failure', head_branch: 'feature',
  updated_at: new Date(startedAt.getTime() + 60_000).toISOString(),
  pull_requests: [{ id: 3001, number: 12 }],
}
const release = {
  id: 6001, tag_name: 'v1.0.0', name: 'Release 1.0.0', body: 'Release notes',
  html_url: 'https://github.com/octocat/test-repo/releases/tag/v1.0.0',
  draft: false, prerelease: false, author: { login: 'me' }, published_at: startedAt.toISOString(),
}

function task(event: string, action: string, deliveryId: string, payload: unknown, occurredAt = startedAt): GithubRelayTask {
  return {
    taskId: randomUUID(),
    deliveryId,
    event,
    action,
    installationId: '123',
    repositoryId: '456',
    occurredAt: occurredAt.toISOString(),
    leaseId: randomUUID(),
    leaseUntil: new Date(startedAt.getTime() + 5 * 60_000).toISOString(),
    payload,
  }
}

describeDatabase('GitHub local information flow', { timeout: 30_000 }, () => {
  let pool: Pool
  let repositoryStore: GithubRepository
  let tasks: GithubRelayTask[]
  let acked: string[]
  const workspaceId = `github-flow-${randomUUID()}`

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl })
    await migrate(pool)
    repositoryStore = new GithubRepository(pool, workspaceId)

    const issueTask = task('issues', 'assigned', 'delivery-issue', {
      action: 'assigned', installation, repository, issue, sender: { login: 'alice' },
    })
    const reviewTask = task('pull_request', 'review_requested', 'delivery-review', {
      action: 'review_requested', installation, repository, pull_request: pullRequest, sender: { login: 'alice' },
    })
    const workflowTask = task('workflow_run', 'completed', 'delivery-workflow', {
      action: 'completed', installation, repository, workflow_run: workflowRun, sender: { login: 'github-actions[bot]' },
    }, new Date(startedAt.getTime() + 60_000))
    const releaseTask = task('release', 'published', 'delivery-release', {
      action: 'published', installation, repository, release, sender: { login: 'me' },
    })
    tasks = [issueTask, reviewTask, workflowTask, releaseTask]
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
      `delete from information_snapshots where document_id in (
         select d.id from information_documents d
         join information_sources src on src.id = d.source_id
         where src.workspace_id = $1 and src.kind = 'github')`,
      [workspaceId],
    )
    await pool.query(
      `delete from information_documents where source_id in (
         select id from information_sources where workspace_id = $1 and kind = 'github')`,
      [workspaceId],
    )
    await pool.query("delete from information_sources where workspace_id = $1 and kind = 'github'", [workspaceId])
    await pool.end()
  })

  it('ingests before ack, aggregates five-minute batches, grounds sources, and never duplicates', async () => {
    acked = []
    const relay = {
      lease: vi.fn(async () => tasks),
      ack: vi.fn(async (taskId: string) => {
        const task = tasks.find((candidate) => candidate.taskId === taskId)
        if (!task) throw new Error('unknown task')
        const stored = await pool.query(
          'select 1 from github_events where workspace_id = $1 and delivery_id = $2',
          [workspaceId, task.deliveryId],
        )
        if (stored.rowCount !== 1) throw new Error('ack before local commit')
        acked.push(task.deliveryId)
      }),
      release: vi.fn(async () => undefined),
    }
    const ingest = createGithubIngestWorker({
      relay,
      repository: repositoryStore,
      currentGithubLogin: 'me',
      intervalMs: 15_000,
    })

    await ingest.runOnce()

    expect(acked).toEqual([
      'delivery-issue', 'delivery-review', 'delivery-workflow', 'delivery-release',
    ])
    expect(relay.release).not.toHaveBeenCalled()

    const eventCount = await pool.query(
      'select count(*)::int as count from github_events where workspace_id = $1',
      [workspaceId],
    )
    expect(eventCount.rows[0].count).toBe(4)

    const batches = await pool.query(
      `select object_type, first_event_at, last_event_at, quiet_until, status
       from github_context_batches where workspace_id = $1 order by object_type`,
      [workspaceId],
    )
    expect(batches.rows).toHaveLength(3)
    const prBatch = batches.rows.find((row) => row.object_type === 'pull_request')
    expect(new Date(prBatch.quiet_until).toISOString()).toBe(
      new Date(startedAt.getTime() + 6 * 60_000).toISOString(),
    )
    expect(await repositoryStore.claimBatch(new Date(startedAt.getTime() + 4 * 60_000))).toBeNull()

    const ids = await pool.query<{ delivery_id: string; id: string }>(
      'select delivery_id, id from github_events where workspace_id = $1',
      [workspaceId],
    )
    const eventIds = Object.fromEntries(ids.rows.map((row) => [row.delivery_id, row.id]))

    const analyzer = {
      async analyze(input: GithubBatchInput): Promise<GithubContextAnalysis> {
        const current = input.events.filter((event) => event.role === 'current')
        if (input.object.objectType === 'issue') {
          return {
            model: 'fixture-model',
            rejected: 0,
            items: [{
              kind: 'action', title: '处理 Issue 指派', detail: 'Issue 已指派给你',
              sourceEventIds: [current[0].eventId], normalizedKey: 'issue-action',
            }],
          }
        }
        if (input.object.objectType === 'pull_request') {
          const review = current.find((event) => event.action === 'review_requested')
          const workflow = current.find((event) => event.eventType === 'workflow_run')
          return {
            model: 'fixture-model',
            rejected: 0,
            items: [
              {
                kind: 'action', title: 'Review 请求', detail: 'PR 请求你 Review',
                sourceEventIds: [review!.eventId], normalizedKey: 'pr-review',
              },
              {
                kind: 'action', title: 'CI 失败', detail: '你负责的 PR CI 失败',
                sourceEventIds: [workflow!.eventId], normalizedKey: 'pr-ci',
              },
            ],
          }
        }
        return {
          model: 'fixture-model',
          rejected: 0,
          items: [{
            kind: 'notice', title: 'Release 已发布', detail: '新版本已发布',
            sourceEventIds: [current[0].eventId], normalizedKey: 'release-notice',
          }],
        }
      },
    }
    const context = createGithubContextWorker({ repository: repositoryStore, analyzer, intervalMs: 15_000 })

    await context.runOnce()
    await context.runOnce()
    await context.runOnce()
    expect(await context.runOnce()).toBeUndefined()

    const insights = await repositoryStore.listInsights(20)
    expect(insights).toHaveLength(4)
    const reviewInsight = insights.find((insight) => insight.title === 'Review 请求')!
    const ciInsight = insights.find((insight) => insight.title === 'CI 失败')!
    const releaseInsight = insights.find((insight) => insight.title === 'Release 已发布')!
    expect(reviewInsight.kind).toBe('action')
    expect(ciInsight.kind).toBe('action')
    expect(releaseInsight.kind).toBe('notice')

    const reviewDetail = await repositoryStore.getInsight(reviewInsight.id)
    expect(reviewDetail?.sources.map((source) => source.eventId)).toEqual([eventIds['delivery-review']])
    const ciDetail = await repositoryStore.getInsight(ciInsight.id)
    expect(ciDetail?.sources.map((source) => source.eventId)).toEqual([eventIds['delivery-workflow']])
    const releaseDetail = await repositoryStore.getInsight(releaseInsight.id)
    expect(releaseDetail?.sources.map((source) => source.eventId)).toEqual([eventIds['delivery-release']])

    const before = await pool.query(
      `select (select count(*)::int from github_events where workspace_id = $1) as events,
              (select count(*)::int from github_insights where workspace_id = $1) as insights`,
      [workspaceId],
    )
    await ingest.runOnce()
    await context.runOnce()
    const after = await pool.query(
      `select (select count(*)::int from github_events where workspace_id = $1) as events,
              (select count(*)::int from github_insights where workspace_id = $1) as insights`,
      [workspaceId],
    )
    expect(after.rows[0]).toEqual(before.rows[0])
  })
})
