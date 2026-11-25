// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createChatgptTaskAnalyzer } from './analyze-tasks'

describe('ChatGPT task extraction', () => {
  it('does not turn a how-to question into an unfinished action', async () => {
    const request = vi.fn(async () => Response.json({ choices: [{ message: { content: JSON.stringify({ tasks: [
      { title: '在命令行启动Kiro', evidence: '在命令行怎么启动Kiro' },
    ] }) } }] }))
    const analyze = createChatgptTaskAnalyzer({ baseUrl: 'https://example.com', apiKey: 'test', model: 'test', timeoutMs: 1000 }, request as typeof fetch)
    const result = await analyze({ id: '1', title: '测试', sourceUrl: null, updatedAt: null,
      segments: [{ stableKey: '1', locator: '消息 1–2', text: '我：在命令行怎么启动Kiro\n\nChatGPT：运行 kiro-cli。' }] })
    expect(result).toEqual([])
  })
})
