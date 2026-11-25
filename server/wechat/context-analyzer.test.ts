// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createWechatContextAnalyzer } from './context-analyzer'

const config = { baseUrl: 'https://api.example.com/v1', apiKey: 'secret-key', model: 'fixture-model', timeoutMs: 50 }
const currentId = '11111111-1111-4111-8111-111111111111'
const contextId = '22222222-2222-4222-8222-222222222222'
const missingId = '33333333-3333-4333-8333-333333333333'
const input = {
  batchId: 'batch-1', group: '测试群', messages: [
    { snapshotId: currentId, sentAt: new Date('2026-11-25T10:00:00Z'), senderId: 'u1', text: '周五前交材料', role: 'current' as const },
    { snapshotId: contextId, sentAt: new Date('2026-11-25T09:55:00Z'), senderId: 'u2', text: '材料发到群里', role: 'context' as const },
  ],
}
const items = [
  { kind: 'action', title: '周五前提交材料', detail: '提交最终材料', sourceMessageIds: [currentId, contextId] },
  { kind: 'notice', title: '会议改到三点', detail: '会议时间已调整', sourceMessageIds: [currentId] },
]
const response = (value: unknown, status = 200) => new Response(status === 200
  ? JSON.stringify({ choices: [{ message: { content: typeof value === 'string' ? value : JSON.stringify(value) } }] })
  : 'failure', { status, headers: { 'content-type': 'application/json' } })

function requestFor(value: unknown, status = 200) {
  return vi.fn(async () => response(value, status))
}

describe('WeChat context analyzer', () => {
  it('returns multiple grounded items and serializes the frozen input', async () => {
    const request = requestFor({ items })
    const analyzer = createWechatContextAnalyzer(config, request)

    const result = await analyzer.analyze(input)

    expect(result.items).toHaveLength(2)
    expect(result.items[0]).toMatchObject({ kind: 'action', sourceMessageIds: [currentId, contextId] })
    expect(result.model).toBe('fixture-model')
    expect(result.rejected).toBe(0)
    expect(request).toHaveBeenCalledWith('https://api.example.com/v1/chat/completions', expect.objectContaining({
      headers: expect.objectContaining({ authorization: 'Bearer secret-key' }),
    }))
    const body = JSON.parse((request.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.messages[0].content).toContain('只整理输入消息明确表达的内容')
    expect(JSON.parse(body.messages[1].content).messages[0]).toMatchObject({
      id: currentId, role: 'current', senderId: 'u1', text: '周五前交材料',
    })
  })

  it('accepts empty items for chatter', async () => {
    const analyzer = createWechatContextAnalyzer(config, requestFor({ items: [] }))
    await expect(analyzer.analyze(input)).resolves.toMatchObject({ items: [], rejected: 0 })
  })

  it('parses code-fenced JSON defensively', async () => {
    const analyzer = createWechatContextAnalyzer(config, requestFor('```json\n' + JSON.stringify({ items }) + '\n```'))
    expect((await analyzer.analyze(input)).items).toHaveLength(2)
  })

  it('drops forged and history-only sources and reports the rejected count', async () => {
    const analyzer = createWechatContextAnalyzer(config, requestFor({ items: [
      { kind: 'notice', title: '伪造', detail: '不存在', sourceMessageIds: [missingId] },
      { kind: 'notice', title: '旧消息', detail: '没有新依据', sourceMessageIds: [contextId] },
      items[0],
    ] }))

    const result = await analyzer.analyze(input)

    expect(result.items).toHaveLength(1)
    expect(result.items[0].title).toBe('周五前提交材料')
    expect(result.rejected).toBe(2)
  })

  it.each([
    [401, 'AI_AUTH_FAILED', false],
    [402, 'AI_QUOTA_EXHAUSTED', false],
    [429, 'AI_RATE_LIMITED', true],
    [500, 'AI_UPSTREAM_FAILED', true],
  ])('maps HTTP %s to a safe error', async (status, code, retryable) => {
    const analyzer = createWechatContextAnalyzer(config, requestFor({}, status))
    await expect(analyzer.analyze(input)).rejects.toMatchObject({ code, retryable })
    await expect(analyzer.analyze(input)).rejects.not.toThrow('secret-key')
  })

  it('maps an aborted request to a retryable timeout', async () => {
    const request = vi.fn((_url: string | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    }))
    const analyzer = createWechatContextAnalyzer({ ...config, timeoutMs: 10 }, request)
    await expect(analyzer.analyze(input)).rejects.toMatchObject({ code: 'AI_TIMEOUT', retryable: true })
  })

  it('rejects invalid JSON without leaking the upstream body', async () => {
    const analyzer = createWechatContextAnalyzer(config, requestFor('not json'))
    await expect(analyzer.analyze(input)).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT', retryable: true })
    await expect(analyzer.analyze(input)).rejects.toThrow('模型返回格式无效')
  })

  it('rejects structurally invalid items as invalid model output', async () => {
    const analyzer = createWechatContextAnalyzer(config, requestFor({ items: [{ kind: 'action', title: '', detail: 'x', sourceMessageIds: [currentId] }] }))
    await expect(analyzer.analyze(input)).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT', retryable: true })
  })
})
