import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GithubInsight } from './api'
import { useGithubOverview } from './useGithubOverview'

const insight: GithubInsight = {
  id: 'g1', kind: 'action', title: '处理构建失败', detail: 'Issue 已指派给你',
  repository: 'octocat/test-repo', objectType: 'issue', objectId: '1001', number: 7,
  objectTitle: 'Fix the build', state: 'unread', sourceCount: 1, createdAt: '2026-11-25T10:00:00.000Z',
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useGithubOverview', () => {
  it('loads the overview immediately', async () => {
    const load = vi.fn().mockResolvedValue([insight])
    const { result } = renderHook(() => useGithubOverview({ load }))

    expect(result.current).toMatchObject({ insights: [], loading: true, error: null })
    await waitFor(() => expect(result.current.insights).toEqual([insight]))
    expect(result.current).toMatchObject({ loading: false, error: null })
  })

  it('reports an unavailable backend without inventing an empty overview', async () => {
    const load = vi.fn().mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() => useGithubOverview({ load }))

    await waitFor(() => expect(result.current.error).toBe('GitHub 服务未连接'))
    expect(result.current.insights).toEqual([])
    expect(result.current.loading).toBe(false)
  })

  it('keeps the last successful overview when a later refresh fails', async () => {
    const load = vi.fn()
      .mockResolvedValueOnce([insight])
      .mockRejectedValueOnce(new Error('offline'))
    const { result } = renderHook(() => useGithubOverview({ load }))
    await waitFor(() => expect(result.current.insights).toEqual([insight]))

    await act(async () => { await result.current.refresh() })

    expect(result.current.insights).toEqual([insight])
    expect(result.current.error).toBe('GitHub 服务未连接')
  })

  it('refreshes on the configured interval while the page is visible', async () => {
    vi.useFakeTimers()
    const load = vi.fn().mockResolvedValue([insight])
    renderHook(() => useGithubOverview({ load, intervalMs: 15_000 }))
    await act(async () => { await Promise.resolve() })
    expect(load).toHaveBeenCalledTimes(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })

    expect(load).toHaveBeenCalledTimes(2)
  })

  it('pauses the interval while hidden and refreshes when visible again', async () => {
    vi.useFakeTimers()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const load = vi.fn().mockResolvedValue([insight])
    renderHook(() => useGithubOverview({ load, intervalMs: 15_000 }))
    await act(async () => { await Promise.resolve() })

    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(load).toHaveBeenCalledTimes(1)

    visibility.mockReturnValue('visible')
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve() })
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('aborts the active request when unmounted', () => {
    let signal: AbortSignal | undefined
    const load = vi.fn((value?: AbortSignal) => {
      signal = value
      return new Promise<GithubInsight[]>(() => {})
    })
    const { unmount } = renderHook(() => useGithubOverview({ load }))

    unmount()

    expect(signal?.aborted).toBe(true)
  })
})
