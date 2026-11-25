// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { registerChatgptTaskRoutes } from './chatgpt-tasks'

describe('ChatGPT task routes', () => {
  it('lists suggestions and requires an explicit confirmation', async () => {
    const tasks = [{ id: 'task-1', title: '整理作品集', status: 'suggested' }]
    const repository = { listRecent: vi.fn(async () => tasks), updateStatus: vi.fn(async () => true) }
    const app = Fastify()
    registerChatgptTaskRoutes(app, repository as never)
    expect((await app.inject({ method: 'GET', url: '/api/chatgpt/tasks' })).json()).toEqual({ tasks })
    expect(repository.updateStatus).not.toHaveBeenCalled()
    expect((await app.inject({ method: 'POST', url: '/api/chatgpt/tasks/task-1/confirm' })).statusCode).toBe(200)
    expect(repository.updateStatus).toHaveBeenCalledWith('task-1', 'accepted')
    await app.close()
  })
})
