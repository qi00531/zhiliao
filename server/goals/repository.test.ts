// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { GoalRepository } from './repository'

describe('GoalRepository.listActiveGoalTitles', () => {
  it('scopes active goals to the repository workspace', async () => {
    const query = vi.fn(async () => ({ rows: [{ id: 'g1', title: '完成知了 MVP' }] }))
    const repository = new GoalRepository({ query } as never, 'workspace-a')
    await expect(repository.listActiveGoalTitles()).resolves.toEqual([{ id: 'g1', title: '完成知了 MVP' }])
    expect(query).toHaveBeenCalledWith(expect.stringContaining("workspace_id=$1 and status='active'"), ['workspace-a'])
  })
})
