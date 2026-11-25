export interface TaskStepInput { title: string; itemIds: string[] }
export interface TaskChainDetail {
  id: string; goalId: string; goalTitle: string; status: 'suggested'|'active'|'completed'
  currentItemId: string | null
  steps: Array<{ id: string; position: number; title: string; status: 'pending'|'current'|'completed'|'skipped'; sources: Array<{ itemId:string; title:string; sourceUrl:string; completed:boolean }> }>
}

