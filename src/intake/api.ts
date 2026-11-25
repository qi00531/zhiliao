import type { IntakeInitialMode, IntakeResult } from './types'

type Fetcher = typeof fetch

export class IntakeApiError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
    this.name = 'IntakeApiError'
  }
}

async function readResponse(response: Response): Promise<IntakeResult> {
  const body = await response.json().catch(() => ({})) as IntakeResult & { error?: { code?: string; message?: string } }
  if (!response.ok) throw new IntakeApiError(body.error?.code ?? 'REQUEST_FAILED', body.error?.message ?? '暂时无法接入')
  return body
}

export function createIntakeApi(request?: Fetcher) {
  const send: Fetcher = (...args) => (request ?? fetch)(...args)
  return {
    async submit(value: string, initialMode: IntakeInitialMode) {
      return readResponse(await send('/api/intake', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ value, initialMode }),
      }))
    },
    async upload(file: File) {
      const form = new FormData()
      form.append('file', file)
      const isChatgpt = /^(?:conversations(?:[-_]\d+)?\.json|.+\.zip)$/i.test(file.name)
      return readResponse(await send(isChatgpt ? '/api/intake/chatgpt' : '/api/intake/file', { method: 'POST', body: form }))
    },
  }
}

export const intakeApi = createIntakeApi()
