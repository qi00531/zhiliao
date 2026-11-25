// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { validateWechatContextResult } from './context-types'

const currentId = '11111111-1111-4111-8111-111111111111'
const contextId = '22222222-2222-4222-8222-222222222222'
const missingId = '33333333-3333-4333-8333-333333333333'
const inputIds = new Set([currentId, contextId])

describe('validateWechatContextResult', () => {
  it('accepts multiple grounded items', () => {
    expect(validateWechatContextResult({ items: [
      { kind: 'action', title: '周五前提交材料', detail: '提交最终材料', sourceMessageIds: [currentId, contextId] },
      { kind: 'notice', title: '会议改到三点', detail: '会议时间已调整', sourceMessageIds: [currentId] },
    ] }, inputIds, new Set([currentId]))).toHaveLength(2)
  })

  it('drops forged and history-only items', () => {
    const result = validateWechatContextResult({ items: [
      { kind: 'notice', title: '伪造', detail: '不存在', sourceMessageIds: [missingId] },
      { kind: 'notice', title: '旧消息', detail: '没有新依据', sourceMessageIds: [contextId] },
    ] }, inputIds, new Set([currentId]))
    expect(result).toEqual([])
  })
})
