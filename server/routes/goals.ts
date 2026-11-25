import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { GoalError, type GoalService } from '../goals/service'

const title=z.object({title:z.string().trim().min(1).max(200)})
const suggestion=z.object({steps:z.array(z.object({title:z.string().trim().min(1).max(300),itemIds:z.array(z.string().uuid()).max(20)})).min(1).max(30)})

export async function registerGoalRoutes(app:FastifyInstance,goals:GoalService){
  app.get('/api/goals',async()=>({goals:await goals.list()}))
  app.get<{Params:{id:string}}>('/api/goals/:id/task-chains',async(request)=>({chains:await goals.listChains(request.params.id)}))
  app.post<{Params:{id:string}}>('/api/goals/:id/generate',async(request,reply)=>handle(reply,async()=>reply.send(await goals.generate(request.params.id))))
  app.post('/api/goals',async(request,reply)=>{const parsed=title.safeParse(request.body);if(!parsed.success)return reply.status(400).send({error:{code:'INVALID_GOAL'}});return reply.status(201).send(await goals.create(parsed.data.title))})
  app.get<{Params:{id:string}}>('/api/task-chains/:id',async(request,reply)=>{const chain=await goals.getChain(request.params.id);return chain??reply.status(404).send({error:{code:'CHAIN_NOT_FOUND'}})})
  app.post<{Params:{id:string}}>('/api/goals/:id/task-chains',async(request,reply)=>handle(reply,async()=>{const parsed=suggestion.safeParse(request.body);if(!parsed.success)return reply.status(400).send({error:{code:'INVALID_TASK_CHAIN'}});return reply.status(201).send(await goals.suggest(request.params.id,parsed.data.steps))}))
  app.post<{Params:{id:string}}>('/api/task-chains/:id/confirm',async(request,reply)=>handle(reply,async()=>reply.send(await goals.confirm(request.params.id))))
  app.post<{Params:{id:string}}>('/api/task-chains/:id/current',async(request,reply)=>handle(reply,async()=>{const parsed=z.object({stepId:z.string().uuid()}).safeParse(request.body);if(!parsed.success)return reply.status(400).send({error:{code:'INVALID_STEP'}});return reply.send(await goals.replaceCurrent(request.params.id,parsed.data.stepId))}))
  app.post<{Params:{id:string}}>('/api/task-chains/:id/complete-current',async(request,reply)=>handle(reply,async()=>{const parsed=z.object({itemId:z.string().uuid()}).safeParse(request.body);if(!parsed.success)return reply.status(400).send({error:{code:'INVALID_SOURCE'}});return reply.send(await goals.completeCurrentSource(request.params.id,parsed.data.itemId))}))
  app.post<{Params:{id:string}}>('/api/task-chains/:id/next',async(request,reply)=>handle(reply,async()=>reply.send(await goals.advanceCurrentSource(request.params.id))))
}
async function handle(reply:any,operation:()=>Promise<any>){try{return await operation()}catch(error){if(error instanceof GoalError)return reply.status(409).send({error:{code:error.code,message:error.message}});throw error}}

