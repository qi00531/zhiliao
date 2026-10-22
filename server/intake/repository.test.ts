// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { IntakeRepository } from './repository'

describe('IntakeRepository', () => {
  it('persists a source, document, immutable snapshot, and evidence in one transaction', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'source-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'document-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'snapshot-1', created: true }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
    const release = vi.fn()
    const pool = { connect: vi.fn(async () => ({ query, release })) }
    const repository = new IntakeRepository(pool as never, 'workspace-1')

    await expect(repository.saveSnapshot({
      kind: 'text', canonicalKey: 'sha256:abc', stableKey: 'body', title: '一条文字',
      mimeType: 'text/plain', contentText: '会议结论', contentBytes: null,
      contentSha256: 'abc', sourceUrl: null, locator: '全文', excerpt: '会议结论',
    })).resolves.toEqual({ sourceId: 'source-1', documentId: 'document-1', snapshotId: 'snapshot-1', created: true })

    expect(query.mock.calls[1][0]).toContain('on conflict (workspace_id, canonical_key)')
    expect(query.mock.calls[3][0]).toContain('on conflict (document_id, content_sha256)')
    expect(query.mock.calls[4][0]).toContain("coalesce(source_url, '')")
    expect(query).toHaveBeenLastCalledWith('commit')
    expect(release).toHaveBeenCalledOnce()
  })

  it('rolls back and releases the client when persistence fails', async () => {
    const failure = new Error('database unavailable')
    const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(failure).mockResolvedValueOnce({ rows: [] })
    const release = vi.fn()
    const repository = new IntakeRepository({ connect: vi.fn(async () => ({ query, release })) } as never)

    await expect(repository.saveSnapshot({
      kind: 'webpage', canonicalKey: 'https://example.com/', stableKey: 'page', title: 'Example',
      mimeType: 'text/html', contentText: 'Example', contentBytes: null,
      contentSha256: 'abc', sourceUrl: 'https://example.com/', locator: '网页正文', excerpt: 'Example',
    })).rejects.toThrow('database unavailable')
    expect(query).toHaveBeenLastCalledWith('rollback')
    expect(release).toHaveBeenCalledOnce()
  })
})
