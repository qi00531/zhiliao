import { describe, expect, it, vi } from 'vitest'
import { createIntakeApi, IntakeApiError } from './api'

describe('intake API client', () => {
  it('submits text or URL with the selected import range', async () => {
    const request = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ id: '1', kind: 'text', status: 'saved', title: '结论', message: '已保存文字' }), { status: 201 }))
    const api = createIntakeApi(request)
    await api.submit('结论', 'from-now')
    expect(request).toHaveBeenCalledWith('/api/intake', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ value: '结论', initialMode: 'from-now' }),
    }))
  })

  it('uploads files as FormData without forcing a content type', async () => {
    const request = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ id: '1', kind: 'file', status: 'saved', title: 'brief.pdf', message: '已保存文件' }), { status: 201 }))
    const api = createIntakeApi(request)
    await api.upload(new File(['pdf'], 'brief.pdf', { type: 'application/pdf' }))
    const init = request.mock.calls[0][1]
    expect(init?.body).toBeInstanceOf(FormData)
    expect(new Headers(init?.headers).has('content-type')).toBe(false)
  })

  it('preserves concise structured errors', async () => {
    const api = createIntakeApi(async () => new Response(JSON.stringify({ error: { code: 'ACCESS_RESTRICTED', message: '该网站限制直接读取' } }), { status: 424 }))
    await expect(api.submit('https://www.reuters.com/', 'latest-20')).rejects.toEqual(new IntakeApiError('ACCESS_RESTRICTED', '该网站限制直接读取'))
  })
})
