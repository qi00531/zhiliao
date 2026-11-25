// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPool } from '../db/pool'
import { migrate } from '../db/migrate'
import { FollowingRepository } from './repository'

const databaseUrl = process.env.TEST_DATABASE_URL
const describeDatabase = databaseUrl ? describe : describe.skip

describeDatabase('followed creator baseline', () => {
  const pool = databaseUrl ? createPool(databaseUrl) : null
  const workspace = `following-${randomUUID()}`
  const repository = pool ? new FollowingRepository(pool, workspace) : null
  const account = { creatorId: 'author-1', creatorName: '作者', profileUrl: 'https://www.xiaohongshu.com/user/profile/author-1' }
  const item = (id: string) => ({ platformItemId: id, title: `作品 ${id}`, sourceUrl: `https://www.xiaohongshu.com/explore/${id}` })

  beforeAll(async () => { await migrate(pool!) })
  afterAll(async () => {
    await pool!.query('delete from following_sync_state where workspace_id=$1', [workspace])
    await pool!.query('delete from followed_creators where workspace_id=$1', [workspace])
    await pool!.query('delete from collection_items where workspace_id=$1', [workspace])
    await pool!.end()
  })

  it('treats incomplete first sync as baseline and marks only later new IDs as updates', async () => {
    await repository!.ingestAccounts({ platform: 'xiaohongshu', accounts: [account], complete: false })
    expect((await pool!.query('select complete from following_sync_state where workspace_id=$1', [workspace])).rows[0].complete).toBe(false)
    await repository!.ingestAccounts({ platform: 'xiaohongshu', accounts: [], complete: true })
    expect((await pool!.query('select complete from following_sync_state where workspace_id=$1', [workspace])).rows[0].complete).toBe(true)
    const first = await repository!.ingestPosts({ platform: 'xiaohongshu', creatorId: account.creatorId, items: [item('old-1')], complete: false })
    expect(first).toMatchObject({ updates: 0, baselineComplete: false })
    const finish = await repository!.ingestPosts({ platform: 'xiaohongshu', creatorId: account.creatorId, items: [item('old-1'), item('old-2')], complete: true })
    expect(finish).toMatchObject({ updates: 0, baselineComplete: true })
    const next = await repository!.ingestPosts({ platform: 'xiaohongshu', creatorId: account.creatorId, items: [item('old-2'), item('new-1')], complete: false })
    expect(next.updates).toBe(1)
    expect((await repository!.ingestPosts({ platform: 'xiaohongshu', creatorId: account.creatorId, items: [item('new-1')], complete: false })).updates).toBe(0)
    expect((await repository!.listUpdates()).map((post) => post.platform_item_id)).toEqual(['new-1'])
  })
})
