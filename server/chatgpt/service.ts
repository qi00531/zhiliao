import { createHash } from 'node:crypto'
import type { SnapshotInput } from '../information/repository'
import { ChatgptImportError, parseChatgptExport } from './parse-export'

interface Repository {
  saveSnapshot(input: SnapshotInput): Promise<{ snapshotId: string; created: boolean }>
}

export function createChatgptImportService(repository: Repository) {
  async function importConversations(conversations: Awaited<ReturnType<typeof parseChatgptExport>>) {
      let newSegments = 0, totalSegments = 0
      const snapshotIds = new Map<string, string[]>()
      for (const conversation of conversations) for (const segment of conversation.segments) {
        totalSegments += 1
        const hash = createHash('sha256').update(segment.text).digest('hex')
        const result = await repository.saveSnapshot({
          kind: 'chatgpt', canonicalKey: `chatgpt:${conversation.id}`, stableKey: segment.stableKey,
          title: conversation.title, mimeType: 'text/plain', contentText: segment.text,
          contentBytes: null, contentSha256: hash, sourceUrl: conversation.sourceUrl,
          locator: segment.locator, excerpt: segment.text.slice(0, 1000),
        })
        if (result.created) newSegments += 1
        const ids = snapshotIds.get(conversation.id) ?? []
        ids.push(result.snapshotId)
        snapshotIds.set(conversation.id, ids)
      }
      return { newSegments, totalSegments, snapshotIds }
  }
  return {
    importConversations,
    async importExport(file: { name: string; bytes: Buffer }) {
      const conversations = await parseChatgptExport(file)
      if (!conversations.length) throw new ChatgptImportError('EMPTY_CHAT_EXPORT', '导出文件中没有可读取的文字对话')
      const { newSegments, totalSegments } = await importConversations(conversations)
      return { kind: 'chatgpt' as const, status: 'saved' as const, title: 'ChatGPT 对话',
        message: `已同步 ${conversations.length} 个对话`, conversationCount: conversations.length,
        segmentCount: totalSegments, newSegments, analysisStatus: newSegments ? 'pending' as const : undefined }
    },
  }
}
