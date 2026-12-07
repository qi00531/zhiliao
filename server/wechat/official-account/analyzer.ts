import { createHash } from 'node:crypto'
import { z, ZodError } from 'zod'
import { AnalysisError } from '../../analysis/types'
import type { OfficialArticleBatchInput, OfficialInsightCandidate } from './repository'

interface AiConfig { baseUrl: string; apiKey: string; model: string; timeoutMs: number }
type RequestFn = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface OfficialAccountAnalysis {
  items: OfficialInsightCandidate[]
  model: string
  rejected: number
}

export interface OfficialAccountAnalyzer {
  analyze(input: OfficialArticleBatchInput): Promise<OfficialAccountAnalysis>
}

const itemSchema = z.object({
  title: z.string().trim().min(1).max(120),
  detail: z.string().trim().min(1).max(500),
  sourceArticleIds: z.array(z.string().uuid()).min(1).max(20),
})
const outputSchema = z.object({ items: z.array(itemSchema).max(8) })

const prompt = [
  '输入只包含当前目标标题、公众号名称、文章标题和时间元数据，不包含文章正文。',
  '只选择与某个当前目标有清晰直接关系的文章；不确定时返回空 items。',
  '仅当共同关系由标题明确表达时，才聚合多篇 current 文章。',
  '不得从标题推断文章结论、事实、建议、人物、日期或截止时间。',
  '每项必须引用 sourceArticleIds，且至少一个来源角色为 current；context 只能帮助理解。',
  '只输出 notice，不得输出 action。',
  '只返回 JSON：{"items":[{"title":"...","detail":"...","sourceArticleIds":["UUID"]}]}。',
].join('\n')

function parseContent(content: string) {
  return JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as unknown
}

function rawCount(raw: unknown) {
  return raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items)
    ? (raw as { items: unknown[] }).items.length : 0
}

const factualToken = /(?:\d{1,4}[年/-]\d{1,2}(?:[月/-]\d{1,2}日?)?|\d{1,2}[月日点时]|周[一二三四五六日天]|星期[一二三四五六日天])/g

export function validateOfficialAccountAnalysis(raw: unknown, input: OfficialArticleBatchInput) {
  const parsed = outputSchema.parse(raw)
  const byId = new Map(input.articles.map((article) => [article.articleId, article]))
  const current = new Set(input.articles.filter((article) => article.role === 'current').map((article) => article.articleId))
  const evidence = [
    ...input.goals.map((goal) => goal.title),
    ...input.articles.flatMap((article) => [article.title, article.accountName]),
  ].join('\n')
  return parsed.items.flatMap((item): OfficialInsightCandidate[] => {
    const sourceArticleIds = [...new Set(item.sourceArticleIds)]
    if (sourceArticleIds.some((id) => !byId.has(id))) return []
    if (!sourceArticleIds.some((id) => current.has(id))) return []
    const assertedTokens = `${item.title}\n${item.detail}`.match(factualToken) ?? []
    if (assertedTokens.some((token) => !evidence.includes(token))) return []
    const normalized = `${item.title.trim()}\n${item.detail.trim()}`.toLowerCase()
    return [{ ...item, sourceArticleIds, normalizedKey: createHash('sha256').update(normalized).digest('hex') }]
  })
}

export function createOfficialAccountAnalyzer(config: AiConfig, request: RequestFn = fetch): OfficialAccountAnalyzer {
  return {
    async analyze(input) {
      if (!input.goals.length) return { items: [], model: config.model, rejected: 0 }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), config.timeoutMs)
      try {
        const response = await request(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST', signal: controller.signal,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
          body: JSON.stringify({
            model: config.model, response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: prompt },
              { role: 'user', content: JSON.stringify({ goals: input.goals, articles: input.articles.map((article) => ({
                id: article.articleId, role: article.role, account: article.accountName,
                title: article.title, publishedAt: article.publishedAt.toISOString(),
              })) }) },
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
        const items = validateOfficialAccountAnalysis(raw, input)
        return { items, model: config.model, rejected: rawCount(raw) - items.length }
      } catch (error) {
        if (error instanceof AnalysisError) throw error
        if (error instanceof Error && error.name === 'AbortError') throw new AnalysisError('AI_TIMEOUT', true, '模型请求超时')
        if (error instanceof SyntaxError || error instanceof ZodError) throw new AnalysisError('INVALID_MODEL_OUTPUT', true, '模型返回格式无效')
        throw new AnalysisError('AI_UPSTREAM_FAILED', true, '模型服务暂时不可用')
      } finally { clearTimeout(timer) }
    },
  }
}
