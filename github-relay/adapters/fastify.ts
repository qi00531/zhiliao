import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { RelayHandler, RelayRequest } from '../types.js'

const MAX_REQUEST_BYTES = 10 * 1024 * 1024
const DEFAULT_PREFIX = '/api/github'

type RawRequest = FastifyRequest & { relayRawBody?: Buffer }

function normalizeHeaders(headers: FastifyRequest['headers']): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue
    result[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value)
  }
  return result
}

function captureRawBody(request: FastifyRequest, body: Buffer, done: (error: Error | null, value?: Buffer) => void) {
  ;(request as RawRequest).relayRawBody = body
  done(null, body)
}

export async function registerGithubRelayFastify(
  app: FastifyInstance,
  options: { core: RelayHandler; prefix?: string },
): Promise<void> {
  const prefix = options.prefix ?? DEFAULT_PREFIX

  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, body, done) => {
    captureRawBody(request, body as Buffer, done)
  })
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (request, body, done) => {
    captureRawBody(request, body as Buffer, done)
  })

  app.all('/*', async (request, reply) => {
    const rawBody = (request as RawRequest).relayRawBody ?? Buffer.alloc(0)
    if (rawBody.length > MAX_REQUEST_BYTES) {
      return reply.status(413).send({ error: { code: 'LIMIT_EXCEEDED' } })
    }

    const url = new URL(request.raw.url ?? request.url, 'http://relay.local')
    let path = url.pathname
    if (path.startsWith(prefix)) path = path.slice(prefix.length) || '/'

    const relayRequest: RelayRequest = {
      method: request.method.toUpperCase(),
      path,
      headers: normalizeHeaders(request.headers),
      rawBody: new Uint8Array(rawBody),
      query: url.searchParams,
    }

    const response = await options.core.handle(relayRequest)
    for (const [name, value] of Object.entries(response.headers ?? {})) reply.header(name, value)
    reply.status(response.status)
    return response.body === undefined ? reply.send() : reply.send(response.body)
  })
}
