import { createHash } from 'node:crypto'
import { z } from 'zod'

export interface WechatContextMessage {
  snapshotId: string
  sentAt: Date
  senderId: string
  text: string
  role: 'current' | 'context'
}

export interface WechatContextInput {
  batchId: string
  group: string
  messages: WechatContextMessage[]
}

export interface WechatInsightCandidate {
  kind: 'action' | 'notice'
  title: string
  detail: string
  sourceMessageIds: string[]
  normalizedKey: string
}

export interface WechatContextAnalysis {
  items: WechatInsightCandidate[]
  model: string
  rejected: number
}

export interface WechatContextAnalyzer {
  analyze(input: WechatContextInput): Promise<WechatContextAnalysis>
}

const itemSchema = z.object({
  kind: z.enum(['action', 'notice']),
  title: z.string().trim().min(1).max(120),
  detail: z.string().trim().min(1).max(1000),
  sourceMessageIds: z.array(z.string().uuid()).min(1).max(20),
})
const outputSchema = z.object({ items: z.array(itemSchema).max(12) })

export function validateWechatContextResult(raw: unknown, inputIds: Set<string>, currentIds: Set<string>) {
  const parsed = outputSchema.parse(raw)
  return parsed.items.flatMap((item): WechatInsightCandidate[] => {
    const sourceMessageIds = [...new Set(item.sourceMessageIds)]
    if (sourceMessageIds.some((id) => !inputIds.has(id))) return []
    if (!sourceMessageIds.some((id) => currentIds.has(id))) return []
    const normalized = `${item.kind}\n${item.title.trim()}\n${item.detail.trim()}`.toLowerCase()
    return [{ ...item, sourceMessageIds,
      normalizedKey: createHash('sha256').update(normalized).digest('hex') }]
  })
}
