// @vitest-environment node
import {randomUUID} from 'node:crypto'
import {afterAll,beforeAll,describe,expect,it} from 'vitest'
import {createPool} from '../db/pool'
import {migrate} from '../db/migrate'
import {CollectionRepository} from './repository'
const databaseUrl=process.env.TEST_DATABASE_URL
const describeDatabase=databaseUrl?describe:describe.skip
describeDatabase('collection repository',()=>{
 const pool=databaseUrl?createPool(databaseUrl):null;const workspaceId=`collection-test-${randomUUID()}`
 beforeAll(async()=>{await migrate(pool!)})
 afterAll(async()=>{await pool!.query('delete from collection_sources where workspace_id=$1',[workspaceId]);await pool!.query('delete from collection_items where workspace_id=$1',[workspaceId]);await pool!.end()})
 it('upserts one platform item across repeated collection syncs',async()=>{
  const repository=new CollectionRepository(pool!,workspaceId)
  const batch={platform:'douyin' as const,collectionKind:'favorites' as const,externalKey:'self',items:[{platformItemId:'video-1',title:'第一版',sourceUrl:'https://www.douyin.com/video/video-1'}]}
  expect(await repository.ingest(batch)).toMatchObject({received:1,created:1})
  expect(await repository.ingest({...batch,items:[{...batch.items[0],title:'更新标题'}]})).toMatchObject({received:1,created:0})
  const rows=await pool!.query('select title from collection_items where workspace_id=$1',[workspaceId])
  expect(rows.rows).toEqual([{title:'更新标题'}])
 })
})

