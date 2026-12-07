import { DatabaseSync } from 'node:sqlite'
import { findContactByUsername, messageTableName } from '../reader'
import { decodeOfficialAccountPayload } from './parser'
import type {
  OfficialAccountCandidate,
  OfficialAccountCursor,
  OfficialAccountNotification,
} from './types'

function quote(value: string) {
  if (!/^Msg_[0-9a-f]{32}$/.test(value)) throw new Error('invalid_official_account_table')
  return `"${value}"`
}

function tableNames(db: DatabaseSync) {
  return new Set((db.prepare("select name from sqlite_master where type='table' and name like 'Msg_%'").all() as Array<{ name: string }>).map((row) => row.name))
}

export function listOfficialAccounts(contactDb: string, bizDbs: string[]): OfficialAccountCandidate[] {
  const accounts = new Map<string, OfficialAccountCandidate>()
  for (const path of bizDbs) {
    const db = new DatabaseSync(path, { readOnly: true })
    try {
      const tables = tableNames(db)
      const rows = db.prepare('select user_name from Name2Id where is_session=1').all() as Array<{ user_name: string }>
      for (const row of rows) {
        if (typeof row.user_name !== 'string' || !tables.has(messageTableName(row.user_name))) continue
        const contact = findContactByUsername(contactDb, row.user_name)
        accounts.set(row.user_name, {
          accountId: row.user_name,
          displayName: contact?.displayName ?? row.user_name,
          hasMessageTable: true,
        })
      }
    } finally {
      db.close()
    }
  }
  return [...accounts.values()].sort((left, right) => left.displayName.localeCompare(right.displayName, 'zh-CN'))
}

interface RawRow {
  local_id: number
  server_id: string | null
  local_type: number
  create_time: number
  message_content: unknown
}

export function readOfficialNotifications(options: {
  bizDbs: string[]
  accountIds: string[]
  cursors: Map<string, OfficialAccountCursor>
  baselines?: Map<string, OfficialAccountCursor>
  lookbackSeconds: number
  limit: number
}): { notifications: OfficialAccountNotification[]; nextCursors: Map<string, OfficialAccountCursor>; skipped: number } {
  const notifications: OfficialAccountNotification[] = []
  const nextCursors = new Map(options.cursors)
  let skipped = 0
  for (const accountId of options.accountIds) {
    const table = messageTableName(accountId)
    const cursor = options.cursors.get(accountId)
    const floor = Math.max(0, (cursor?.receivedAtSeconds ?? 0) - options.lookbackSeconds)
    const rows: RawRow[] = []
    for (const path of options.bizDbs) {
      const db = new DatabaseSync(path, { readOnly: true })
      try {
        if (!tableNames(db).has(table)) continue
        rows.push(...db.prepare(
          `select local_id,cast(server_id as text) server_id,local_type,create_time,message_content
           from ${quote(table)} where create_time>=? order by create_time,local_id limit ?`,
        ).all(floor, options.limit) as unknown as RawRow[])
      } finally {
        db.close()
      }
    }
    rows.sort((left, right) => left.create_time - right.create_time || left.local_id - right.local_id)
    for (const row of rows.slice(0, options.limit)) {
      const baseline = options.baselines?.get(accountId)
      if (baseline && (row.create_time < baseline.receivedAtSeconds
        || (row.create_time === baseline.receivedAtSeconds && row.local_id <= baseline.localId))) continue
      const current = nextCursors.get(accountId)
      if (!current || row.create_time > current.receivedAtSeconds || (row.create_time === current.receivedAtSeconds && row.local_id > current.localId)) {
        nextCursors.set(accountId, { receivedAtSeconds: row.create_time, localId: row.local_id })
      }
      if (Number(row.local_type) !== 21474836529) { skipped += 1; continue }
      const serverId = typeof row.server_id === 'string' && /^\d+$/.test(row.server_id) && BigInt(row.server_id) > 0n
        ? `server:${row.server_id}` : `local:${row.local_id}:${row.create_time}`
      notifications.push(decodeOfficialAccountPayload({
        accountId,
        notificationId: serverId,
        receivedAtSeconds: row.create_time,
        sourceTable: table,
        sourceLocalId: row.local_id,
        messageContent: row.message_content,
      }))
    }
  }
  notifications.sort((left, right) => left.receivedAt.getTime() - right.receivedAt.getTime() || left.sourceLocalId - right.sourceLocalId)
  return { notifications, nextCursors, skipped }
}

export function latestOfficialAccountCursors(
  bizDbs: string[],
  accountIds: string[],
): Map<string, OfficialAccountCursor> {
  const cursors = new Map<string, OfficialAccountCursor>()
  for (const accountId of accountIds) {
    const table = messageTableName(accountId)
    for (const path of bizDbs) {
      const db = new DatabaseSync(path, { readOnly: true })
      try {
        if (!tableNames(db).has(table)) continue
        const row = db.prepare(
          `select local_id,create_time from ${quote(table)} order by create_time desc,local_id desc limit 1`,
        ).get() as { local_id: number; create_time: number } | undefined
        if (!row) continue
        const current = cursors.get(accountId)
        if (!current || row.create_time > current.receivedAtSeconds
          || (row.create_time === current.receivedAtSeconds && row.local_id > current.localId)) {
          cursors.set(accountId, { receivedAtSeconds: row.create_time, localId: row.local_id })
        }
      } finally { db.close() }
    }
  }
  return cursors
}
