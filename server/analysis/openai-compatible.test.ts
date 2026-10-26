// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createOpenAiCompatibleAnalyzer } from './openai-compatible'

const config = { baseUrl: 'https://api.example.com/v1', apiKey: 'secret-key', model: 'test-model', timeoutMs: 50 }
const input = { snapshotId: 'snapshot-1', title: '变化检测', contentText: '正文说明去重与证据保留方法。' }
const valid = {
  summary: '内容说明了信息变化检测的稳定做法。', categories: ['信息管理'], reusable: true,
  topicSuggestion: '信息变化检测', relationReason: '补充了去重与证据保留方法', evidenceRefs: [{ start: 0, end: 12 }],
}
const response = (value: unknown, status = 200) => new Response(status === 200
  ? JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) } }] })
  : 'failure', { status, headers: { 'content-type': 'application/json' } })

describe('unified OpenAI-compatible analyzer', () => {
  it('accepts a concise grounded suggestion', async () => {
    const request = vi.fn(async () => response(valid))
    const analyzer = createOpenAiCompatibleAnalyzer(config, request)

    await expect(analyzer.analyze(input)).resolves.toEqual({ ...valid, model: 'test-model' })
    expect(request).toHaveBeenCalledWith('https://api.example.com/v1/chat/completions', expect.objectContaining({
      headers: expect.objectContaining({ authorization: 'Bearer secret-key' }),
    }))
  })

  it.each([
    { summary: 'x'.repeat(121) },
    { categories: Array.from({ length: 4 }, (_, index) => String(index)) },
    { evidenceRefs: [{ start: -1, end: 4 }] },
    { evidenceRefs: [{ start: 0, end: input.contentText.length + 1 }] },
  ])('rejects invalid or attention-heavy output', async (invalid) => {
    const analyzer = createOpenAiCompatibleAnalyzer(config, async () => response({ ...valid, ...invalid }))
    await expect(analyzer.analyze(input)).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT', retryable: true })
  })

  it.each([
    [401, 'AI_AUTH_FAILED', false],
    [429, 'AI_RATE_LIMITED', true],
    [500, 'AI_UPSTREAM_FAILED', true],
  ])('maps HTTP %s to a safe error', async (status, code, retryable) => {
    const analyzer = createOpenAiCompatibleAnalyzer(config, async () => response({}, status))
    await expect(analyzer.analyze(input)).rejects.toMatchObject({ code, retryable })
    await expect(analyzer.analyze(input)).rejects.not.toThrow('secret-key')
  })
})
