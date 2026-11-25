// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createIntakeService } from './service'
import { IntakeError } from './types'

function dependencies() {
  return {
    repository: { saveSnapshot: vi.fn(async () => ({ sourceId: 'stored-source', documentId: 'document-1', snapshotId: 'snapshot-1', created: true })) },
    fetchWeb: vi.fn(),
    connectFeed: vi.fn(async (url: string) => ({ id: 'feed-source', title: url.includes('discovered') ? 'Discovered Feed' : 'Direct Feed' })),
  }
}

describe('unified intake service', () => {
  it('stores plain text without a network request', async () => {
    const deps = dependencies()
    const service = createIntakeService(deps)
    await expect(service.intakeText('会议结论：下周发布', 'latest-20')).resolves.toMatchObject({ kind: 'text', status: 'saved', id: 'snapshot-1' })
    expect(deps.fetchWeb).not.toHaveBeenCalled()
    expect(deps.repository.saveSnapshot).toHaveBeenCalledWith(expect.objectContaining({ kind: 'text', contentText: '会议结论：下周发布' }))
  })

  it('delegates a direct Feed URL to the existing RSS service', async () => {
    const deps = dependencies()
    deps.fetchWeb.mockResolvedValue({ url: 'https://example.com/feed.xml', body: '<rss><channel><title>News</title></channel></rss>', contentType: 'application/rss+xml' })
    const service = createIntakeService(deps)
    await expect(service.intakeText('https://example.com/feed.xml', 'from-now')).resolves.toMatchObject({ kind: 'feed', status: 'connected', sourceId: 'feed-source' })
    expect(deps.connectFeed).toHaveBeenCalledWith('https://example.com/feed.xml', 'from-now')
  })

  it('does not reinterpret a Feed connection failure as a webpage', async () => {
    const deps = dependencies()
    deps.fetchWeb.mockResolvedValue({ url: 'https://example.com/feed.xml', body: '<rss><channel><title>News</title></channel></rss>', contentType: 'application/rss+xml' })
    deps.connectFeed.mockRejectedValue(new IntakeError('UPSTREAM_REJECTED', 'Feed 暂时无法接入', 503))
    const service = createIntakeService(deps)

    await expect(service.intakeText('https://example.com/feed.xml', 'latest-20')).rejects.toMatchObject({ code: 'UPSTREAM_REJECTED' })
    expect(deps.repository.saveSnapshot).not.toHaveBeenCalled()
  })

  it('discovers an alternate Feed from HTML before saving a webpage', async () => {
    const deps = dependencies()
    deps.fetchWeb.mockResolvedValue({
      url: 'https://example.com/', contentType: 'text/html',
      body: '<html><head><title>Site</title><link rel="alternate" type="application/rss+xml" href="/discovered.xml"></head></html>',
    })
    const service = createIntakeService(deps)
    await service.intakeText('https://example.com/', 'latest-20')
    expect(deps.connectFeed).toHaveBeenCalledWith('https://example.com/discovered.xml', 'latest-20')
    expect(deps.repository.saveSnapshot).not.toHaveBeenCalled()
  })

  it('stores a readable ordinary webpage once without claiming monitoring', async () => {
    const deps = dependencies()
    deps.fetchWeb.mockResolvedValue({
      url: 'https://example.com/article', contentType: 'text/html',
      body: '<html><head><title>Example article</title><style>x</style></head><body><script>x</script><main>Useful update</main></body></html>',
    })
    const service = createIntakeService(deps)
    await expect(service.intakeText('https://example.com/article', 'latest-20')).resolves.toMatchObject({ kind: 'webpage', status: 'saved', message: '已保存网页快照' })
    expect(deps.repository.saveSnapshot).toHaveBeenCalledWith(expect.objectContaining({ title: 'Example article', contentText: expect.stringContaining('Useful update') }))
  })

  it('preserves a restricted-access error for the API boundary', async () => {
    const deps = dependencies()
    deps.fetchWeb.mockRejectedValue(new IntakeError('ACCESS_RESTRICTED', '该网站限制直接读取', 424))
    const service = createIntakeService(deps)
    await expect(service.intakeText('https://www.reuters.com/', 'latest-20')).rejects.toMatchObject({ code: 'ACCESS_RESTRICTED', message: '该网站限制直接读取' })
  })

  it('stores extracted document text with the immutable file snapshot', async () => {
    const deps = dependencies()
    const service = createIntakeService(deps)
    await expect(service.intakeFile({ name: 'brief.txt', mimeType: 'text/plain', bytes: Buffer.from('可复用的经验') })).resolves.toMatchObject({ kind: 'file', status: 'saved', analysisStatus: 'pending' })
    expect(deps.repository.saveSnapshot).toHaveBeenCalledWith(expect.objectContaining({ title: 'brief.txt', contentText: '可复用的经验', contentBytes: Buffer.from('可复用的经验') }))
  })

  it('rejects an unreadable PDF instead of claiming it was analyzed', async () => {
    const deps = dependencies()
    const service = createIntakeService(deps)
    await expect(service.intakeFile({ name: 'broken.pdf', mimeType: 'application/pdf', bytes: Buffer.from('pdf') })).rejects.toMatchObject({ code: 'DOCUMENT_PARSE_FAILED' })
    expect(deps.repository.saveSnapshot).not.toHaveBeenCalled()
  })
})
