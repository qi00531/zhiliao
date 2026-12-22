// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app'
import type { CollectionService } from '../collections/service'

const base = { service: { connectFeed: vi.fn(), refreshSource: vi.fn() }, repository: {
  listSources: vi.fn(async()=>[]), listVisibleItems: vi.fn(async()=>[]), getItemWithEvidence: vi.fn(async()=>null),
  updateSourceSettings: vi.fn(), checkHealth: vi.fn(async()=>true),
} }
const collectionService = (ingest: CollectionService['ingest']) => ({
  ingest,
  status: vi.fn(async () => ({ configured: true, sourceCount: 0, itemCount: 0 })),
  listItems: vi.fn(async () => []),
})

describe('collection ingestion route', () => {
  it('requires the installation key and accepts a bounded batch', async () => {
    const ingest = vi.fn(async () => ({ sourceId: 'source-1', received: 1, created: 1 }))
    const app = buildApp({ ...base, collections: { service: collectionService(ingest), installationKey: 'local-secret' }, startWorker: false })
    const payload = { platform: 'douyin', collectionKind: 'favorites', externalKey: 'mine', items: [
      { platformItemId: '1', title: '动作', sourceUrl: 'https://www.douyin.com/video/1' },
    ] }
    expect((await app.inject({ method:'POST',url:'/api/collections/ingest',payload })).statusCode).toBe(401)
    const accepted = await app.inject({ method:'POST',url:'/api/collections/ingest',payload,headers:{'x-zhiliao-key':'local-secret'} })
    expect(accepted.statusCode).toBe(202)
    expect(accepted.json()).toMatchObject({ received: 1, created: 1 })
    expect(ingest).toHaveBeenCalledOnce()
    await app.close()
  })

  it('rejects unsupported platforms', async () => {
    const app = buildApp({ ...base, collections: { service: collectionService(vi.fn(async () => ({ sourceId: 'source-1', received: 0, created: 0 }))), installationKey: 'k' }, startWorker: false })
    const response = await app.inject({ method:'POST',url:'/api/collections/ingest',headers:{'x-zhiliao-key':'k'},payload:{
      platform:'unknown',collectionKind:'favorites',externalKey:'mine',items:[{platformItemId:'1',title:'x',sourceUrl:'https://example.com'}],
    } })
    expect(response.statusCode).toBe(400)
    await app.close()
  })

  it('reports the real collection connection and restores stored content', async () => {
    const status = vi.fn(async () => ({ configured: true, sourceCount: 4, itemCount: 1031 }))
    const listItems = vi.fn(async () => [{
      id: 'item-1', platform: 'xiaohongshu', title: '产品分析', creatorName: '作者', imageUrl: null, publishedAt: null, description: '',
      sourceUrl: 'https://www.xiaohongshu.com/explore/1', kinds: ['favorites', 'likes'],
    }])
    const app = buildApp({
      ...base,
      collections: { service: { ingest: vi.fn(), status, listItems }, installationKey: 'local-secret' },
      startWorker: false,
    })

    const connection = await app.inject('/api/collections/status')
    expect(connection.statusCode).toBe(200)
    expect(connection.json()).toEqual({ configured: true, sourceCount: 4, itemCount: 1031 })

    const content = await app.inject('/api/collections/items?limit=50')
    expect(content.statusCode).toBe(200)
    expect(content.json().items).toEqual([expect.objectContaining({ title: '产品分析', kinds: ['favorites', 'likes'] })])
    expect(listItems).toHaveBeenCalledWith(50)
    await app.close()
  })
})

