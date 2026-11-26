// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { buildApp } from './app'

function dependencies(githubIngestWorker: { start(): void; stop(): void }, startWorker = true) {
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
  }
}

describe('app lifecycle', () => {
  it('starts and stops the injected GitHub ingest worker', async () => {
    const worker = { start: vi.fn(), stop: vi.fn() }
    const app = buildApp(dependencies(worker))

    await app.ready()
    expect(worker.start).toHaveBeenCalledTimes(1)

    await app.close()
    expect(worker.stop).toHaveBeenCalledTimes(1)
  })

  it('does not start workers when startWorker is false', async () => {
    const worker = { start: vi.fn(), stop: vi.fn() }
    const app = buildApp(dependencies(worker, false))

    await app.ready()
    expect(worker.start).not.toHaveBeenCalled()

    await app.close()
    expect(worker.stop).not.toHaveBeenCalled()
  })
})
