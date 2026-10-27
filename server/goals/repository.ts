import type { Pool, PoolClient } from 'pg'
import type { TaskChainDetail, TaskStepInput } from './types'

export class GoalRepository {
  constructor(private readonly pool: Pool, private readonly workspaceId='default') {}

  async createGoal(title:string) {
    const result=await this.pool.query('insert into goals (workspace_id,title) values ($1,$2) returning id,title,status',[this.workspaceId,title])
    return result.rows[0]
  }

  async listGoals() {
    const result=await this.pool.query('select id,title,status from goals where workspace_id=$1 order by created_at desc',[this.workspaceId])
    return result.rows
  }

  async createSuggestedChain(goalId:string, steps:TaskStepInput[]) {
    const client=await this.pool.connect()
    try {
      await client.query('begin')
      const goal=await client.query('select id from goals where id=$1 and workspace_id=$2',[goalId,this.workspaceId])
      if(!goal.rowCount) throw new Error('GOAL_NOT_FOUND')
      const chain=await client.query("insert into task_chains (workspace_id,goal_id,status) values ($1,$2,'suggested') returning id",[this.workspaceId,goalId])
      for(let index=0;index<steps.length;index++) await this.insertStep(client,chain.rows[0].id,index,steps[index])
      await client.query('commit')
      return this.getChain(chain.rows[0].id)
    } catch(error){await client.query('rollback');throw error} finally{client.release()}
  }

  private async insertStep(client:PoolClient,chainId:string,position:number,input:TaskStepInput){
    const step=await client.query('insert into task_chain_steps (chain_id,position,title) values ($1,$2,$3) returning id',[chainId,position,input.title])
    for(const itemId of [...new Set(input.itemIds)]) await client.query(
      `insert into task_step_sources (step_id,item_id)
       select $1,id from collection_items where id=$2 and workspace_id=$3 on conflict do nothing`,[step.rows[0].id,itemId,this.workspaceId])
  }

  async confirmChain(id:string) {
    const client=await this.pool.connect()
    try {
      await client.query('begin')
      const chain=await client.query("update task_chains set status='active',confirmed_at=now() where id=$1 and workspace_id=$2 and status='suggested' returning id",[id,this.workspaceId])
      if(!chain.rowCount) throw new Error('CHAIN_NOT_CONFIRMABLE')
      await client.query("update task_chain_steps set status='current' where chain_id=$1 and position=(select min(position) from task_chain_steps where chain_id=$1)",[id])
      await client.query('commit')
      return this.getChain(id)
    }catch(error){await client.query('rollback');throw error}finally{client.release()}
  }

  async replaceCurrent(chainId:string,stepId:string){
    const client=await this.pool.connect()
    try{
      await client.query('begin')
      const valid=await client.query(`select s.id from task_chain_steps s join task_chains c on c.id=s.chain_id
        where s.id=$1 and c.id=$2 and c.workspace_id=$3 and c.status='active'`,[stepId,chainId,this.workspaceId])
      if(!valid.rowCount) throw new Error('STEP_NOT_FOUND')
      await client.query("update task_chain_steps set status='pending' where chain_id=$1 and status='current'",[chainId])
      await client.query("update task_chain_steps set status='current' where id=$1",[stepId])
      await client.query('commit')
      return this.getChain(chainId)
    }catch(error){await client.query('rollback');throw error}finally{client.release()}
  }

  async getChain(id:string):Promise<TaskChainDetail|null>{
    const chain=await this.pool.query(`select c.id,c.goal_id,c.status,g.title goal_title from task_chains c join goals g on g.id=c.goal_id
      where c.id=$1 and c.workspace_id=$2`,[id,this.workspaceId])
    if(!chain.rowCount)return null
    const steps=await this.pool.query(`select s.id,s.position,s.title,s.status,coalesce(json_agg(json_build_object(
      'itemId',i.id,'title',i.title,'sourceUrl',i.source_url)) filter(where i.id is not null),'[]') sources
      from task_chain_steps s left join task_step_sources ss on ss.step_id=s.id left join collection_items i on i.id=ss.item_id
      where s.chain_id=$1 group by s.id order by s.position`,[id])
    const row=chain.rows[0]
    return {id:row.id,goalId:row.goal_id,goalTitle:row.goal_title,status:row.status,steps:steps.rows.map(s=>({
      id:s.id,position:s.position,title:s.title,status:s.status,sources:s.sources,
    }))}
  }
}

