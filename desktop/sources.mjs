import Fastify from 'fastify'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { stablePlainCopy, pollPlainWechatOnce } from '../server/wechat/plain'
import { PostgresWechatStore } from '../server/wechat/store'
import { syncOfficialAccountsOnce } from '../server/wechat/official-account/sync'
import { OfficialAccountRepository } from '../server/wechat/official-account/repository'
import { InformationRepository } from '../server/information/repository'

// Never expose the entire application or accept arbitrary proxy targets.
export async function listenForCollections(api, key, port = 8787) {
  const bridge = Fastify({ bodyLimit: 1024 * 1024 })
  bridge.addHook('onRequest', async (request, reply) => {
    if (!key || request.headers['x-zhiliao-key'] !== key) return reply.code(401).send()
  })
  for (const [method, url] of [
    ['POST', '/api/collections/ingest'], ['POST', '/api/following/posts'],
    ['GET', '/api/following/accounts'], ['POST', '/api/following/accounts'],
    ['GET', '/api/following/updates'],
  ]) {
    bridge.route({ method, url, handler: async (request, reply) => {
      const result = await api.inject({
        method, url, query: request.query, headers: { 'x-zhiliao-key': key }, payload: request.body,
      })
      return reply.code(result.statusCode).type('application/json').send(result.body)
    } })
  }
  await bridge.listen({ host: '127.0.0.1', port })
  return bridge
}

export function watchSnapshots(pool, settings) {
  const { WECHAT_PLAIN_DB: databasePath, WECHAT_AUTHORIZED_GROUP: authorizedGroup,
    WECHAT_PLAIN_CONTACT_DB: contactDatabasePath, WECHAT_PLAIN_BIZ_DB: biz } = settings
  const store = new PostgresWechatStore(pool)
  const repository = new OfficialAccountRepository(pool, new InformationRepository(pool))
  const states = {}
  const seen = new Map()
  async function changed(name, paths, run, failed) {
    try {
      const stamp = await Promise.all(paths.filter(Boolean).map(async path => {
        const file = await stat(path)
        return [file.size, file.mtimeMs]
      }))
      const signature = JSON.stringify(stamp)
      if (seen.get(name) === signature) return
      const result = await run()
      states[name] = result.status
      seen.set(name, signature)
    } catch {
      if (states[name] !== 'failed') await failed().catch(() => {})
      seen.delete(name)
      states[name] = 'failed'
    }
  }
  async function poll() {
    if (databasePath && authorizedGroup) {
      await changed('group', [databasePath, contactDatabasePath], async () => {
        const outcome = await pollPlainWechatOnce({ databasePath, authorizedGroup, contactDatabasePath, store })
        await store.recordRun(outcome.session.sessionId, outcome, 'plain_snapshot')
        return outcome
      }, () => store.recordRun(null, { status: 'failed', error: 'snapshot_unavailable' }, 'plain_snapshot'))
    }
    if (biz && contactDatabasePath) {
      await changed('official', [biz, contactDatabasePath], async () => {
        const dir = await mkdtemp(tmpdir() + '/zhiliao-biz-')
        try {
          const contacts = await stablePlainCopy(contactDatabasePath, dir)
          const messages = await stablePlainCopy(biz, dir)
          if (contacts === messages) throw Error('Snapshot names must be distinct')
          return await syncOfficialAccountsOnce({
            repository,
            prepare: async () => ({
              contactDatabasePath: contacts, bizDatabasePaths: [messages], decryptMode: 'plain_snapshot',
              walFrames: 0, walCommitted: 0, cleanup: async () => {},
            }),
          })
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      }, () => repository.recordPoll({ status: 'failed', decryptMode: 'plain_snapshot', error: 'snapshot_unavailable' }))
    }
  }
  let stopped = false
  let pending
  let timer
  function tick() {
    pending = poll().finally(() => {
      if (!stopped) timer = setTimeout(tick, 30000)
    })
  }
  tick()
  return { states, ready: pending, async stop() { stopped = true; clearTimeout(timer); await pending } }
}
