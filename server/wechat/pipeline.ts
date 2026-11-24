import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decryptDatabaseSet, type WechatDecryptor } from './decrypt'
import {
  copyWechatSnapshot,
  resolveWechatDatabaseSet,
  type WechatSnapshot,
} from './snapshot'
import {
  syncOnce,
  type WechatSyncOutcome,
  type WechatSyncPreparedData,
  type WechatSyncStore,
} from './sync'

async function privateDirectory(prefix: string) {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  await chmod(directory, 0o700)
  return directory
}

/**
 * One full read-only poll: snapshot encrypted databases, decrypt and validate
 * copies, then read only the authorized conversation and persist new messages.
 * Every temporary directory (encrypted copies and plaintext) is removed before
 * the promise settles.
 */
export async function pollWechatOnce(options: {
  accountDirectory: string
  authorizedGroup: string
  store: WechatSyncStore
  decryptor: WechatDecryptor
  now?: () => Date
  lookbackSeconds?: number
  limit?: number
}): Promise<WechatSyncOutcome> {
  return syncOnce({
    authorizationKey: options.authorizedGroup,
    store: options.store,
    now: options.now,
    lookbackSeconds: options.lookbackSeconds,
    limit: options.limit,
    prepare: async (): Promise<WechatSyncPreparedData> => {
      const set = await resolveWechatDatabaseSet(options.accountDirectory)
      const directories: string[] = []
      let plainDirectory: string | null = null
      try {
        const snapshots: WechatSnapshot[] = []
        const snapshot = async (databasePath: string, targetName: string) => {
          const captured = await copyWechatSnapshot({ databasePath, targetName })
          directories.push(captured.directory)
          snapshots.push(captured)
          return captured
        }

        const contact = await snapshot(set.contact, 'contact')
        const session = await snapshot(set.session, 'session')
        const messages: string[] = []
        for (let index = 0; index < set.messages.length; index++) {
          const captured = await snapshot(set.messages[index], `message_${index}`)
          messages.push(captured.files.database)
        }

        plainDirectory = await privateDirectory('zhiliao-wechat-plain-')
        const plain = await decryptDatabaseSet(options.decryptor, {
          contact: contact.files.database,
          session: session.files.database,
          messages,
        }, plainDirectory)

        return {
          contactDatabasePath: plain.contact,
          messageDatabasePaths: plain.messages,
          pages: plain.pages,
          walFrames: plain.walFrames,
          decryptMode: plain.mode,
          cleanup: async () => {
            await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true })))
            if (plainDirectory) await rm(plainDirectory, { recursive: true, force: true })
          },
        }
      } catch (error) {
        await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true }).catch(() => undefined)))
        if (plainDirectory) await rm(plainDirectory, { recursive: true, force: true }).catch(() => undefined)
        throw error
      }
    },
  })
}

export async function pollWechatLoop(options: {
  accountDirectory: string
  authorizedGroup: string
  store: WechatSyncStore
  decryptor: WechatDecryptor
  intervalMs: number
  onOutcome?: (outcome: WechatSyncOutcome) => void
  onError?: (error: unknown) => void
  signal?: AbortSignal
}) {
  const interval = Math.max(1000, options.intervalMs)
  let stopped = false
  const stop = () => { stopped = true }
  options.signal?.addEventListener('abort', stop, { once: true })
  while (!stopped) {
    try {
      const outcome = await pollWechatOnce(options)
      options.onOutcome?.(outcome)
    } catch (error) {
      options.onError?.(error)
    }
    if (stopped) break
    await new Promise((resolve) => setTimeout(resolve, interval))
  }
}
