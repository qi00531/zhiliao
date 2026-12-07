import { createPool } from '../../db/pool'
import { InformationRepository } from '../../information/repository'
import { readWechatConfig, resolveConfiguredAccount } from '../config'
import { WindowsKeyHelperDecryptor } from '../decrypt'
import { createOfficialAccountPoller } from './poller'
import { OfficialAccountRepository } from './repository'
import { prepareOfficialAccountSnapshot } from './snapshot'
import { syncOfficialAccountsOnce, type OfficialAccountSyncOutcome } from './sync'

function safeErrorCode(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (message.includes('WECHAT_')) return 'not_configured'
  if (message.includes('decryption failed')) return 'decrypt_failed'
  return 'poll_failed'
}

function summary(outcome: OfficialAccountSyncOutcome, delayMs: number) {
  return {
    status: outcome.status,
    accountsSeen: outcome.accountsSeen,
    notificationsSeen: outcome.notificationsSeen,
    articlesIngested: outcome.articlesIngested,
    delayMs,
    decryptMode: outcome.decryptMode,
  }
}

async function main() {
  const config = readWechatConfig(process.env)
  if (!config.keyHelperPath) throw new Error('WECHAT_KEY_HELPER is required')
  if (!config.stateDirectory) throw new Error('WECHAT_STATE_DIR is required')
  const accountDirectory = await resolveConfiguredAccount(config)
  const pool = createPool()
  const information = new InformationRepository(pool)
  const repository = new OfficialAccountRepository(pool, information)
  const decryptor = new WindowsKeyHelperDecryptor({
    helperPath: config.keyHelperPath,
    stateDirectory: config.stateDirectory,
  })
  const run = async () => syncOfficialAccountsOnce({
    prepare: () => prepareOfficialAccountSnapshot({ accountDirectory, decryptor }),
    repository,
  })
  try {
    if (!process.argv.includes('--loop')) {
      console.log(JSON.stringify(summary(await run(), 0)))
      return
    }
    const poller = createOfficialAccountPoller({
      run: async () => console.log(JSON.stringify(summary(await run(), config.officialAccountPollIntervalMs))),
      intervalMs: config.officialAccountPollIntervalMs,
      onError: (error) => console.error(JSON.stringify({ status: 'failed', error: safeErrorCode(error) })),
    })
    const stopped = new Promise<void>((resolve) => {
      const stop = () => { poller.stop(); resolve() }
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)
    })
    poller.start()
    await stopped
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  console.error(JSON.stringify({ status: 'failed', error: safeErrorCode(error) }))
  process.exitCode = 1
})
