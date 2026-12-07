// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { buildApp } from './app'

function dependencies(
  githubIngestWorker: { start(): void; stop(): void },
  githubContextWorker: { start(): void; stop(): void },
  wechatOfficialAccountWorker: { start(): void; stop(): void },
  startWorker = true,
) {
  return {
    repository: {
      claimDueSources: async () => [] as string[],
      checkHealth: async () => true,
    } as never,
    service: {
      refreshSource: async () => undefined,
    } as never,
    startWorker,
    githubIngestWorker,
    githubContextWorker,
    wechatOfficialAccountWorker,
  }
}

describe('app lifecycle', () => {
  it('starts and stops the injected GitHub workers', async () => {
    const ingest = { start: vi.fn(), stop: vi.fn() }
    const context = { start: vi.fn(), stop: vi.fn() }
    const official = { start: vi.fn(), stop: vi.fn() }
    const app = buildApp(dependencies(ingest, context, official))

    await app.ready()
    expect(ingest.start).toHaveBeenCalledTimes(1)
    expect(context.start).toHaveBeenCalledTimes(1)
    expect(official.start).toHaveBeenCalledTimes(1)

    await app.close()
    expect(ingest.stop).toHaveBeenCalledTimes(1)
    expect(context.stop).toHaveBeenCalledTimes(1)
    expect(official.stop).toHaveBeenCalledTimes(1)
  })

  it('does not start workers when startWorker is false', async () => {
    const ingest = { start: vi.fn(), stop: vi.fn() }
    const context = { start: vi.fn(), stop: vi.fn() }
    const official = { start: vi.fn(), stop: vi.fn() }
    const app = buildApp(dependencies(ingest, context, official, false))

    await app.ready()
    expect(ingest.start).not.toHaveBeenCalled()
    expect(context.start).not.toHaveBeenCalled()
    expect(official.start).not.toHaveBeenCalled()

    await app.close()
    expect(ingest.stop).not.toHaveBeenCalled()
    expect(context.stop).not.toHaveBeenCalled()
    expect(official.stop).not.toHaveBeenCalled()
  })
})
