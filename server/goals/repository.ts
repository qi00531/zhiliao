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

  async listActiveGoalTitles(): Promise<Array<{ id: string; title: string }>> {
    const result = await this.pool.query(
      `select id,title from goals where workspace_id=$1 and status='active' order by created_at,id`,
      [this.workspaceId],
    )
    return result.rows.map((row) => ({ id: row.id as string, title: row.title as string }))
  }

  async listCollectionItems() {
    const result = await this.pool.query(`select i.id,i.title,i.description,i.source_url,i.creator_name,
      array_agg(distinct s.collection_kind) kinds
      from collection_items i join collection_source_items si on si.item_id=i.id
      join collection_sources s on s.id=si.source_id
      where i.workspace_id=$1 and s.workspace_id=$1 and s.collection_kind in ('favorites','likes')
      group by i.id order by max(i.last_seen_at) desc limit 2000`, [this.workspaceId])
    return result.rows.map((row) => ({ id: row.id as string, title: row.title as string,
      description: row.description as string, sourceUrl: row.source_url as string,
      creatorName: row.creator_name as string, kinds: row.kinds as string[] }))
  }

  async listChains(goalId:string) {
    const result=await this.pool.query('select id from task_chains where workspace_id=$1 and goal_id=$2 order by created_at desc limit 10',[this.workspaceId,goalId])
    return (await Promise.all(result.rows.map((row)=>this.getChain(row.id)))).filter((chain):chain is TaskChainDetail=>Boolean(chain))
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
    for(const [position,itemId] of [...new Set(input.itemIds)].entries()) await client.query(
      `insert into task_step_sources (step_id,item_id,position)
       select $1,id,$4 from collection_items where id=$2 and workspace_id=$3 on conflict do nothing`,[step.rows[0].id,itemId,this.workspaceId,position])
  }

  async confirmChain(id:string) {
    const client=await this.pool.connect()
    try {
      await client.query('begin')
      const chain=await client.query("update task_chains set status='active',confirmed_at=now() where id=$1 and workspace_id=$2 and status='suggested' returning id",[id,this.workspaceId])
      if(!chain.rowCount) throw new Error('CHAIN_NOT_CONFIRMABLE')
      await client.query("update task_chain_steps set status='current' where chain_id=$1 and position=(select min(position) from task_chain_steps where chain_id=$1)",[id])
      await client.query(`update task_chains set current_item_id=(select ss.item_id from task_chain_steps s
        join task_step_sources ss on ss.step_id=s.id where s.chain_id=$1 order by s.position,ss.position,ss.item_id limit 1)
        where id=$1`,[id])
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
      await client.query(`update task_chains set current_item_id=(select item_id from task_step_sources
        where step_id=$2 order by (completed_at is not null),position,item_id limit 1) where id=$1`,[chainId,stepId])
      await client.query('commit')
      return this.getChain(chainId)
    }catch(error){await client.query('rollback');throw error}finally{client.release()}
  }

  async completeCurrentSource(chainId:string,itemId:string){
    const client=await this.pool.connect()
    try{
      await client.query('begin')
      const valid=await client.query(`select c.id from task_chains c join task_chain_steps s on s.chain_id=c.id and s.status='current'
        join task_step_sources ss on ss.step_id=s.id and ss.item_id=$2
        where c.id=$1 and c.workspace_id=$3 and c.status='active' and c.current_item_id=$2`,[chainId,itemId,this.workspaceId])
      if(!valid.rowCount)throw new Error('CURRENT_SOURCE_NOT_FOUND')
      await client.query(`update task_step_sources set completed_at=coalesce(completed_at,now())
        where step_id=(select id from task_chain_steps where chain_id=$1 and status='current') and item_id=$2`,[chainId,itemId])
      await client.query('commit')
      return this.getChain(chainId)
    }catch(error){await client.query('rollback');throw error}finally{client.release()}
  }

  async advanceCurrentSource(chainId:string){
    const client=await this.pool.connect()
    try{
      await client.query('begin')
      const chain=await client.query("select id from task_chains where id=$1 and workspace_id=$2 and status='active' for update",[chainId,this.workspaceId])
      if(!chain.rowCount)throw new Error('CHAIN_NOT_CONFIRMABLE')
      const current=await client.query(`select s.position step_position,ss.position source_position from task_chains c
        join task_chain_steps s on s.chain_id=c.id and s.status='current'
        join task_step_sources ss on ss.step_id=s.id and ss.item_id=c.current_item_id where c.id=$1`,[chainId])
      const next=await client.query(`select s.id step_id,ss.item_id from task_chain_steps s join task_step_sources ss on ss.step_id=s.id
        where s.chain_id=$1 and ss.completed_at is null
        order by case when s.position>$2 or (s.position=$2 and ss.position>$3) then 0 else 1 end,
        s.position,ss.position,ss.item_id limit 1`,[chainId,current.rows[0]?.step_position??-1,current.rows[0]?.source_position??-1])
      if(next.rowCount){
        await client.query("update task_chain_steps set status=case when id=$2 then 'current' else 'pending' end where chain_id=$1",[chainId,next.rows[0].step_id])
        await client.query('update task_chains set current_item_id=$2 where id=$1',[chainId,next.rows[0].item_id])
      }else{
        await client.query("update task_chain_steps set status='completed' where chain_id=$1",[chainId])
        await client.query("update task_chains set status='completed',current_item_id=null where id=$1",[chainId])
      }
      await client.query('commit')
      return this.getChain(chainId)
    }catch(error){await client.query('rollback');throw error}finally{client.release()}
  }

  async getChain(id:string):Promise<TaskChainDetail|null>{
    const chain=await this.pool.query(`select c.id,c.goal_id,c.status,c.current_item_id,g.title goal_title from task_chains c join goals g on g.id=c.goal_id
      where c.id=$1 and c.workspace_id=$2`,[id,this.workspaceId])
    if(!chain.rowCount)return null
    const steps=await this.pool.query(`select s.id,s.position,s.title,s.status,coalesce(json_agg(json_build_object(
      'itemId',i.id,'title',i.title,'sourceUrl',i.source_url,'completed',ss.completed_at is not null)
      order by ss.position,ss.item_id) filter(where i.id is not null),'[]') sources
      from task_chain_steps s left join task_step_sources ss on ss.step_id=s.id left join collection_items i on i.id=ss.item_id
      where s.chain_id=$1 group by s.id order by s.position`,[id])
    const row=chain.rows[0]
    return {id:row.id,goalId:row.goal_id,goalTitle:row.goal_title,status:row.status,currentItemId:row.current_item_id,steps:steps.rows.map(s=>({
      id:s.id,position:s.position,title:s.title,status:s.status,sources:s.sources,
    }))}
  }
}

