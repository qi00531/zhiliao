import { createHash } from 'node:crypto'
import { ZodError, z } from 'zod'
import { AnalysisError } from '../analysis/types'
import type { GithubBatchInput, GithubInsightCandidate } from './repository'

interface AiConfig {
  baseUrl: string
  apiKey: string
  model: string
  timeoutMs: number
}

type RequestFn = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface GithubContextAnalysis {
  items: GithubInsightCandidate[]
  model: string
  rejected: number
}

export interface GithubContextAnalyzer {
  analyze(input: GithubBatchInput): Promise<GithubContextAnalysis>
}

const systemPrompt = [
  '你只整理输入中的 GitHub 事件。current 是本次批次事件，context 仅用于理解。',
  '输出零到多个 action 或 notice。',
  'action 仅允许以下情况：Issue 明确指派给当前用户；PR 明确请求当前用户 Review；当前用户创建或参与的 Issue/PR 出现明确阻塞变化；当前用户负责的 PR 的 CI 失败。',
  'Release 通常是 notice。机器人噪声、重复状态或无关活动返回空 items。',
  '不得虚构责任人、截止时间、事实、因果关系或未出现在输入中的事件。',
  '每项必须引用 sourceEventIds，且至少一个来源是 current。',
  '只返回 JSON：{"items":[{"kind":"action|notice","title":"...","detail":"...","sourceEventIds":["UUID"]}]}。',
].join('\n')

const itemSchema = z.object({
  kind: z.enum(['action', 'notice']),
  title: z.string().trim().min(1).max(120),
  detail: z.string().trim().min(1).max(1_000),
  sourceEventIds: z.array(z.string().uuid()).min(1).max(20),
})
const outputSchema = z.object({ items: z.array(itemSchema).max(12) })

const DATE_PATTERNS = [
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b\d{1,2}\/\d{1,2}\b/g,
  /\d{1,2}月\d{1,2}日/g,
]
const MENTION_PATTERN = /@([A-Za-z0-9-]{1,39})/g

function parseContent(content: string): unknown {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  return JSON.parse(trimmed) as unknown
}

function rawItemCount(raw: unknown): number {
  if (!raw || typeof raw !== 'object') return 0
  const items = (raw as { items?: unknown }).items
  return Array.isArray(items) ? items.length : 0
}

function sourceText(input: GithubBatchInput): string {
  const parts = [
    input.object.repository,
    input.object.objectType,
    input.object.objectId,
    input.object.number === null ? '' : String(input.object.number),
    input.object.title,
    input.object.lastEventType,
    input.object.lastAction,
    input.object.currentUserRelation,
    input.object.lastOccurredAt.toISOString(),
  ]
  for (const event of input.events) {
    parts.push(
      event.title,
      event.body,
      event.actor,
      event.eventType,
      event.action,
      event.repository,
      event.objectType,
      event.objectId,
      event.number === null ? '' : String(event.number),
      event.currentUserRelation,
      event.sourceUrl,
      event.occurredAt.toISOString(),
    )
  }
  return parts.join(' ').toLowerCase()
}

function ungroundedFact(text: string, source: string): boolean {
  for (const pattern of DATE_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      if (!source.includes(match[0].toLowerCase())) return true
    }
  }
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const mention = match[1].toLowerCase()
    if (!source.includes(`@${mention}`) && !source.includes(mention)) return true
  }
  if (/(截止|deadline|due)/i.test(text) && !/(截止|deadline|due)/i.test(source)) return true
  return false
}

export function createGithubContextAnalyzer(
  config: AiConfig,
  request: RequestFn = fetch,
): GithubContextAnalyzer {
  return {
    async analyze(input: GithubBatchInput): Promise<GithubContextAnalysis> {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), config.timeoutMs)
      try {
        const response = await request(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.apiKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: config.model,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              {
                role: 'user',
                content: JSON.stringify({
                  object: input.object,
                  events: input.events.map((event) => ({
                    id: event.eventId,
                    role: event.role,
                    eventType: event.eventType,
                    action: event.action,
                    repository: event.repository,
                    objectType: event.objectType,
                    objectId: event.objectId,
                    number: event.number,
                    title: event.title,
                    body: event.body,
                    actor: event.actor,
                    occurredAt: event.occurredAt.toISOString(),
                    sourceUrl: event.sourceUrl,
                    currentUserRelation: event.currentUserRelation,
                  })),
                }),
              },
            ],
          }),
        })
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            throw new AnalysisError('AI_AUTH_FAILED', false, '模型鉴权失败')
          }
          if (response.status === 402) {
            throw new AnalysisError('AI_QUOTA_EXHAUSTED', false, '模型额度不足')
          }
          if (response.status === 429) {
            throw new AnalysisError('AI_RATE_LIMITED', true, '模型请求受限')
          }
          throw new AnalysisError('AI_UPSTREAM_FAILED', response.status >= 500, `模型服务返回 ${response.status}`)
        }

        const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> }
        const content = payload.choices?.[0]?.message?.content
        if (typeof content !== 'string') {
          throw new AnalysisError('INVALID_MODEL_OUTPUT', true, '模型返回格式无效')
        }

        const raw = parseContent(content)
        const parsed = outputSchema.parse(raw)
        const inputIds = new Set(input.events.map((event) => event.eventId))
        const currentIds = new Set(input.events.filter((event) => event.role === 'current').map((event) => event.eventId))
        const source = sourceText(input)

        const items: GithubInsightCandidate[] = []
        for (const item of parsed.items) {
          const sourceEventIds = [...new Set(item.sourceEventIds)]
          if (sourceEventIds.some((id) => !inputIds.has(id))) continue
          if (!sourceEventIds.some((id) => currentIds.has(id))) continue
          if (ungroundedFact(`${item.title} ${item.detail}`, source)) continue
          const normalized = `${item.kind}\n${item.title.trim()}\n${item.detail.trim()}`.toLowerCase()
          items.push({
            kind: item.kind,
            title: item.title,
            detail: item.detail,
            sourceEventIds,
            normalizedKey: createHash('sha256').update(normalized).digest('hex'),
          })
        }

        return {
          items,
          model: config.model,
          rejected: rawItemCount(raw) - items.length,
        }
      } catch (error) {
        if (error instanceof AnalysisError) throw error
        if (error instanceof Error && error.name === 'AbortError') {
          throw new AnalysisError('AI_TIMEOUT', true, '模型请求超时')
        }
        if (error instanceof SyntaxError || error instanceof ZodError) {
          throw new AnalysisError('INVALID_MODEL_OUTPUT', true, '模型返回格式无效')
        }
        throw new AnalysisError('AI_UPSTREAM_FAILED', true, '模型服务暂时不可用')
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
