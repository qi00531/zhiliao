// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { createPool } from '../db/pool'
import { migrate } from '../db/migrate'
import { AnalysisRepository } from '../analysis/repository'
import { BoardRepository } from './repository'
import type { SourceRecord } from './sources'

it.runIf(process.env.TEST_DATABASE_URL)('keeps a single board record across replay, image refresh, content revision and restart', async () => {
  const pool = createPool(process.env.TEST_DATABASE_URL!)
  const workspace = randomUUID()
  const board = new BoardRepository(pool, workspace)
  const jobs = new AnalysisRepository(pool, workspace)
  const input: SourceRecord = { source: 'rss', sourceKey: 'feed', externalId: 'id:1', sourceLabel: '订阅',
    title: '标题', description: '导语', imageUrl: null, sourceUrl: 'https://example.org/item', publishedAt: '2026-12-21T00:00:00Z' }
  try {
    await migrate(pool)
    const first = await board.ingest(input)
    const updated = await board.ingest({ ...input, imageUrl: 'https://example.org/cover.jpg' })
    expect(updated.snapshotId).toBe(first.snapshotId)
    expect(updated.created).toBe(false)
    const job = await jobs.claimNext()
    expect(job?.purpose).toBe('board')
    expect(await jobs.claimNext()).toBeNull()
    await jobs.markCompleted(job!.jobId, { summary: '原摘要', categories: ['标签'], reusable: false, model: 'fixture',
      topicSuggestion: null, relationReason: '', evidenceRefs: [] })
    expect(await new BoardRepository(pool, workspace).list()).toMatchObject([{
      summary: '原摘要', tags: ['标签'], imageUrl: 'https://example.org/cover.jpg',
    }])
    expect(await new BoardRepository(pool, randomUUID()).list()).toEqual([])
    const revision = await board.ingest({ ...input, description: '新导语' })
    expect(revision.snapshotId).not.toBe(first.snapshotId)
    expect(await board.list()).toMatchObject([{ status: 'pending', summary: null, tags: [] }])
  } finally {
    await pool.query('delete from information_sources where workspace_id=$1', [workspace])
    await pool.end()
  }
})
