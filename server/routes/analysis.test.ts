// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app'

function base() {
  return {
    service: { connectFeed: vi.fn(), refreshSource: vi.fn() },
    repository: {
      listSources: vi.fn(async () => []), listVisibleItems: vi.fn(async () => []),
      getItemWithEvidence: vi.fn(async () => null), updateSourceSettings: vi.fn(), checkHealth: vi.fn(async () => true),
    },
  }
}

describe('snapshot analysis routes', () => {
  it('returns a snapshot analysis status', async () => {
    const getSnapshotAnalysis = vi.fn(async () => ({ snapshotId: 'snapshot-1', status: 'pending', analysis: null }))
    const app = buildApp({ ...base(), analysis: { getSnapshotAnalysis, requeueSnapshot: vi.fn() }, startWorker: false })

    const response = await app.inject({ method: 'GET', url: '/api/analysis/snapshot-1' })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ snapshotId: 'snapshot-1', status: 'pending', analysis: null })
    await app.close()
  })

  it('requeues an analyzable snapshot', async () => {
    const requeueSnapshot = vi.fn(async () => true)
    const app = buildApp({ ...base(), analysis: { getSnapshotAnalysis: vi.fn(), requeueSnapshot }, startWorker: false })

    expect((await app.inject({ method: 'POST', url: '/api/analysis/snapshot-1/retry' })).statusCode).toBe(202)
    expect(requeueSnapshot).toHaveBeenCalledWith('snapshot-1')
    await app.close()
  })

  it('returns 404 for an unknown snapshot', async () => {
    const app = buildApp({ ...base(), analysis: { getSnapshotAnalysis: vi.fn(async () => null), requeueSnapshot: vi.fn(async () => false) }, startWorker: false })
    expect((await app.inject({ method: 'GET', url: '/api/analysis/missing' })).statusCode).toBe(404)
    expect((await app.inject({ method: 'POST', url: '/api/analysis/missing/retry' })).statusCode).toBe(404)
    await app.close()
  })
})
