import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, rm, stat, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { messageTableName, resolveAuthorizedSession } from './reader'
import { syncOnce, type WechatSyncOutcome, type WechatSyncStore } from './sync'

function authorizedSessionId(databasePath: string, groupName: string, configuredTable?: string, contactPath?: string) {
  if (configuredTable && !/^Msg_[0-9a-f]{32}$/.test(configuredTable)) throw new Error('Invalid authorized message table')
  const db = new DatabaseSync(databasePath, { readOnly: true })
  try {
    const view = db.prepare("select sql from sqlite_master where type='view' and name=?").get(groupName) as { sql: string } | undefined
    const viewTable = view?.sql?.match(/\bfrom\s+"(Msg_[0-9a-f]{32})"/i)?.[1]
    const contact = contactPath ? resolveAuthorizedSession(contactPath, groupName) : null
    if (contactPath && (!contact || !contact.username.endsWith('@chatroom'))) {
      throw new Error('Authorized group not found in contact snapshot')
    }
    const contactTable = contact ? messageTableName(contact.username) : undefined
    const candidates = [configuredTable, viewTable, contactTable].filter((value): value is string => Boolean(value))
    if (candidates.length === 0) throw new Error('Provide a verified group view, contact.db, or WECHAT_AUTHORIZED_TABLE')
    if (candidates.some((value) => value !== candidates[0])) throw new Error('Authorized group mapping mismatch')
    const tableName = candidates[0]
    if (!db.prepare("select 1 from sqlite_master where type='table' and name=?").get(tableName)) {
      throw new Error('Authorized message table missing')
    }
    const rows = db.prepare("select user_name from Name2Id where user_name like '%@chatroom'").all() as Array<{ user_name: string }>
    const matches = rows.filter(({ user_name }) =>
      `Msg_${createHash('md5').update(user_name).digest('hex')}` === tableName)
    if (matches.length !== 1) throw new Error('Authorized group ID could not be verified')
    if (contact && matches[0].user_name !== contact.username) throw new Error('Authorized group ID mismatch')
    return { sessionId: matches[0].user_name, matchedBy: contact?.matchedBy ?? 'manual' as const }
  } finally {
    db.close()
  }
}

export async function stablePlainCopy(source: string, directory: string) {
  const destination = join(directory, basename(source))
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await stat(source)
    await copyFile(source, destination)
    const after = await stat(source)
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) continue
    const db = new DatabaseSync(destination, { readOnly: true })
    try {
      const result = db.prepare('pragma quick_check').get() as { quick_check: string } | undefined
      if (result?.quick_check === 'ok') return destination
    } finally {
      db.close()
    }
  }
  throw new Error('Plaintext snapshot changed during copy or failed SQLite quick_check')
}

/** Reads only a user-provided decrypted snapshot. Never obtains a key or reads Weixin.exe. */
export async function pollPlainWechatOnce(options: {
  databasePath: string
  contactDatabasePath?: string
  authorizedTable?: string
  authorizedGroup: string
  store: WechatSyncStore
  now?: () => Date
}): Promise<WechatSyncOutcome> {
  return syncOnce({
    authorizationKey: options.authorizedGroup,
    store: options.store,
    now: options.now,
    lookbackSeconds: 300,
    prepare: async () => {
      const directory = await mkdtemp(join(tmpdir(), 'zhiliao-wechat-plain-input-'))
      await chmod(directory, 0o700)
      try {
        const copy = await stablePlainCopy(options.databasePath, directory)
        const contactCopy = options.contactDatabasePath
          ? await stablePlainCopy(options.contactDatabasePath, directory) : undefined
        const mapping = authorizedSessionId(copy, options.authorizedGroup, options.authorizedTable, contactCopy)
        return {
          sessionCandidate: {
            authorizationKey: options.authorizedGroup,
            sessionId: mapping.sessionId,
            displayName: options.authorizedGroup,
            matchedBy: mapping.matchedBy,
          },
          ...(contactCopy ? { contactDatabasePath: contactCopy } : {}),
          messageDatabasePaths: [copy],
          pages: (await stat(copy)).size / 4096,
          walFrames: 0,
          cleanup: () => rm(directory, { recursive: true, force: true }),
        }
      } catch (error) {
        await rm(directory, { recursive: true, force: true })
        throw error
      }
    },
  })
}
