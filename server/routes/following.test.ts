// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app'
import type { FollowingRepository } from '../following/repository'

const base = { service: { connectFeed: vi.fn(), refreshSource: vi.fn() }, repository: {
  listSources: vi.fn(async () => []), listVisibleItems: vi.fn(async () => []), getItemWithEvidence: vi.fn(async () => null),
  updateSourceSettings: vi.fn(), checkHealth: vi.fn(async () => true),
} }

describe('following ingestion routes', () => {
  it('requires a local key and preserves the explicit completeness flag', async () => {
    const ingestAccounts = vi.fn(async (batch) => ({ received: batch.accounts.length, created: 1, complete: batch.complete }))
    const following = { repository: { ingestAccounts, ingestPosts: vi.fn(), listCreators: vi.fn(), listUpdates: vi.fn() } as unknown as FollowingRepository, installationKey: 'local-key' }
    const app = buildApp({ ...base, following, startWorker: false })
    const payload = { platform: 'xiaohongshu', accounts: [{ creatorId: 'creator-1', creatorName: '作者', profileUrl: 'https://www.xiaohongshu.com/user/profile/creator-1' }], complete: false }
    expect((await app.inject({ method: 'POST', url: '/api/following/accounts', payload })).statusCode).toBe(401)
    const response = await app.inject({ method: 'POST', url: '/api/following/accounts', payload, headers: { 'x-zhiliao-key': 'local-key' } })
    expect(response.statusCode).toBe(202)
    expect(response.json()).toMatchObject({ complete: false, received: 1 })
    expect(ingestAccounts).toHaveBeenCalledWith(payload)
    await app.close()
  })

  it('returns only newly detected creator posts from the repository', async () => {
    const ingestPosts = vi.fn(async () => ({ received: 1, created: 1, updates: 1, baselineComplete: true }))
    const following = { repository: { ingestAccounts: vi.fn(), ingestPosts, listCreators: vi.fn(), listUpdates: vi.fn() } as unknown as FollowingRepository, installationKey: 'local-key' }
    const app = buildApp({ ...base, following, startWorker: false })
    const payload = { platform: 'xiaohongshu', creatorId: 'creator-1', complete: true,
      items: [{ platformItemId: 'note-2', title: '新作品', sourceUrl: 'https://www.xiaohongshu.com/explore/note-2' }] }
    const response = await app.inject({ method: 'POST', url: '/api/following/posts', payload, headers: { 'x-zhiliao-key': 'local-key' } })
    expect(response.statusCode).toBe(202)
    expect(response.json()).toMatchObject({ updates: 1 })
    expect(ingestPosts).toHaveBeenCalledWith(payload)
    await app.close()
  })
})
