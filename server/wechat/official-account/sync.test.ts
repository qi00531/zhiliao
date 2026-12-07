// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { syncOfficialAccountsOnce } from './sync'

function prepared() {
  return {
    contactDatabasePath: '/contact.db', bizDatabasePaths: ['/biz.db'],
    decryptMode: 'full' as const, walFrames: 5, walCommitted: 0, cleanup: vi.fn(async () => {}),
  }
}

describe('syncOfficialAccountsOnce', () => {
  it('discovers candidates but imports nothing before selection', async () => {
    const snapshot = prepared()
    const repository = {
      upsertDiscoveredAccounts: vi.fn(), getSelectedWithCursors: vi.fn(async () => []),
      ingestNotifications: vi.fn(), recordPoll: vi.fn(),
    }
    const result = await syncOfficialAccountsOnce({
      prepare: async () => snapshot, repository: repository as never,
      listAccounts: () => [{ accountId: 'a', displayName: 'A', hasMessageTable: true }],
      readNotifications: vi.fn() as never, latestCursors: vi.fn() as never,
    })
    expect(result.status).toBe('awaiting_selection')
    expect(repository.ingestNotifications).not.toHaveBeenCalled()
    expect(snapshot.cleanup).toHaveBeenCalled()
  })

  it('establishes a current baseline without importing history', async () => {
    const snapshot = prepared()
    const repository = {
      upsertDiscoveredAccounts: vi.fn(),
      getSelectedWithCursors: vi.fn(async () => [{ accountId: 'a', displayName: 'A', cursor: null }]),
      setSelected: vi.fn(), ingestNotifications: vi.fn(), recordPoll: vi.fn(),
    }
    await syncOfficialAccountsOnce({
      prepare: async () => snapshot, repository: repository as never, listAccounts: () => [],
      latestCursors: () => new Map([['a', { receivedAtSeconds: 100, localId: 7 }]]),
      readNotifications: vi.fn() as never,
    })
    expect(repository.setSelected).toHaveBeenCalledWith('a', true, { receivedAtSeconds: 100, localId: 7 })
    expect(repository.ingestNotifications).not.toHaveBeenCalled()
  })

  it('persists later notifications and always cleans up', async () => {
    const snapshot = prepared()
    const notification = { accountId: 'a', articles: [{ articleId: 'B:1:1' }] }
    const repository = {
      upsertDiscoveredAccounts: vi.fn(),
      getSelectedWithCursors: vi.fn(async () => [{ accountId: 'a', displayName: 'A', cursor: { receivedAtSeconds: 100, localId: 7 } }]),
      ingestNotifications: vi.fn(async () => ({ inserted: 1 })), recordPoll: vi.fn(),
    }
    const result = await syncOfficialAccountsOnce({
      prepare: async () => snapshot, repository: repository as never, listAccounts: () => [], latestCursors: vi.fn() as never,
      readNotifications: () => ({ notifications: [notification], nextCursors: new Map([['a', { receivedAtSeconds: 101, localId: 8 }]]), skipped: 0 }) as never,
    })
    expect(result).toMatchObject({ status: 'ingested', articlesIngested: 1 })
    expect(repository.ingestNotifications).toHaveBeenCalled()
    expect(snapshot.cleanup).toHaveBeenCalled()
  })

  it('cleans up and records failure when persistence fails', async () => {
    const snapshot = prepared()
    const repository = {
      upsertDiscoveredAccounts: vi.fn(),
      getSelectedWithCursors: vi.fn(async () => [{ accountId: 'a', displayName: 'A', cursor: { receivedAtSeconds: 1, localId: 1 } }]),
      ingestNotifications: vi.fn(async () => { throw new Error('db failed') }), recordPoll: vi.fn(),
    }
    await expect(syncOfficialAccountsOnce({
      prepare: async () => snapshot, repository: repository as never, listAccounts: () => [], latestCursors: vi.fn() as never,
      readNotifications: () => ({ notifications: [{}], nextCursors: new Map(), skipped: 0 }) as never,
    })).rejects.toThrow('db failed')
    expect(snapshot.cleanup).toHaveBeenCalled()
  })
})
