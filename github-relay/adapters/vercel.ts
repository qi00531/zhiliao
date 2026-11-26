import type { RelayHandler, RelayRequest, RelayResponse } from '../types'

const MAX_REQUEST_BYTES = 10 * 1024 * 1024
const DEFAULT_PREFIX = '/api/github'

export async function toRelayRequest(request: Request, prefix = DEFAULT_PREFIX): Promise<RelayRequest> {
  const url = new URL(request.url)
  const headers: Record<string, string | undefined> = {}
  request.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value
  })

  let path = url.pathname
  if (prefix && path.startsWith(prefix)) path = path.slice(prefix.length) || '/'

  return {
    method: request.method.toUpperCase(),
    path,
    headers,
    rawBody: new Uint8Array(await request.arrayBuffer()),
    query: url.searchParams,
  }
}

export function toWebResponse(response: RelayResponse): Response {
  const headers = new Headers(response.headers ?? {})
  const body = response.body === undefined
    ? null
    : typeof response.body === 'string'
      ? response.body
      : JSON.stringify(response.body)
  if (body !== null && !headers.has('content-type')) headers.set('content-type', 'application/json')
  return new Response(body, { status: response.status, headers })
}

export function createVercelAdapter(handler: RelayHandler, options: { prefix?: string } = {}) {
  return async function handle(request: Request): Promise<Response> {
    const relayRequest = await toRelayRequest(request, options.prefix)
    if (relayRequest.rawBody.length > MAX_REQUEST_BYTES) {
      return toWebResponse({
        status: 413,
        headers: { 'content-type': 'application/json' },
        body: { error: { code: 'LIMIT_EXCEEDED' } },
      })
    }
    return toWebResponse(await handler.handle(relayRequest))
  }
}
