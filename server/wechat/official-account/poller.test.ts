// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOfficialAccountPoller } from './poller'

describe('createOfficialAccountPoller', () => {
  afterEach(() => vi.useRealTimers())
  it('never overlaps runs', async () => {
    let release!: () => void
    const run = vi.fn(() => new Promise<void>((resolve) => { release = resolve }))
    const poller = createOfficialAccountPoller({ run, intervalMs: 10_000 })
    const first = poller.runOnce(); const second = poller.runOnce()
    expect(run).toHaveBeenCalledTimes(1)
    release(); await Promise.all([first, second])
  })

  it('bounds the interval to the supported immediate range', () => {
    expect(() => createOfficialAccountPoller({ run: async () => {}, intervalMs: 9_999 })).toThrow()
    expect(() => createOfficialAccountPoller({ run: async () => {}, intervalMs: 30_001 })).toThrow()
  })

  it('keeps scheduling from completion until stopped', async () => {
    vi.useFakeTimers()
    const run = vi.fn(async () => {})
    const poller = createOfficialAccountPoller({ run, intervalMs: 10_000 })
    poller.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(run).toHaveBeenCalledTimes(2)
    poller.stop()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(run).toHaveBeenCalledTimes(2)
  })
})
