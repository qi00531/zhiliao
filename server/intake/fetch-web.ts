import { FeedFetchError, readBounded } from '../rss/fetch-feed'
import { assertPublicHttpUrl } from '../rss/url-policy'
import { IntakeError } from './types'

type UrlPolicy = { assertPublicHttpUrl(url: string): Promise<string> }
type FetchRequest = (input: string, init?: RequestInit) => Promise<Response>

interface WebFetcherOptions {
  request?: FetchRequest
  urlPolicy?: UrlPolicy
  timeoutMs: number
  maxBytes: number
}

function upstreamError(status: number) {
  if (status === 401 || status === 403) return new IntakeError('ACCESS_RESTRICTED', '该网站限制直接读取', 424)
  if (status === 429) return new IntakeError('UPSTREAM_REJECTED', '该网站暂时限制读取', 424)
  return new IntakeError('UPSTREAM_REJECTED', '该网站暂时无法读取', status >= 500 ? 503 : 424)
}

export function createWebFetcher(options: WebFetcherOptions) {
  const request = options.request ?? fetch
  const urlPolicy = options.urlPolicy ?? { assertPublicHttpUrl }

  return async function fetchWeb(input: string) {
    let url = await urlPolicy.assertPublicHttpUrl(input)
    for (let redirects = 0; redirects <= 5; redirects += 1) {
      let response: Response
      try {
        response = await request(url, {
          redirect: 'manual',
          signal: AbortSignal.timeout(options.timeoutMs),
          headers: { accept: 'text/html, application/xhtml+xml, application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/plain;q=0.8' },
        })
      } catch (error) {
        if (error instanceof DOMException && error.name === 'TimeoutError') throw new IntakeError('FETCH_TIMEOUT', '读取超时，请稍后重试', 503)
        throw new IntakeError('UPSTREAM_REJECTED', '该网站暂时无法读取', 503)
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        if (!location) throw new IntakeError('UPSTREAM_REJECTED', '网页重定向无效', 424)
        if (redirects === 5) throw new IntakeError('UPSTREAM_REJECTED', '网页重定向次数过多', 424)
        url = await urlPolicy.assertPublicHttpUrl(new URL(location, url).toString())
        continue
      }
      if (!response.ok) throw upstreamError(response.status)

      let body: string
      try {
        body = await readBounded(response, options.maxBytes)
      } catch (error) {
        if (error instanceof FeedFetchError && error.code === 'FEED_TOO_LARGE') {
          throw new IntakeError('UNSUPPORTED_CONTENT', '网页内容过大', 413)
        }
        throw error
      }
      return {
        url,
        body,
        status: response.status,
        contentType: response.headers.get('content-type') ?? '',
        etag: response.headers.get('etag'),
        lastModified: response.headers.get('last-modified'),
      }
    }
    throw new IntakeError('UPSTREAM_REJECTED', '网页重定向次数过多', 424)
  }
}
