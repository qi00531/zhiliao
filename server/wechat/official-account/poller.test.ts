// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createOfficialAccountPoller } from './poller'

describe('createOfficialAccountPoller', () => {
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
})
