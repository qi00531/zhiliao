import type { GoalRepository } from './repository'
import type { TaskStepInput } from './types'
import type { CollectionCandidate } from './plan'

export class GoalError extends Error { constructor(readonly code:string,message:string){super(message)} }
export function createGoalService(repository:GoalRepository, planner?: (goal:string,items:CollectionCandidate[])=>Promise<{steps:TaskStepInput[];matched:number;scanned:number}>){
  const mapped=async<T>(operation:()=>Promise<T>)=>{try{return await operation()}catch(error){
    const code=error instanceof Error?error.message:'GOAL_ERROR'
    if(['GOAL_NOT_FOUND','CHAIN_NOT_CONFIRMABLE','STEP_NOT_FOUND','CURRENT_SOURCE_NOT_FOUND'].includes(code)) throw new GoalError(code,code)
    throw error
  }}
  return {
    create:(title:string)=>repository.createGoal(title), list:()=>repository.listGoals(), getChain:(id:string)=>repository.getChain(id),
    listChains:(goalId:string)=>repository.listChains(goalId),
    async generate(goalId:string){
      if (!planner) throw new GoalError('AI_NOT_CONFIGURED','尚未配置模型')
      const goal=(await repository.listGoals()).find((item)=>item.id===goalId)
      if (!goal) throw new GoalError('GOAL_NOT_FOUND','目标不存在')
      const items=await repository.listCollectionItems()
      const result=await planner(goal.title,items)
      return { chain:result.steps.length ? await repository.createSuggestedChain(goalId,result.steps) : null,
        matched:result.matched,scanned:result.scanned }
    },
    suggest:(goalId:string,steps:TaskStepInput[])=>mapped(()=>repository.createSuggestedChain(goalId,steps)),
    confirm:(id:string)=>mapped(()=>repository.confirmChain(id)),
    replaceCurrent:(chainId:string,stepId:string)=>mapped(()=>repository.replaceCurrent(chainId,stepId)),
    completeCurrentSource:(chainId:string,itemId:string)=>mapped(()=>repository.completeCurrentSource(chainId,itemId)),
    advanceCurrentSource:(chainId:string)=>mapped(()=>repository.advanceCurrentSource(chainId)),
  }
}
export type GoalService=ReturnType<typeof createGoalService>

