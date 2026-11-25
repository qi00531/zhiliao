import { createPool } from '../db/pool'
import { readWechatConfig } from './config'
import { pollPlainWechatOnce } from './plain'
import { PostgresWechatStore } from './store'
import { setTimeout as delay } from 'node:timers/promises'

async function main() {
  const databasePath = process.env.WECHAT_PLAIN_DB
  const authorizedTable = process.env.WECHAT_AUTHORIZED_TABLE
  const contactDatabasePath = process.env.WECHAT_PLAIN_CONTACT_DB
  if (!databasePath) throw new Error('WECHAT_PLAIN_DB is required')
  const config = readWechatConfig(process.env)
  const group = config.authorizedGroup
  const pool = createPool()
  const store = new PostgresWechatStore(pool)
  try {
    let stopping = false
    process.once('SIGINT', () => { stopping = true })
    process.once('SIGTERM', () => { stopping = true })
    do {
      try {
        const outcome = await pollPlainWechatOnce({ databasePath, contactDatabasePath, authorizedTable, authorizedGroup: group, store })
        await store.recordRun(outcome.session.sessionId, outcome, 'plain_snapshot')
        if (!process.argv.includes('--loop') || outcome.status !== 'idle') {
          console.log(JSON.stringify({ status: outcome.status,
            messages: outcome.status === 'ingested' ? outcome.messages : 0,
            ingested: outcome.status === 'ingested' ? outcome.ingested : 0,
            source: 'user_provided_plaintext_snapshot' }))
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unknown'
        await store.recordRun(null, { status: 'failed', error: message }, 'plain_snapshot')
        if (!process.argv.includes('--loop')) throw error
        console.error(JSON.stringify({ status: 'failed', error: message }))
      }
      if (process.argv.includes('--loop') && !stopping) await delay(config.pollIntervalMs)
    } while (process.argv.includes('--loop') && !stopping)
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  console.error(JSON.stringify({ status: 'failed', error: error instanceof Error ? error.message : 'unknown' }))
  process.exitCode = 1
})
