// @vitest-environment node
import {describe,expect,it,vi} from 'vitest'
import {buildApp} from '../app'
const base={service:{connectFeed:vi.fn(),refreshSource:vi.fn()},repository:{listSources:vi.fn(async()=>[]),listVisibleItems:vi.fn(async()=>[]),getItemWithEvidence:vi.fn(async()=>null),updateSourceSettings:vi.fn(),checkHealth:vi.fn(async()=>true)}}
describe('goal task-chain routes',()=>{
 it('creates a goal and keeps suggested chains inactive until confirmation',async()=>{
  const chain={id:'chain-1',goalId:'goal-1',goalTitle:'学会摄影',status:'suggested' as const,currentItemId:null,steps:[]}
  const goals={create:vi.fn(async()=>({id:'goal-1',title:'学会摄影',status:'active'})),list:vi.fn(async()=>[]),getChain:vi.fn(async()=>chain),listChains:vi.fn(async()=>[chain]),generate:vi.fn(async()=>({chain,matched:1,scanned:2})),suggest:vi.fn(async()=>chain),confirm:vi.fn(async()=>({...chain,status:'active' as const})),replaceCurrent:vi.fn(),completeCurrentSource:vi.fn(async()=>chain),advanceCurrentSource:vi.fn(async()=>chain)}
  const app=buildApp({...base,goals,startWorker:false})
  expect((await app.inject({method:'POST',url:'/api/goals',payload:{title:'学会摄影'}})).statusCode).toBe(201)
  const suggested=await app.inject({method:'POST',url:'/api/goals/goal-1/task-chains',payload:{steps:[{title:'理解曝光',itemIds:[]}]}})
  expect(suggested.json().status).toBe('suggested')
  expect((await app.inject({method:'POST',url:'/api/goals/goal-1/generate'})).json().chain.status).toBe('suggested')
  expect((await app.inject({method:'POST',url:'/api/task-chains/chain-1/confirm'})).json().status).toBe('active')
  await app.close()
 })
})

