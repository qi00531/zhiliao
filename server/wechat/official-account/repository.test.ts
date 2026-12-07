// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { OfficialAccountRepository } from './repository'

describe('OfficialAccountRepository', () => {
  it('discovers accounts without auto-selecting them', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] })
    const repository = new OfficialAccountRepository({ query } as never, {} as never)
    await repository.upsertDiscoveredAccounts([{ accountId: 'gh_1', displayName: '账号一', hasMessageTable: true }])
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('on conflict (workspace_id,account_id) do update set display_name=excluded.display_name'),
      ['default', 'gh_1', '账号一'],
    )
    expect(String(query.mock.calls[0][0])).not.toContain('selected=true')
  })

  it('selects an account and establishes its baseline in one transaction', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
    const release = vi.fn()
    const pool = { connect: vi.fn(async () => ({ query, release })) }
    const repository = new OfficialAccountRepository(pool as never, {} as never)
    await repository.setSelected('gh_1', true, { receivedAtSeconds: 100, localId: 7 })
    expect(query.mock.calls[1][0]).toContain('baseline_time=$4,baseline_local_id=$5')
    expect(query.mock.calls[2][0]).toContain('wechat_official_sync_state')
    expect(query).toHaveBeenLastCalledWith('commit')
    expect(release).toHaveBeenCalled()
  })

  it('deselects without deleting articles or cursor history', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      .mockResolvedValueOnce({ rows: [] })
    const repository = new OfficialAccountRepository({ connect: vi.fn(async () => ({ query, release: vi.fn() })) } as never, {} as never)
    await repository.setSelected('gh_1', false, null)
    expect(query.mock.calls.some(([sql]) => /delete/i.test(String(sql)))).toBe(false)
    expect(query).toHaveBeenLastCalledWith('commit')
  })
})
