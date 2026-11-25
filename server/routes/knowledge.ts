import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { KnowledgeError, type KnowledgeService } from '../knowledge/service'

const confirmSchema = z.object({ snapshotId: z.string().min(1), topicId: z.string().min(1).optional() })

export async function registerKnowledgeRoutes(app: FastifyInstance, knowledge: KnowledgeService) {
  app.get('/api/knowledge/topics', async () => ({ topics: await knowledge.listTopics() }))
  app.get('/api/knowledge/chat-suggestions', async () => ({ suggestions: await knowledge.listChatSuggestions() }))

  app.get<{ Params: { id: string } }>('/api/knowledge/topics/:id', async (request, reply) => {
    const topic = await knowledge.getTopic(request.params.id)
    if (!topic) return reply.status(404).send({ error: { code: 'TOPIC_NOT_FOUND', message: '知识主题不存在' } })
    return topic
  })

  app.get<{ Params: { snapshotId: string } }>('/api/knowledge/suggestions/:snapshotId', async (request, reply) => {
    const suggestion = await knowledge.getSuggestion(request.params.snapshotId)
    if (!suggestion) return reply.status(404).send({ error: { code: 'SUGGESTION_NOT_FOUND', message: '知识建议尚未生成' } })
    return suggestion
  })

  app.post<{ Params: { id: string } }>('/api/knowledge/topics/:id/links', async (request, reply) => {
    const parsed = z.object({ relatedId: z.string().uuid() }).safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: 'INVALID_REQUEST' } })
    try { return await knowledge.linkTopics(request.params.id, parsed.data.relatedId) }
    catch { return reply.status(404).send({ error: { code: 'TOPIC_NOT_FOUND', message: '知识主题不存在' } }) }
  })

  app.post('/api/knowledge/confirm', async (request, reply) => {
    const parsed = confirmSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: 'INVALID_REQUEST', message: '缺少内容标识' } })
    try {
      return reply.status(201).send(await knowledge.confirm(parsed.data))
    } catch (error) {
      if (error instanceof KnowledgeError) {
        return reply.status(409).send({ error: { code: error.code, message: error.message } })
      }
      throw error
    }
  })
}
