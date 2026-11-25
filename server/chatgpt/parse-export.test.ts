// @vitest-environment node
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { parseChatConversation, parseChatgptExport } from './parse-export'

const conversation = {
  id: '12345678-1234-1234-1234-123456789abc', title: '计划讨论', current_node: 'reply',
  mapping: {
    root: { parent: null, children: ['ask'], message: null },
    ask: { parent: 'root', children: ['reply', 'unused'], message: { author: { role: 'user' }, content: { parts: ['如何整理？'] } } },
    reply: { parent: 'ask', children: [], message: { author: { role: 'assistant' }, content: { parts: ['按主题整理。'] } } },
    unused: { parent: 'ask', children: [], message: { author: { role: 'assistant' }, content: { parts: ['废弃分支'] } } },
  },
}

describe('ChatGPT official export parser', () => {
  it('keeps only the current conversation branch', async () => {
    const result = await parseChatgptExport({ name: 'conversations.json', bytes: Buffer.from(JSON.stringify([conversation])) })
    expect(result).toHaveLength(1)
    expect(result[0].segments[0].text).toContain('如何整理？')
    expect(result[0].segments[0].text).toContain('按主题整理。')
    expect(result[0].segments[0].text).not.toContain('废弃分支')
  })

  it('reads numbered conversation files in a ZIP', async () => {
    const zip = new JSZip()
    zip.file('export/conversations-1.json', JSON.stringify([conversation]))
    const result = await parseChatgptExport({ name: 'export.zip', bytes: await zip.generateAsync({ type: 'nodebuffer' }) })
    expect(result[0].title).toBe('计划讨论')
  })

  it('reads recent paginated conversation messages without a mapping', () => {
    const result = parseChatConversation({ conversation_id: conversation.id, title: '近期对话',
      update_time: '2026-10-29T00:00:00Z', messages: [
        { id: 'a', author: { role: 'user' }, content: { parts: ['整理简历'] } },
        { id: 'b', author: { role: 'tool' }, content: { parts: ['工具噪声'] } },
        { id: 'c', author: { role: 'assistant' }, content: { parts: ['先梳理项目。'] } },
      ] })
    expect(result?.segments[0].text).toContain('整理简历')
    expect(result?.segments[0].text).not.toContain('工具噪声')
    expect(result?.updatedAt).toBe('2026-10-29T00:00:00.000Z')
  })
})
