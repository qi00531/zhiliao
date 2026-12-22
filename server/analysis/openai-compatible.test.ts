// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createOpenAiCompatibleAnalyzer } from './openai-compatible'

const config = { baseUrl: 'https://api.example.com/v1', apiKey: 'secret-key', model: 'test-model', timeoutMs: 50 }
const input = { snapshotId: 'snapshot-1', title: '变化检测', contentText: '正文说明去重与证据保留方法。' }
const valid = {
  summary: '内容说明了信息变化检测的稳定做法。', keyPoints: ['保留正文哈希识别变化', '来源证据单独保存'], categories: ['信息管理'], reusable: true,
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

  it('shortens an overlong topic name without dropping grounded points', async () => {
    const analyzer = createOpenAiCompatibleAnalyzer(config, async () => response({ ...valid, topicSuggestion: '稳定正文与证据保留方法'.repeat(5) }))
    const result = await analyzer.analyze(input)
    expect(result.keyPoints).toEqual(valid.keyPoints)
    expect(result.topicSuggestion?.length).toBe(40)
  })

  it('accepts one grounded evidence range for each major point', async () => {
    const analyzer = createOpenAiCompatibleAnalyzer(config, async () => response({ ...valid, evidenceRefs: Array.from({ length: 8 }, () => ({ start: 0, end: 4 })) }))
    expect((await analyzer.analyze(input)).evidenceRefs).toHaveLength(8)
  })

  it('extracts only points for an existing analysis', async () => {
    const request = vi.fn(async () => response({ keyPoints: ['原文做法', '已有结果'] }))
    const analyzer = createOpenAiCompatibleAnalyzer(config, request)
    await expect(analyzer.analyzePoints!(input)).resolves.toEqual(['原文做法', '已有结果'])
    const body = JSON.parse((request.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(body.messages[0].content).toContain('只有 keyPoints 字段')
  })

  it('caps verbose summary and relation text while retaining evidence', async () => {
    const analyzer = createOpenAiCompatibleAnalyzer(config, async () => response({ ...valid, summary: '摘要'.repeat(80), relationReason: '关联'.repeat(45) }))
    const result = await analyzer.analyze(input)
    expect(result.summary.length).toBe(120)
    expect(result.relationReason.length).toBe(80)
    expect(result.evidenceRefs).toEqual(valid.evidenceRefs)
  })

  it.each([
    { summary: 'x'.repeat(501) },
    { categories: Array.from({ length: 4 }, (_, index) => String(index)) },
    { evidenceRefs: [{ start: -1, end: 4 }] },
    { evidenceRefs: [{ start: 0, end: input.contentText.length + 1 }] },
    { keyPoints: Array.from({ length: 9 }, () => '重复要点') },
  ])('rejects invalid or attention-heavy output', async (invalid) => {
    const analyzer = createOpenAiCompatibleAnalyzer(config, async () => response({ ...valid, ...invalid }))
    await expect(analyzer.analyze(input)).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT', retryable: true })
  })

  it.each([
    [401, 'AI_AUTH_FAILED', false],
    [402, 'AI_QUOTA_EXHAUSTED', false],
    [429, 'AI_RATE_LIMITED', true],
    [500, 'AI_UPSTREAM_FAILED', true],
  ])('maps HTTP %s to a safe error', async (status, code, retryable) => {
    const analyzer = createOpenAiCompatibleAnalyzer(config, async () => response({}, status))
    await expect(analyzer.analyze(input)).rejects.toMatchObject({ code, retryable })
    await expect(analyzer.analyze(input)).rejects.not.toThrow('secret-key')
  })
})

it('validates a concise board summary and nonempty tags independently from knowledge extraction', async () => {
  const board = { ...input, purpose: 'board' as const }
  const validCard = { summary: '测试摘要', categories: ['技术', '技术'] }
  const analyzer = createOpenAiCompatibleAnalyzer(config, async () => response(validCard))
  await expect(analyzer.analyze(board)).resolves.toMatchObject({ summary: '测试摘要', categories: ['技术'], reusable: false })
  for (const invalid of [{ categories: [] }, { summary: ' ' }, { categories: ['一', '二', '三', '四'] }]) {
    const broken = createOpenAiCompatibleAnalyzer(config, async () => response({ ...validCard, ...invalid }))
    await expect(broken.analyze(board)).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' })
  }
})
