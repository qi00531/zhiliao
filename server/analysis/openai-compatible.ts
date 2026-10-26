import { z } from 'zod'
import { AnalysisError, type SnapshotAnalyzer, type SnapshotAnalysisInput } from './types'

interface AiConfig { baseUrl: string; apiKey: string; model: string; timeoutMs: number }
type RequestFn = (input: string | URL, init?: RequestInit) => Promise<Response>

const outputSchema = z.object({
  summary: z.string().trim().min(1).max(120),
  categories: z.array(z.string().trim().min(1).max(20)).max(3),
  reusable: z.boolean(),
  topicSuggestion: z.string().trim().min(1).max(40).nullable(),
  relationReason: z.string().trim().max(80),
  evidenceRefs: z.array(z.object({ start: z.number().int().nonnegative(), end: z.number().int().positive() })).max(5),
})

function parseOutput(content: string, input: SnapshotAnalysisInput) {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try {
    const parsed = outputSchema.parse(JSON.parse(trimmed))
    if (parsed.evidenceRefs.some((reference) => reference.end <= reference.start || reference.end > input.contentText.length)) throw new Error('invalid evidence range')
    if (!parsed.reusable && parsed.topicSuggestion !== null) throw new Error('non-reusable content cannot suggest a topic')
    return parsed
  } catch {
    throw new AnalysisError('INVALID_MODEL_OUTPUT', true, '模型返回格式无效')
  }
}

export function createOpenAiCompatibleAnalyzer(config: AiConfig, request: RequestFn = fetch): SnapshotAnalyzer {
  return {
    async analyze(input) {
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
              { role: 'system', content: '只压缩输入，不提供建议，不推断或添加原文没有的事实。返回 JSON：summary 不超过120字；categories 最多3项；reusable；topicSuggestion；relationReason 不超过80字；evidenceRefs 为原文字符起止位置。' },
              { role: 'user', content: JSON.stringify({ title: input.title, content: input.contentText }) },
            ],
          }),
        })
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) throw new AnalysisError('AI_AUTH_FAILED', false, '模型鉴权失败')
          if (response.status === 429) throw new AnalysisError('AI_RATE_LIMITED', true, '模型请求受限')
          throw new AnalysisError('AI_UPSTREAM_FAILED', response.status >= 500, `模型服务返回 ${response.status}`)
        }
        const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> }
        const content = payload.choices?.[0]?.message?.content
        if (typeof content !== 'string') throw new AnalysisError('INVALID_MODEL_OUTPUT', true, '模型返回格式无效')
        return { ...parseOutput(content, input), model: config.model }
      } catch (error) {
        if (error instanceof AnalysisError) throw error
        if (error instanceof Error && error.name === 'AbortError') throw new AnalysisError('AI_TIMEOUT', true, '模型请求超时')
        throw new AnalysisError('AI_UPSTREAM_FAILED', true, '模型服务暂时不可用')
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
