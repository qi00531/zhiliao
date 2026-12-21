import type { OfficialAccountRepository } from './repository'
import {
  latestOfficialAccountCursors,
  listOfficialAccounts,
  readOfficialNotifications,
} from './reader'
import type { PreparedOfficialAccountSnapshot } from './snapshot'

type SyncRepository = Pick<OfficialAccountRepository,
  'upsertDiscoveredAccounts' | 'getSelectedWithCursors' | 'setSelected' | 'ingestNotifications' | 'recordPoll'>

export type OfficialAccountSyncOutcome = {
  status: 'awaiting_selection' | 'baselined' | 'idle' | 'ingested'
  accountsSeen: number
  notificationsSeen: number
  articlesIngested: number
  decryptMode: 'full' | 'incremental' | 'plain_snapshot'
  walFrames: number
  walCommitted: number
}

export async function syncOfficialAccountsOnce(options: {
  prepare(): Promise<PreparedOfficialAccountSnapshot>
  repository: SyncRepository
  now?: () => Date
  lookbackSeconds?: number
  limit?: number
  listAccounts?: typeof listOfficialAccounts
  latestCursors?: typeof latestOfficialAccountCursors
  readNotifications?: typeof readOfficialNotifications
}): Promise<OfficialAccountSyncOutcome> {
  const prepared = await options.prepare()
  const now = options.now?.() ?? new Date()
  try {
    const candidates = (options.listAccounts ?? listOfficialAccounts)(prepared.contactDatabasePath, prepared.bizDatabasePaths)
    await options.repository.upsertDiscoveredAccounts(candidates)
    const selected = await options.repository.getSelectedWithCursors()
    const common = {
      accountsSeen: candidates.length,
      decryptMode: prepared.decryptMode,
      walFrames: prepared.walFrames,
      walCommitted: prepared.walCommitted,
    }
    if (selected.length === 0) {
      const outcome = { status: 'awaiting_selection' as const, notificationsSeen: 0, articlesIngested: 0, ...common }
      await options.repository.recordPoll(outcome)
      return outcome
    }
    const missing = selected.filter((account) => account.cursor === null).map((account) => account.accountId)
    if (missing.length) {
      const latest = (options.latestCursors ?? latestOfficialAccountCursors)(prepared.bizDatabasePaths, missing)
      for (const accountId of missing) {
        const cursor = latest.get(accountId) ?? { receivedAtSeconds: Math.floor(now.getTime() / 1000), localId: 0 }
        await options.repository.setSelected(accountId, true, cursor)
      }
      const outcome = { status: 'baselined' as const, notificationsSeen: 0, articlesIngested: 0, ...common }
      await options.repository.recordPoll(outcome)
      return outcome
    }
    const cursors = new Map(selected.map((account) => [account.accountId, account.cursor!]))
    const baselines = new Map(selected.flatMap((account) => account.baseline ? [[account.accountId, account.baseline] as const] : []))
    const read = (options.readNotifications ?? readOfficialNotifications)({
      bizDbs: prepared.bizDatabasePaths,
      accountIds: selected.map((account) => account.accountId),
      cursors,
      baselines,
      lookbackSeconds: options.lookbackSeconds ?? 300,
      limit: options.limit ?? 1_000,
    })
    const stored = await options.repository.ingestNotifications(read.notifications, read.nextCursors, now)
    const outcome = {
      status: stored.inserted ? 'ingested' as const : 'idle' as const,
      notificationsSeen: read.notifications.length,
      articlesIngested: stored.inserted,
      ...common,
    }
    await options.repository.recordPoll(outcome)
    return outcome
  } catch (error) {
    await Promise.resolve(options.repository.recordPoll({
      status: 'failed', decryptMode: prepared.decryptMode, walFrames: prepared.walFrames,
      walCommitted: prepared.walCommitted,
      error: error instanceof Error ? error.message : 'unknown',
    })).catch(() => undefined)
    throw error
  } finally {
    await prepared.cleanup()
  }
}
