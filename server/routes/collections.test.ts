// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app'

const base = { service: { connectFeed: vi.fn(), refreshSource: vi.fn() }, repository: {
  listSources: vi.fn(async()=>[]), listVisibleItems: vi.fn(async()=>[]), getItemWithEvidence: vi.fn(async()=>null),
  updateSourceSettings: vi.fn(), checkHealth: vi.fn(async()=>true),
} }

describe('collection ingestion route', () => {
  it('requires the installation key and accepts a bounded batch', async () => {
    const ingest = vi.fn(async () => ({ sourceId: 'source-1', received: 1, created: 1 }))
    const app = buildApp({ ...base, collections: { service: { ingest }, installationKey: 'local-secret' }, startWorker: false })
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
    const app = buildApp({ ...base, collections: { service: { ingest: vi.fn() }, installationKey: 'k' }, startWorker: false })
    const response = await app.inject({ method:'POST',url:'/api/collections/ingest',headers:{'x-zhiliao-key':'k'},payload:{
      platform:'unknown',collectionKind:'favorites',externalKey:'mine',items:[{platformItemId:'1',title:'x',sourceUrl:'https://example.com'}],
    } })
    expect(response.statusCode).toBe(400)
    await app.close()
  })
})

