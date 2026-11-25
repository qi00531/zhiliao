import { KnowledgeApiError, type ChatKnowledgeSuggestion, type KnowledgeTopicDetail, type KnowledgeTopicSummary } from './types'

type Fetcher = typeof fetch

async function readResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as T & { error?: { code?: string; message?: string } }
  if (!response.ok) throw new KnowledgeApiError(body.error?.code ?? 'REQUEST_FAILED', body.error?.message ?? '暂时无法读取知识库')
  return body
}

export function createKnowledgeApi(request?: Fetcher) {
  const send: Fetcher = (...args) => (request ?? fetch)(...args)
  return {
    async listChatSuggestions() {
      const body = await readResponse<{ suggestions?: ChatKnowledgeSuggestion[] }>(await send('/api/knowledge/chat-suggestions'))
      return Array.isArray(body.suggestions) ? body.suggestions : []
    },
    async listTopics() {
      const body = await readResponse<{ topics?: KnowledgeTopicSummary[] }>(await send('/api/knowledge/topics'))
      return Array.isArray(body.topics) ? body.topics : []
    },
    async getTopic(id: string) {
      return readResponse<KnowledgeTopicDetail>(await send(`/api/knowledge/topics/${id}`))
    },
    async linkTopics(id: string, relatedId: string) {
      return readResponse<KnowledgeTopicDetail>(await send(`/api/knowledge/topics/${id}/links`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ relatedId }),
      }))
    },
    async confirm(snapshotId: string, topicId?: string) {
      return readResponse<KnowledgeTopicDetail>(await send('/api/knowledge/confirm', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(topicId ? { snapshotId, topicId } : { snapshotId }),
      }))
    },
  }
}

export const knowledgeApi = createKnowledgeApi()
