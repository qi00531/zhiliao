import { createPool } from '../db/pool'
import { readWechatConfig, resolveConfiguredAccount } from './config'
import { WindowsKeyHelperDecryptor } from './decrypt'
import { pollWechatLoop, pollWechatOnce } from './pipeline'
import { PostgresWechatStore } from './store'
import type { WechatSyncOutcome } from './sync'

function summary(outcome: WechatSyncOutcome) {
  return {
    status: outcome.status,
    sessionId: outcome.session.sessionId,
    displayName: outcome.session.displayName,
    cursor: outcome.cursor,
    ...(outcome.status === 'ingested' ? {
      messages: outcome.messages,
      ingested: outcome.ingested,
      needsParser: outcome.needsParser,
      skipped: outcome.skipped,
      detectionDelayMs: outcome.detectionDelayMs,
    } : {}),
    pages: outcome.pages,
    walFrames: outcome.walFrames,
    ...(outcome.decryptMode ? { decryptMode: outcome.decryptMode } : {}),
  }
}

async function main() {
  const config = readWechatConfig(process.env)
  if (!config.keyHelperPath) {
    throw new Error('WECHAT_KEY_HELPER must point to the reviewed local key helper')
  }
  if (!config.stateDirectory) {
    throw new Error('WECHAT_STATE_DIR must point to a private local state directory')
  }
  const accountDirectory = await resolveConfiguredAccount(config)
  const pool = createPool()
  const store = new PostgresWechatStore(pool)
  const decryptor = new WindowsKeyHelperDecryptor({
    helperPath: config.keyHelperPath,
    stateDirectory: config.stateDirectory,
  })
  const options = {
    accountDirectory,
    authorizedGroup: config.authorizedGroup,
    store,
    decryptor,
    lookbackSeconds: 300,
  }

  try {
    if (process.argv.includes('--loop')) {
      const controller = new AbortController()
      process.once('SIGINT', () => controller.abort())
      process.once('SIGTERM', () => controller.abort())
      await pollWechatLoop({
        ...options,
        intervalMs: config.pollIntervalMs,
        signal: controller.signal,
        onOutcome: async (outcome) => {
          await store.recordRun(outcome.session.sessionId, outcome)
          console.log(JSON.stringify(summary(outcome)))
        },
        onError: async (error) => {
          const message = error instanceof Error ? error.message : 'unknown'
          await store.recordRun(null, { status: 'failed', error: message })
          console.error(JSON.stringify({ status: 'failed', error: message }))
        },
      })
    } else {
      const outcome = await pollWechatOnce(options)
      await store.recordRun(outcome.session.sessionId, outcome)
      console.log(JSON.stringify(summary(outcome)))
    }
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'unknown'
  console.error(JSON.stringify({ status: 'failed', error: message }))
  process.exitCode = 1
})
