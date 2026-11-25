import type { RecentChatTask } from './types'

async function read(response: Response) {
  if (!response.ok) throw new Error('暂时无法读取近期任务')
  return response
}

export const chatgptTasksApi = {
  async list(): Promise<RecentChatTask[]> {
    const body = await (await read(await fetch('/api/chatgpt/tasks'))).json() as { tasks?: RecentChatTask[] }
    return Array.isArray(body.tasks) ? body.tasks : []
  },
  async update(id: string, action: 'confirm' | 'ignore') {
    await read(await fetch(`/api/chatgpt/tasks/${encodeURIComponent(id)}/${action}`, { method: 'POST' }))
  },
}
