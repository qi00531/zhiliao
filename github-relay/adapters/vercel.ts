import type { RelayHandler, RelayRequest, RelayResponse } from '../types.js'

const MAX_REQUEST_BYTES = 10 * 1024 * 1024
const DEFAULT_PREFIX = '/api/github'

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const output = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.length
  }
  return output
}

async function readRequestBody(request: Request): Promise<Uint8Array> {
  const candidate = request as unknown as {
    arrayBuffer?: () => Promise<ArrayBuffer>
    text?: () => Promise<string>
    body?: unknown
  }
  if (typeof candidate.arrayBuffer === 'function') {
    return new Uint8Array(await candidate.arrayBuffer())
  }

  const body = candidate.body
  if (body == null) return new Uint8Array()
  if (typeof body === 'string') return new TextEncoder().encode(body)
  if (body instanceof Uint8Array) return new Uint8Array(body)

  if (typeof (body as ReadableStream<Uint8Array>).getReader === 'function') {
    const reader = (body as ReadableStream<Uint8Array>).getReader()
    const chunks: Uint8Array[] = []
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) chunks.push(value)
    }
    return concatChunks(chunks)
  }

  if (typeof (body as AsyncIterable<Uint8Array | string>)[Symbol.asyncIterator] === 'function') {
    const chunks: Uint8Array[] = []
    for await (const chunk of body as AsyncIterable<Uint8Array | string>) {
      chunks.push(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : new Uint8Array(chunk))
    }
    return concatChunks(chunks)
  }

  if (typeof candidate.text === 'function') {
    return new TextEncoder().encode(await candidate.text())
  }
  throw new Error('UNSUPPORTED_REQUEST_BODY')
}

function normalizeHeaders(
  headers: Headers | Record<string, string | string[] | undefined>,
): Record<string, string | undefined> {
  const normalized: Record<string, string | undefined> = {}
  if (typeof (headers as Headers).forEach === 'function') {
    ;(headers as Headers).forEach((value, name) => {
      normalized[name.toLowerCase()] = value
    })
    return normalized
  }
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue
    normalized[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value)
  }
  return normalized
}

export async function toRelayRequest(
  request: Request,
  prefix = DEFAULT_PREFIX,
  pathQueryParam?: string,
): Promise<RelayRequest> {
  const url = new URL(request.url, 'https://relay.local')
  const headers = normalizeHeaders(
    request.headers as Headers | Record<string, string | string[] | undefined>,
  )

  let path = url.pathname
  const capturedPath = pathQueryParam ? url.searchParams.get(pathQueryParam) : null
  if (capturedPath !== null) {
    path = capturedPath.startsWith('/') ? capturedPath : `/${capturedPath}`
    if (pathQueryParam) url.searchParams.delete(pathQueryParam)
  } else if (prefix && path.startsWith(prefix)) {
    path = path.slice(prefix.length) || '/'
  }

  return {
    method: request.method.toUpperCase(),
    path,
    headers,
    rawBody: await readRequestBody(request),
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

export function createVercelAdapter(
  handler: RelayHandler,
  options: { prefix?: string; pathQueryParam?: string } = {},
) {
  return async function handle(request: Request): Promise<Response> {
    const relayRequest = await toRelayRequest(request, options.prefix, options.pathQueryParam)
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
