import type { FastifyInstance } from 'fastify'
import type { ChatgptTasksRepository } from '../chatgpt/tasks-repository'

export function registerChatgptTaskRoutes(app: FastifyInstance, repository: Pick<ChatgptTasksRepository, 'listRecent' | 'updateStatus'>) {
  app.get('/api/chatgpt/tasks', async () => ({ tasks: await repository.listRecent() }))
  for (const [action, status] of [['confirm', 'accepted'], ['ignore', 'ignored']] as const) {
    app.post<{ Params: { id: string } }>(`/api/chatgpt/tasks/:id/${action}`, async (request, reply) => {
      const changed = await repository.updateStatus(request.params.id, status)
      return changed ? reply.send({ status }) : reply.status(404).send({ error: { code: 'TASK_NOT_FOUND' } })
    })
  }
}
