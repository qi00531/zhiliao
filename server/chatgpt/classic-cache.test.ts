// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readClassicCache } from './classic-cache'

function conversation(id: string) {
  return { conversation_id: id, title: '计划', current_node: 'reply', mapping: {
    ask: { parent: null, children: ['reply'], message: { author: { role: 'user' }, content: { parts: ['准备作品集'] } } },
    reply: { parent: 'ask', children: [], message: { author: { role: 'assistant' }, content: { parts: ['先整理项目。'] } } },
  } }
}

describe('ChatGPT Classic cache', () => {
  it('imports only conversations named in a complete current list', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'zhiliao-chat-cache-'))
    try {
      const data = Buffer.alloc(8192 + 3 * 256)
      const rows = [
        { key: '1/0/https://chatgpt.com/backend-api/conversations?offset=0&limit=28&is_archived=false', body: { items: [{ id: 'current' }], total: 1, offset: 0 } },
        { key: '1/0/https://chatgpt.com/backend-api/conversation/current', body: conversation('current') },
        { key: '1/0/https://chatgpt.com/backend-api/conversation/deleted', body: conversation('deleted') },
      ]
      for (const [index, row] of rows.entries()) {
        const offset = 8192 + index * 256
        const key = Buffer.from(row.key)
        key.copy(data, offset + 96)
        data.writeInt32LE(key.length, offset + 32)
        data.writeBigUInt64LE(BigInt(index + 1), offset + 24)
        const bytes = Buffer.from(JSON.stringify(row.body))
        data.writeInt32LE(bytes.length, offset + 44)
        data.writeUInt32LE((0x80000000 | (index + 1)) >>> 0, offset + 60)
        await writeFile(join(directory, `f_${(index + 1).toString(16).padStart(6, '0')}`), bytes)
      }
      await Promise.all([0, 1, 2, 3].map((index) => writeFile(join(directory, `data_${index}`), index === 1 ? data : Buffer.alloc(8192))))
      const result = await readClassicCache(directory)
      expect(result.activeCount).toBe(1)
      expect(result.cachedDetailCount).toBe(2)
      expect(result.conversations.map((item) => item.id)).toEqual(['current'])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
