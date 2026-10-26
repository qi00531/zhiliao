// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app'
import { IntakeError } from '../intake/types'
import type { IntakeRouteDependencies } from './intake'

function base(intake: IntakeRouteDependencies) {
  return {
    service: { connectFeed: vi.fn(), refreshSource: vi.fn() },
    repository: {
      listSources: vi.fn(async () => []), listVisibleItems: vi.fn(async () => []),
      getItemWithEvidence: vi.fn(async () => null), updateSourceSettings: vi.fn(), checkHealth: vi.fn(async () => true),
    },
    intake,
  }
}

function multipartFile(name: string, contentType: string, content: string) {
  const boundary = 'intake-test-boundary'
  const body = Buffer.from([
    `--${boundary}`,
    `Content-Disposition: form-data; name="file"; filename="${name}"`,
    `Content-Type: ${contentType}`,
    '', content, `--${boundary}--`, '',
  ].join('\r\n'))
  return { body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

describe('intake routes', () => {
  it('accepts text or URL input through one endpoint', async () => {
    const intake = {
      intakeText: vi.fn(async () => ({ id: 'snapshot-1', kind: 'text' as const, status: 'saved' as const, title: '结论', message: '已保存文字', analysisStatus: 'pending' as const })),
      intakeFile: vi.fn(async () => ({ id: 'unused', kind: 'file' as const, status: 'saved' as const, title: '', message: '' })),
    }
    const app = buildApp({ ...base(intake), startWorker: false })
    const response = await app.inject({ method: 'POST', url: '/api/intake', payload: { value: '结论', initialMode: 'from-now' } })
    expect(response.statusCode).toBe(201)
    expect(response.json()).toMatchObject({ kind: 'text', status: 'saved', analysisStatus: 'pending' })
    expect(intake.intakeText).toHaveBeenCalledWith('结论', 'from-now')
    await app.close()
  })

  it('maps restricted websites to an explicit non-502 response', async () => {
    const intake = {
      intakeText: vi.fn(async () => { throw new IntakeError('ACCESS_RESTRICTED', '该网站限制直接读取', 424) }),
      intakeFile: vi.fn(async () => ({ id: 'unused', kind: 'file' as const, status: 'saved' as const, title: '', message: '' })),
    }
    const app = buildApp({ ...base(intake), startWorker: false })
    const response = await app.inject({ method: 'POST', url: '/api/intake', payload: { value: 'https://www.reuters.com/' } })
    expect(response.statusCode).toBe(424)
    expect(response.json()).toEqual({ error: { code: 'ACCESS_RESTRICTED', message: '该网站限制直接读取' } })
    await app.close()
  })

  it('rejects malformed requests before calling the service', async () => {
    const intake = {
      intakeText: vi.fn(async () => ({ id: 'unused', kind: 'text' as const, status: 'saved' as const, title: '', message: '' })),
      intakeFile: vi.fn(async () => ({ id: 'unused', kind: 'file' as const, status: 'saved' as const, title: '', message: '' })),
    }
    const app = buildApp({ ...base(intake), startWorker: false })
    const response = await app.inject({ method: 'POST', url: '/api/intake', payload: { value: '' } })
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { code: 'INVALID_REQUEST' } })
    expect(intake.intakeText).not.toHaveBeenCalled()
    await app.close()
  })

  it('streams one supported file to the intake service', async () => {
    const intake = {
      intakeText: vi.fn(async () => ({ id: 'unused', kind: 'text' as const, status: 'saved' as const, title: '', message: '' })),
      intakeFile: vi.fn(async () => ({ id: 'snapshot-1', kind: 'file' as const, status: 'saved' as const, title: 'brief.pdf', message: '已保存文件', analysisStatus: 'waiting_for_parser' as const })),
    }
    const app = buildApp({ ...base(intake), startWorker: false })
    const multipart = multipartFile('brief.pdf', 'application/pdf', 'pdf body')
    const response = await app.inject({ method: 'POST', url: '/api/intake/file', payload: multipart.body, headers: multipart.headers })
    expect(response.statusCode).toBe(201)
    expect(response.json()).toMatchObject({ analysisStatus: 'waiting_for_parser' })
    expect(intake.intakeFile).toHaveBeenCalledWith(expect.objectContaining({ name: 'brief.pdf', mimeType: 'application/pdf', bytes: Buffer.from('pdf body') }))
    await app.close()
  })
})
