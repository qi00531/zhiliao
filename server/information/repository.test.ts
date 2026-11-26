// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { InformationRepository, type SnapshotInput } from './repository'

const input: SnapshotInput = {
  kind: 'text', canonicalKey: 'sha256:abc', stableKey: 'body', title: '一条文字',
  mimeType: 'text/plain', contentText: '会议结论', contentBytes: null,
  contentSha256: 'abc', sourceUrl: null, locator: '全文', excerpt: '会议结论',
}

describe('InformationRepository', () => {
  it('returns the immutable snapshot and creates one pending job', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'source-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'document-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'snapshot-1', created: true }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
    const release = vi.fn()
    const repository = new InformationRepository({ connect: vi.fn(async () => ({ query, release })) } as never)

    await expect(repository.saveSnapshot(input)).resolves.toEqual({
      sourceId: 'source-1', documentId: 'document-1', snapshotId: 'snapshot-1', created: true,
    })
    expect(query.mock.calls[5]).toEqual([
      expect.stringContaining('insert into content_analysis_jobs'),
      ['default', 'snapshot-1'],
    ])
    expect(query).toHaveBeenLastCalledWith('commit')
  })

  it('marks a binary-only file as waiting for parser', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] })
    const repository = new InformationRepository({ query } as never)

    await repository.enqueueSnapshot('snapshot-2', false)

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("'waiting_for_parser'"),
      ['default', 'snapshot-2'],
    )
  })

  it('does not enqueue a duplicate immutable snapshot again', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'source-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'document-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'snapshot-1', created: false }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
    const repository = new InformationRepository({ connect: vi.fn(async () => ({ query, release: vi.fn() })) } as never)

    await repository.saveSnapshot(input)

    expect(query.mock.calls.some(([sql]) => String(sql).includes('insert into content_analysis_jobs'))).toBe(false)
  })

  it('can skip the generic analysis enqueue for prefixed snapshots', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: 'source-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'document-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'snapshot-1', created: true }] })
      .mockResolvedValueOnce({ rows: [] })
    const repository = new InformationRepository({} as never)

    await repository.saveSnapshotInTransaction(
      { query } as never,
      { ...input, kind: 'github', canonicalKey: 'github:456' },
      { enqueueAnalysis: false },
    )

    expect(query.mock.calls.some(([sql]) => String(sql).includes('insert into content_analysis_jobs'))).toBe(false)
  })
})
