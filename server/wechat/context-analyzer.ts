import { ZodError } from 'zod'
import { AnalysisError } from '../analysis/types'
import {
  validateWechatContextResult,
  type WechatContextAnalyzer,
  type WechatContextInput,
} from './context-types'

interface AiConfig { baseUrl: string; apiKey: string; model: string; timeoutMs: number }
type RequestFn = (input: string | URL, init?: RequestInit) => Promise<Response>

const systemPrompt = [
  '只整理输入消息明确表达的内容。current 是本次新增消息，context 只用于理解。',
  '输出零到多个 action 或 notice。闲聊返回空 items。',
  '不得补充建议、责任人、日期、事实或因果。',
  '每项必须引用 sourceMessageIds，且至少一个来源是 current。',
  '只返回 JSON：{"items":[{"kind":"action|notice","title":"...","detail":"...","sourceMessageIds":["..."]}]}。',
].join('\n')

function parseContent(content: string) {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  return JSON.parse(trimmed) as unknown
}

function rawItemCount(raw: unknown) {
  if (!raw || typeof raw !== 'object') return 0
  const items = (raw as { items?: unknown }).items
  return Array.isArray(items) ? items.length : 0
}

export function createWechatContextAnalyzer(config: AiConfig, request: RequestFn = fetch): WechatContextAnalyzer {
  return {
    async analyze(input: WechatContextInput) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), config.timeoutMs)
      try {
        const response = await request(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
          signal: controller.signal,
          body: JSON.stringify({
            model: config.model,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: JSON.stringify({
                group: input.group,
                messages: input.messages.map((message) => ({
                  id: message.snapshotId,
                  sentAt: message.sentAt.toISOString(),
                  senderId: message.senderId,
                  role: message.role,
                  text: message.text,
                })),
              }) },
            ],
          }),
        })
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) throw new AnalysisError('AI_AUTH_FAILED', false, '模型鉴权失败')
          if (response.status === 402) throw new AnalysisError('AI_QUOTA_EXHAUSTED', false, '模型额度不足')
          if (response.status === 429) throw new AnalysisError('AI_RATE_LIMITED', true, '模型请求受限')
          throw new AnalysisError('AI_UPSTREAM_FAILED', response.status >= 500, `模型服务返回 ${response.status}`)
        }
        const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> }
        const content = payload.choices?.[0]?.message?.content
        if (typeof content !== 'string') throw new AnalysisError('INVALID_MODEL_OUTPUT', true, '模型返回格式无效')
        const raw = parseContent(content)
        const inputIds = new Set(input.messages.map((message) => message.snapshotId))
        const currentIds = new Set(input.messages.filter((message) => message.role === 'current').map((message) => message.snapshotId))
        const items = validateWechatContextResult(raw, inputIds, currentIds)
        return { items, model: config.model, rejected: rawItemCount(raw) - items.length }
      } catch (error) {
        if (error instanceof AnalysisError) throw error
        if (error instanceof Error && error.name === 'AbortError') throw new AnalysisError('AI_TIMEOUT', true, '模型请求超时')
        if (error instanceof SyntaxError || error instanceof ZodError) throw new AnalysisError('INVALID_MODEL_OUTPUT', true, '模型返回格式无效')
        throw new AnalysisError('AI_UPSTREAM_FAILED', true, '模型服务暂时不可用')
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
