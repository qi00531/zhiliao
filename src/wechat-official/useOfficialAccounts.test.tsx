import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useOfficialAccounts } from './useOfficialAccounts'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('useOfficialAccounts', () => {
  it('keeps the last success on transient failure and aborts on unmount', async () => {
    const signals: AbortSignal[] = []; let fail = false
    const load = vi.fn(async (signal?: AbortSignal) => {
      if (signal) signals.push(signal)
      if (fail) throw new Error('offline')
      return { status: 'connected' as const, selectedCount: 1, lastSuccessAt: null, frequency: 'immediate' as const }
    })
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => Response.json(String(input).endsWith('/accounts') ? { accounts: [] } : { insights: [] })))
    const { result, unmount } = renderHook(() => useOfficialAccounts({ load }))
    await waitFor(() => expect(result.current.status?.status).toBe('connected'))
    fail = true; await act(async () => { await result.current.refresh() })
    expect(result.current.status?.status).toBe('connected'); expect(result.current.error).toBe('公众号同步暂时不可用')
    unmount(); expect(signals.at(-1)?.aborted).toBe(true)
  })

  it('refreshes on focus', async () => {
    const load = vi.fn(async () => ({ status: 'connected' as const, selectedCount: 0, lastSuccessAt: null, frequency: 'immediate' as const }))
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => Response.json(String(input).endsWith('/accounts') ? { accounts: [] } : { insights: [] })))
    renderHook(() => useOfficialAccounts({ load }))
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1))
    window.dispatchEvent(new Event('focus'))
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })
})
