// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createWebFetcher } from './fetch-web'

const publicPolicy = { assertPublicHttpUrl: vi.fn(async (url: string) => url) }

describe('fetchWeb', () => {
  it('fetches bounded HTML with a webpage accept header', async () => {
    const request = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('accept')).toContain('text/html')
      return new Response('<html>News</html>', { status: 200, headers: { 'content-type': 'text/html', etag: 'v1' } })
    })
    const fetchWeb = createWebFetcher({ request, urlPolicy: publicPolicy, timeoutMs: 1000, maxBytes: 100 })

    await expect(fetchWeb('https://public.test/news')).resolves.toMatchObject({
      url: 'https://public.test/news', body: '<html>News</html>', contentType: 'text/html', etag: 'v1',
    })
  })

  it('validates each redirect before requesting it', async () => {
    const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'http://private.test/' } }))
    const urlPolicy = { assertPublicHttpUrl: vi.fn(async (url: string) => {
      if (url.includes('private.test')) throw Object.assign(new Error('private'), { code: 'PRIVATE_NETWORK_URL' })
      return url
    }) }
    const fetchWeb = createWebFetcher({ request, urlPolicy, timeoutMs: 1000, maxBytes: 100 })

    await expect(fetchWeb('https://public.test')).rejects.toMatchObject({ code: 'PRIVATE_NETWORK_URL' })
    expect(urlPolicy.assertPublicHttpUrl).toHaveBeenCalledTimes(2)
  })

  it('reports restricted upstream access without a generic fetch failure', async () => {
    const fetchWeb = createWebFetcher({ request: vi.fn(async () => new Response('Denied', { status: 403 })), urlPolicy: publicPolicy, timeoutMs: 1000, maxBytes: 100 })
    await expect(fetchWeb('https://public.test')).rejects.toMatchObject({ code: 'ACCESS_RESTRICTED', statusCode: 424 })
  })

  it('reports timeouts and oversized pages explicitly', async () => {
    const timeout = createWebFetcher({ request: vi.fn(async () => { throw new DOMException('timed out', 'TimeoutError') }), urlPolicy: publicPolicy, timeoutMs: 1, maxBytes: 100 })
    await expect(timeout('https://public.test')).rejects.toMatchObject({ code: 'FETCH_TIMEOUT', statusCode: 503 })

    const oversized = createWebFetcher({ request: vi.fn(async () => new Response('x'.repeat(101))), urlPolicy: publicPolicy, timeoutMs: 1000, maxBytes: 100 })
    await expect(oversized('https://public.test')).rejects.toMatchObject({ code: 'UNSUPPORTED_CONTENT', statusCode: 413 })
  })
})
