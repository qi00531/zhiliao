import type { GoalRepository } from './repository'
import type { TaskStepInput } from './types'

export class GoalError extends Error { constructor(readonly code:string,message:string){super(message)} }
export function createGoalService(repository:GoalRepository){
  const mapped=async<T>(operation:()=>Promise<T>)=>{try{return await operation()}catch(error){
    const code=error instanceof Error?error.message:'GOAL_ERROR'
    if(['GOAL_NOT_FOUND','CHAIN_NOT_CONFIRMABLE','STEP_NOT_FOUND'].includes(code)) throw new GoalError(code,code)
    throw error
  }}
  return {
    create:(title:string)=>repository.createGoal(title), list:()=>repository.listGoals(), getChain:(id:string)=>repository.getChain(id),
    suggest:(goalId:string,steps:TaskStepInput[])=>mapped(()=>repository.createSuggestedChain(goalId,steps)),
    confirm:(id:string)=>mapped(()=>repository.confirmChain(id)),
    replaceCurrent:(chainId:string,stepId:string)=>mapped(()=>repository.replaceCurrent(chainId,stepId)),
  }
}
export type GoalService=ReturnType<typeof createGoalService>

