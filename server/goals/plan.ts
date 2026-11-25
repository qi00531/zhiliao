import { z } from 'zod'

export interface CollectionCandidate { id: string; title: string; description: string; sourceUrl: string; creatorName: string; kinds: string[] }
type AiConfig = { baseUrl: string; apiKey: string; model: string; timeoutMs: number }
const relevance = z.object({ ids: z.array(z.string().uuid()).max(30) })
const plan = z.object({ steps: z.array(z.object({ title: z.string().trim().min(2).max(120), itemIds: z.array(z.string().uuid()).min(1) })).max(12) })

export function createCollectionPlanner(config: AiConfig, request: typeof fetch = fetch) {
  async function ask(system: string, payload: unknown) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), Math.max(config.timeoutMs, 60_000))
    try {
      const response = await request(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', signal: controller.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({ model: config.model, response_format: { type: 'json_object' }, messages: [
          { role: 'system', content: system }, { role: 'user', content: JSON.stringify(payload) },
        ] }),
      })
      if (!response.ok) throw new Error(`PLAN_AI_HTTP_${response.status}`)
      const body = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> }
      const content = body.choices?.[0]?.message?.content
      if (typeof content !== 'string') throw new Error('PLAN_AI_INVALID_OUTPUT')
      return JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as unknown
    } finally { clearTimeout(timer) }
  }

  return async (goal: string, items: CollectionCandidate[]) => {
    const selected: CollectionCandidate[] = []
    for (let offset = 0; offset < items.length; offset += 40) {
      const chunks = [items.slice(offset, offset + 20), items.slice(offset + 20, offset + 40)].filter((chunk) => chunk.length)
      const results = await Promise.all(chunks.map(async (chunk) => {
        const valid = new Map(chunk.map((item) => [item.id, item]))
        const result = relevance.parse(await ask('只选与用户目标直接相关、且标题或描述有足够信息支撑行动的收藏/喜欢作品。不能凭空补充内容；模糊、无关的作品不选。返回JSON：{"ids":["原始id"]}。', {
          goal, items: chunk.map((item) => ({ id: item.id, title: item.title, description: item.description.slice(0, 320), creator: item.creatorName })),
        }))
        return result.ids.flatMap((id) => valid.has(id) ? [valid.get(id)!] : [])
      }))
      selected.push(...results.flat())
    }
    if (!selected.length) return { steps: [], matched: 0, scanned: items.length }
    const valid = new Map(selected.map((item) => [item.id, item]))
    const result = plan.parse(await ask('根据目标和已筛选收藏/喜欢作品，生成按顺序执行的行动链。每步必须有原作品 ID 作为依据；只写原文能够支持的行动，不编造要求、截止时间或成果。合并重复行动，最多8步。返回JSON：{"steps":[{"title":"动词开头的具体行动","itemIds":["原始id"]}]}。', {
      goal, items: selected.slice(0, 60).map((item) => ({ id: item.id, title: item.title, description: item.description.slice(0, 500) })),
    }))
    return { steps: result.steps.slice(0, 8).map((step) => ({ title: step.title, itemIds: [...new Set(step.itemIds)].filter((id) => valid.has(id)).slice(0, 5) }))
      .filter((step) => step.itemIds.length), matched: selected.length, scanned: items.length }
  }
}
