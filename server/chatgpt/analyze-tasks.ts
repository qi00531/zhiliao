import { z } from 'zod'
import type { ChatConversation } from './parse-export'

const output = z.object({ tasks: z.array(z.object({
  title: z.string().trim().min(2).max(80),
  evidence: z.string().trim().min(4).max(300),
})).max(4) })
type AiConfig = { baseUrl: string; apiKey: string; model: string; timeoutMs: number }

function isQuestionOnlyEvidence(evidence: string) {
  const value = evidence.replace(/^我[：:]\s*/, '').trim()
  return !/(我|请|帮我).{0,10}(要|需要|计划|准备|打算|完成|制作|整理)/.test(value)
    && /(?:怎么|如何|怎样|为什么|是什么|能否|是否|哪里|哪种|在哪|吗[？?]?$)/.test(value)
}

export function createChatgptTaskAnalyzer(config: AiConfig, request: typeof fetch = fetch) {
  return async (conversation: ChatConversation) => {
    const text = conversation.segments.map((item) => item.text).join('\n\n').slice(-18_000)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), config.timeoutMs)
    try {
      const response = await request(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', signal: controller.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({ model: config.model, response_format: { type: 'json_object' }, messages: [
          { role: 'system', content: '从对话中提取用户最近明确提出、尚未显示完成的具体行动。单纯问“怎么做”“是什么”，尤其在后续已得到回答时，不是待办。不是建议、讨论话题、已完成工作或助手擅自提出的事项。最多4项，不确定就返回空数组。只返回JSON：{"tasks":[{"title":"简短行动","evidence":"原文中的连续短句"}]}。evidence 必须逐字出现在用户输入中，不要补充期限。' },
          { role: 'user', content: JSON.stringify({ title: conversation.title, content: text }) },
        ] }),
      })
      if (!response.ok) throw new Error(`AI_TASK_HTTP_${response.status}`)
      const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> }
      const content = payload.choices?.[0]?.message?.content
      if (typeof content !== 'string') throw new Error('AI_TASK_INVALID_OUTPUT')
      const parsed = output.parse(JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')))
      return parsed.tasks.filter((task) => text.includes(task.evidence) && !isQuestionOnlyEvidence(task.evidence)).map((task) => ({
        ...task, segmentIndex: conversation.segments.findIndex((segment) => segment.text.includes(task.evidence)),
      })).filter((task) => task.segmentIndex >= 0)
    } finally { clearTimeout(timer) }
  }
}
