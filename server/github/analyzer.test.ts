// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { AnalysisError } from '../analysis/types'
import { createGithubContextAnalyzer } from './analyzer'
import type { GithubBatchInput } from './repository'

const CURRENT = '11111111-1111-4111-8111-111111111111'
const CONTEXT = '22222222-2222-4222-8222-222222222222'
const SNAPSHOT_1 = '33333333-3333-4333-8333-333333333333'
const SNAPSHOT_2 = '44444444-4444-4444-8444-444444444444'
const FORGED = '99999999-9999-4999-8999-999999999999'
const occurredAt = new Date('2026-11-25T09:59:00.000Z')

const input: GithubBatchInput = {
  batchId: 'batch-1',
  object: {
    repositoryId: '456', repository: 'octocat/test-repo', objectType: 'issue', objectId: '1001',
    number: 7, title: 'Fix the build', sourceUrl: 'https://github.com/octocat/test-repo/issues/7',
    lastEventType: 'issues', lastAction: 'assigned', lastOccurredAt: occurredAt,
    currentUserRelation: 'assignee',
  },
  events: [
    {
      eventId: CURRENT, deliveryId: 'delivery-1', role: 'current', eventType: 'issues', action: 'assigned',
      repository: 'octocat/test-repo', repositoryId: '456', objectType: 'issue', objectId: '1001',
      number: 7, title: 'Fix the build', body: '构建失败，已指派给你', actor: 'alice',
      occurredAt, sourceUrl: 'https://github.com/octocat/test-repo/issues/7',
      currentUserRelation: 'assignee', snapshotId: SNAPSHOT_1,
    },
    {
      eventId: CONTEXT, deliveryId: 'delivery-2', role: 'context', eventType: 'issues', action: 'opened',
      repository: 'octocat/test-repo', repositoryId: '456', objectType: 'issue', objectId: '1001',
      number: 7, title: 'Fix the build', body: '原始问题：构建失败', actor: 'alice',
      occurredAt: new Date('2026-11-25T09:00:00.000Z'), sourceUrl: 'https://github.com/octocat/test-repo/issues/7',
      currentUserRelation: 'none', snapshotId: SNAPSHOT_2,
    },
  ],
}

function responseWith(items: unknown) {
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ items }) } }],
  }), { status: 200, headers: { 'content-type': 'application/json' } })
}

function analyzer(request: (input: string | URL, init?: RequestInit) => Promise<Response>, timeoutMs = 1_000) {
  return createGithubContextAnalyzer({
    baseUrl: 'https://ai.example.com/v1',
    apiKey: 'secret-key',
    model: 'fixture-model',
    timeoutMs,
  }, request)
}

describe('createGithubContextAnalyzer', () => {
  it('returns grounded items with normalized keys and sends current/context roles', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const request = vi.fn(async (input: string | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return responseWith([
        {
          kind: 'action', title: '处理指派给你的构建失败',
          detail: 'Issue 已指派给你，需要处理构建失败', sourceEventIds: [CURRENT],
        },
        {
          kind: 'notice', title: 'Issue 已开启',
          detail: 'alice 创建了构建失败问题', sourceEventIds: [CONTEXT, CURRENT],
        },
      ])
    })

    const result = await analyzer(request).analyze(input)

    expect(result.items).toHaveLength(2)
    expect(result.rejected).toBe(0)
    expect(result.model).toBe('fixture-model')
    expect(result.items[0].normalizedKey).toMatch(/^[0-9a-f]{64}$/)
    expect(calls[0].url).toBe('https://ai.example.com/v1/chat/completions')

    const body = JSON.parse(String(calls[0].init?.body)) as { messages: { role: string; content: string }[] }
    expect(body.messages[0].content).toContain('sourceEventIds')
    expect(body.messages[0].content).toContain('当前用户')
    expect(body.messages[1].content).toContain(CURRENT)
    expect(body.messages[1].content).toContain('"role":"current"')
  })

  it('accepts an empty result', async () => {
    const result = await analyzer(async () => responseWith([])).analyze(input)
    expect(result.items).toEqual([])
    expect(result.rejected).toBe(0)
  })

  it('drops forged and context-only sources', async () => {
    const result = await analyzer(async () => responseWith([
      { kind: 'notice', title: '伪造来源', detail: '不应保留', sourceEventIds: [FORGED] },
      { kind: 'notice', title: '仅上下文', detail: '不应保留', sourceEventIds: [CONTEXT] },
      { kind: 'notice', title: '有效来源', detail: '引用当前事件', sourceEventIds: [CURRENT] },
    ])).analyze(input)

    expect(result.items).toHaveLength(1)
    expect(result.items[0].title).toBe('有效来源')
    expect(result.rejected).toBe(2)
  })

  it('rejects an invalid insight kind', async () => {
    const error = await analyzer(async () => responseWith([
      { kind: 'urgent', title: 'Bad', detail: 'Bad', sourceEventIds: [CURRENT] },
    ])).analyze(input).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(AnalysisError)
    expect((error as AnalysisError).code).toBe('INVALID_MODEL_OUTPUT')
  })

  it('drops invented deadlines and assignees', async () => {
    const result = await analyzer(async () => responseWith([
      {
        kind: 'action', title: '请在 2099-12-31 前完成',
        detail: '截止 2099-12-31，由 @ghost 负责', sourceEventIds: [CURRENT],
      },
      {
        kind: 'notice', title: '构建失败', detail: '构建失败需要处理', sourceEventIds: [CURRENT],
      },
    ])).analyze(input)

    expect(result.items).toHaveLength(1)
    expect(result.items[0].title).toBe('构建失败')
    expect(result.rejected).toBe(1)
  })

  it('maps upstream failures to safe AnalysisError codes', async () => {
    const cases: [number, string, boolean][] = [
      [401, 'AI_AUTH_FAILED', false],
      [402, 'AI_QUOTA_EXHAUSTED', false],
      [429, 'AI_RATE_LIMITED', true],
      [503, 'AI_UPSTREAM_FAILED', true],
    ]

    for (const [status, code, retryable] of cases) {
      const error = await analyzer(async () => new Response('{"message":"secret"}', { status }))
        .analyze(input).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(AnalysisError)
      expect((error as AnalysisError).code).toBe(code)
      expect((error as AnalysisError).retryable).toBe(retryable)
      expect((error as Error).message).not.toContain('secret')
    }
  })

  it('rejects invalid JSON and times out stalled requests', async () => {
    const invalid = await analyzer(async () => new Response(JSON.stringify({
      choices: [{ message: { content: 'not-json' } }],
    }))).analyze(input).catch((caught: unknown) => caught)
    expect((invalid as AnalysisError).code).toBe('INVALID_MODEL_OUTPUT')

    const request = (_input: string | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      })
    })
    const timeout = await analyzer(request, 20).analyze(input).catch((caught: unknown) => caught)
    expect(timeout).toBeInstanceOf(AnalysisError)
    expect((timeout as AnalysisError)).toMatchObject({ code: 'AI_TIMEOUT', retryable: true })
  })
})
