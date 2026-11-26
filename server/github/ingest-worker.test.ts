// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createGithubIngestWorker } from './ingest-worker'
import type { GithubRelayTask } from './relay-client'
import { GithubRelayError } from './relay-client'
import type { GithubControlEvent, NormalizedGithubEvent } from './types'

const issuePayload = {
  action: 'assigned',
  installation: { id: 123 },
  repository: { id: 456, full_name: 'octocat/test-repo' },
  issue: {
    id: 1001,
    number: 7,
    title: 'Fix the build',
    body: 'Details',
    html_url: 'https://github.com/octocat/test-repo/issues/7',
    user: { login: 'alice' },
    assignee: { login: 'me' },
    assignees: [{ login: 'me' }],
    updated_at: '2026-11-25T09:59:00.000Z',
  },
  sender: { login: 'alice' },
}

function task(overrides: Partial<GithubRelayTask> = {}): GithubRelayTask {
  return {
    taskId: '11111111-1111-4111-8111-111111111111',
    deliveryId: 'delivery-1',
    event: 'issues',
    action: 'assigned',
    installationId: '123',
    repositoryId: '456',
    occurredAt: '2026-11-25T10:00:00.000Z',
    leaseId: '22222222-2222-4222-8222-222222222222',
    leaseUntil: '2026-11-25T10:05:00.000Z',
    payload: issuePayload,
    ...overrides,
  }
}

function fakeRelay(tasks: GithubRelayTask[] = []) {
  return {
    lease: vi.fn(async () => tasks),
    ack: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
  }
}

function fakeRepository(overrides: {
  ingestEvent?: (event: NormalizedGithubEvent) => Promise<{ eventId: string; created: boolean; batchId: string | null }>
  applyControl?: (control: GithubControlEvent) => Promise<void>
} = {}) {
  return {
    ingestEvent: vi.fn(overrides.ingestEvent ?? (async () => ({ eventId: 'event-1', created: true, batchId: 'batch-1' }))),
    applyControl: vi.fn(overrides.applyControl ?? (async () => undefined)),
  }
}

const currentLogin = 'me'

describe('createGithubIngestWorker', () => {
  it('does nothing when the lease is empty', async () => {
    const relay = fakeRelay()
    const repository = fakeRepository()
    const worker = createGithubIngestWorker({ relay, repository, currentGithubLogin: currentLogin, intervalMs: 15_000 })

    await worker.runOnce()

    expect(relay.lease).toHaveBeenCalledWith(20)
    expect(relay.ack).not.toHaveBeenCalled()
    expect(relay.release).not.toHaveBeenCalled()
    expect(repository.ingestEvent).not.toHaveBeenCalled()
  })

  it('ingests every leased event before acknowledging it', async () => {
    const tasks = [
      task({ taskId: 'task-1', leaseId: 'lease-1', deliveryId: 'delivery-1' }),
      task({ taskId: 'task-2', leaseId: 'lease-2', deliveryId: 'delivery-2' }),
    ]
    const relay = fakeRelay(tasks)
    const order: string[] = []
    const repository = fakeRepository({
      async ingestEvent() {
        order.push('ingest')
        return { eventId: 'event-1', created: true, batchId: 'batch-1' }
      },
    })
    relay.ack.mockImplementation(async () => { order.push('ack') })
    const worker = createGithubIngestWorker({ relay, repository, currentGithubLogin: currentLogin, intervalMs: 15_000 })

    await worker.runOnce()

    expect(order).toEqual(['ingest', 'ack', 'ingest', 'ack'])
    expect(relay.ack).toHaveBeenNthCalledWith(1, 'task-1', 'lease-1')
    expect(relay.ack).toHaveBeenNthCalledWith(2, 'task-2', 'lease-2')
    expect(relay.release).not.toHaveBeenCalled()
  })

  it('releases a normalization failure as non-retryable without acknowledging', async () => {
    const relay = fakeRelay([task({ action: 'exploded', payload: { ...issuePayload, action: 'exploded' } })])
    const repository = fakeRepository()
    const worker = createGithubIngestWorker({ relay, repository, currentGithubLogin: currentLogin, intervalMs: 15_000 })

    await worker.runOnce()

    expect(repository.ingestEvent).not.toHaveBeenCalled()
    expect(relay.ack).not.toHaveBeenCalled()
    expect(relay.release).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      { code: 'UNSUPPORTED_ACTION', retryable: false },
    )
  })

  it('releases a local database failure as retryable without acknowledging', async () => {
    const relay = fakeRelay([task()])
    const repository = fakeRepository({
      async ingestEvent() {
        throw new Error('database unavailable')
      },
    })
    const worker = createGithubIngestWorker({ relay, repository, currentGithubLogin: currentLogin, intervalMs: 15_000 })

    await worker.runOnce()

    expect(relay.ack).not.toHaveBeenCalled()
    expect(relay.release).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      { code: 'LOCAL_DB_FAILED', retryable: true },
    )
  })

  it('acknowledges a duplicate local delivery safely', async () => {
    const relay = fakeRelay([task()])
    const repository = fakeRepository({
      async ingestEvent() {
        return { eventId: 'existing-event', created: false, batchId: 'batch-1' }
      },
    })
    const worker = createGithubIngestWorker({ relay, repository, currentGithubLogin: currentLogin, intervalMs: 15_000 })

    await worker.runOnce()

    expect(relay.ack).toHaveBeenCalledTimes(1)
    expect(relay.release).not.toHaveBeenCalled()
  })

  it('treats a relay lease timeout as transient and leaves local data untouched', async () => {
    const relay = fakeRelay()
    relay.lease.mockRejectedValueOnce(new GithubRelayError('GITHUB_RELAY_TIMEOUT', true))
    const repository = fakeRepository()
    const worker = createGithubIngestWorker({ relay, repository, currentGithubLogin: currentLogin, intervalMs: 15_000 })

    await expect(worker.runOnce()).resolves.toBeUndefined()
    expect(repository.ingestEvent).not.toHaveBeenCalled()
    expect(relay.ack).not.toHaveBeenCalled()
  })

  it('collapses overlapping runOnce calls into one lease', async () => {
    let releaseLease: ((tasks: GithubRelayTask[]) => void) | null = null
    const relay = fakeRelay()
    relay.lease.mockImplementationOnce(() => new Promise<GithubRelayTask[]>((resolve) => {
      releaseLease = resolve
    }))
    const repository = fakeRepository()
    const worker = createGithubIngestWorker({ relay, repository, currentGithubLogin: currentLogin, intervalMs: 15_000 })

    const first = worker.runOnce()
    const second = worker.runOnce()
    await second
    expect(relay.lease).toHaveBeenCalledTimes(1)
    releaseLease!([])
    await first
  })

  it('applies control events and acknowledges them', async () => {
    const relay = fakeRelay([task({
      event: 'installation',
      action: 'deleted',
      repositoryId: null,
      payload: { action: 'deleted', installation: { id: 123, account: { login: 'octocat', id: 42 } } },
    })])
    const repository = fakeRepository()
    const worker = createGithubIngestWorker({ relay, repository, currentGithubLogin: currentLogin, intervalMs: 15_000 })

    await worker.runOnce()

    expect(repository.applyControl).toHaveBeenCalledWith({
      kind: 'control',
      controlType: 'installation',
      action: 'deleted',
      installationId: '123',
      accountLogin: 'octocat',
      accountId: '42',
    })
    expect(repository.ingestEvent).not.toHaveBeenCalled()
    expect(relay.ack).toHaveBeenCalledTimes(1)
  })

  it('releases when acknowledgement fails after a local commit', async () => {
    const relay = fakeRelay([task()])
    relay.ack.mockRejectedValueOnce(new GithubRelayError('GITHUB_RELAY_TIMEOUT', true))
    const repository = fakeRepository()
    const worker = createGithubIngestWorker({ relay, repository, currentGithubLogin: currentLogin, intervalMs: 15_000 })

    await worker.runOnce()

    expect(repository.ingestEvent).toHaveBeenCalledTimes(1)
    expect(relay.release).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      { code: 'GITHUB_RELAY_TIMEOUT', retryable: true },
    )
  })

  it('does not crash when release itself fails', async () => {
    const relay = fakeRelay([task({ action: 'exploded', payload: { ...issuePayload, action: 'exploded' } })])
    relay.release.mockRejectedValueOnce(new Error('release unavailable'))
    const repository = fakeRepository()
    const worker = createGithubIngestWorker({ relay, repository, currentGithubLogin: currentLogin, intervalMs: 15_000 })

    await expect(worker.runOnce()).resolves.toBeUndefined()
  })
})
