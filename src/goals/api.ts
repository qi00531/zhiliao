import type { Goal } from './GoalBar'

export const goalsApi = {
  async list(): Promise<Goal[]> {
    const response = await fetch('/api/goals')
    if (!response.ok) throw new Error('暂时无法读取目标')
    return ((await response.json()) as { goals: Goal[] }).goals
  },
  async create(title: string): Promise<Goal> {
    const response = await fetch('/api/goals', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title }) })
    if (!response.ok) throw new Error('暂时无法保存目标')
    return response.json() as Promise<Goal>
  },
  async chains(goalId: string): Promise<TaskChain[]> {
    const response = await fetch(`/api/goals/${encodeURIComponent(goalId)}/task-chains`)
    if (!response.ok) throw new Error('暂时无法读取任务链')
    return ((await response.json()) as { chains: TaskChain[] }).chains
  },
  async generate(goalId: string): Promise<{ chain: TaskChain | null; matched: number; scanned: number }> {
    const response = await fetch(`/api/goals/${encodeURIComponent(goalId)}/generate`, { method: 'POST' })
    if (!response.ok) throw new Error('暂时无法生成任务链')
    return response.json() as Promise<{ chain: TaskChain | null; matched: number; scanned: number }>
  },
  async confirm(chainId: string): Promise<TaskChain> {
    const response = await fetch(`/api/task-chains/${encodeURIComponent(chainId)}/confirm`, { method: 'POST' })
    if (!response.ok) throw new Error('暂时无法确认任务链')
    return response.json() as Promise<TaskChain>
  },
  async replaceCurrent(chainId: string, stepId: string): Promise<TaskChain> {
    const response = await fetch(`/api/task-chains/${encodeURIComponent(chainId)}/current`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stepId }) })
    if (!response.ok) throw new Error('暂时无法切换任务')
    return response.json() as Promise<TaskChain>
  },
  async completeCurrent(chainId: string, itemId: string): Promise<TaskChain> {
    const response = await fetch(`/api/task-chains/${encodeURIComponent(chainId)}/complete-current`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ itemId }) })
    if (!response.ok) throw new Error('暂时无法完成待办')
    return response.json() as Promise<TaskChain>
  },
  async next(chainId: string): Promise<TaskChain> {
    const response = await fetch(`/api/task-chains/${encodeURIComponent(chainId)}/next`, { method: 'POST' })
    if (!response.ok) throw new Error('暂时无法切换待办')
    return response.json() as Promise<TaskChain>
  },
}

export interface TaskChain {
  id: string; goalId: string; goalTitle: string; status: 'suggested' | 'active' | 'completed'
  currentItemId: string | null
  steps: Array<{ id: string; position: number; title: string; status: 'pending' | 'current' | 'completed' | 'skipped'; sources: Array<{ itemId: string; title: string; sourceUrl: string; completed: boolean }> }>
}
