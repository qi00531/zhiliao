import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WechatOverview } from './api'
import { useWechatOverview } from './useWechatOverview'

const empty: WechatOverview = {
  status: 'connected',
  lastRun: null,
  analysis: null,
  insights: [],
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useWechatOverview', () => {
  it('loads the overview immediately', async () => {
    const load = vi.fn().mockResolvedValue(empty)
    const { result } = renderHook(() => useWechatOverview({ load }))

    expect(result.current).toMatchObject({ overview: null, loading: true, error: null })
    await waitFor(() => expect(result.current.overview).toEqual(empty))
    expect(result.current).toMatchObject({ loading: false, error: null })
  })

  it('reports an unavailable backend without inventing an empty overview', async () => {
    const load = vi.fn().mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() => useWechatOverview({ load }))

    await waitFor(() => expect(result.current.error).toBe('微信同步服务未连接'))
    expect(result.current.overview).toBeNull()
    expect(result.current.loading).toBe(false)
  })

  it('keeps the last successful overview when a later refresh fails', async () => {
    const load = vi.fn()
      .mockResolvedValueOnce(empty)
      .mockRejectedValueOnce(new Error('offline'))
    const { result } = renderHook(() => useWechatOverview({ load }))
    await waitFor(() => expect(result.current.overview).toEqual(empty))

    await act(async () => { await result.current.refresh() })

    expect(result.current.overview).toEqual(empty)
    expect(result.current.error).toBe('微信同步服务未连接')
  })

  it('refreshes on the configured interval while the page is visible', async () => {
    vi.useFakeTimers()
    const load = vi.fn().mockResolvedValue(empty)
    renderHook(() => useWechatOverview({ load, intervalMs: 7000 }))
    await act(async () => { await Promise.resolve() })
    expect(load).toHaveBeenCalledTimes(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(7000) })

    expect(load).toHaveBeenCalledTimes(2)
  })

  it('pauses the interval while hidden and refreshes when visible again', async () => {
    vi.useFakeTimers()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const load = vi.fn().mockResolvedValue(empty)
    renderHook(() => useWechatOverview({ load, intervalMs: 7000 }))
    await act(async () => { await Promise.resolve() })

    await act(async () => { await vi.advanceTimersByTimeAsync(14000) })
    expect(load).toHaveBeenCalledTimes(1)

    visibility.mockReturnValue('visible')
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve() })
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('aborts the active request when unmounted', () => {
    let signal: AbortSignal | undefined
    const load = vi.fn((value?: AbortSignal) => {
      signal = value
      return new Promise<WechatOverview>(() => {})
    })
    const { unmount } = renderHook(() => useWechatOverview({ load }))

    unmount()

    expect(signal?.aborted).toBe(true)
  })
})
