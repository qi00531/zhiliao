import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { zstdDecompressSync } from 'node:zlib'

export type WechatMessageKind =
  | 'text'
  | 'image'
  | 'voice'
  | 'video'
  | 'file'
  | 'link'
  | 'sticker'
  | 'location'
  | 'card'
  | 'call'
  | 'system'
  | 'revoke'
  | 'other'

export type WechatDecodeStatus = 'text' | 'empty' | 'needs_parser' | 'unsupported_type'

export interface WechatMessageRecord {
  localId: number
  serverId: string | null
  stableId: string
  sentAtSeconds: number
  sentAt: Date
  senderId: string
  kind: WechatMessageKind
  localType: number
  decodeStatus: WechatDecodeStatus
  text: string | null
}

export interface WechatCursor {
  sentAtSeconds: number
  localId: number
}

export interface ContactMatch {
  username: string
  displayName: string
  matchedBy: 'remark' | 'nick_name' | 'alias' | 'username'
}

export class AmbiguousWechatSessionError extends Error {
  constructor(readonly candidates: Array<Pick<ContactMatch, 'username' | 'displayName' | 'matchedBy'>>) {
    super(`WeChat display name matches ${candidates.length} conversations; confirm a username`)
    this.name = 'AmbiguousWechatSessionError'
  }
}

export class WechatMessageTableMissingError extends Error {
  constructor(readonly username: string) {
    super(`No Msg_ table found for authorized WeChat session`)
    this.name = 'WechatMessageTableMissingError'
  }
}

function quoteIdent(value: string) {
  return `"${value.replaceAll('"', '""')}"`
}

function openReadOnly(path: string) {
  return new DatabaseSync(path, { readOnly: true })
}

function tableColumns(db: DatabaseSync, table: string) {
  const rows = db.prepare(`pragma table_info(${quoteIdent(table)})`).all() as Array<{ name: string }>
  return rows.map((row) => row.name)
}

function tableNames(db: DatabaseSync) {
  return (db.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name: string }>)
    .map((row) => row.name)
}

function pickColumn(columns: string[], candidates: string[]) {
  return candidates.find((candidate) => columns.includes(candidate)) ?? null
}

interface ContactLayout {
  table: string
  username: string
  display: string | null
  remark: string | null
  nickName: string | null
  alias: string | null
}

function findContactLayout(db: DatabaseSync): ContactLayout | null {
  const tables = tableNames(db)
  const ordered = tables.includes('contact') ? ['contact', ...tables.filter((name) => name !== 'contact')] : tables
  for (const table of ordered) {
    const columns = tableColumns(db, table)
    const username = pickColumn(columns, ['username', 'user_name'])
    if (!username) continue
    const remark = pickColumn(columns, ['remark', 'remark_name'])
    const nickName = pickColumn(columns, ['nick_name', 'nickname'])
    const alias = pickColumn(columns, ['alias'])
    const display = remark ?? nickName ?? alias
    if (!display) continue
    return { table, username, display, remark, nickName, alias }
  }
  return null
}

function contactSelect(layout: ContactLayout) {
  const columns = [layout.username, layout.remark, layout.nickName, layout.alias].filter((value): value is string => Boolean(value))
  return `select ${columns.map(quoteIdent).join(', ')} from ${quoteIdent(layout.table)}`
}

interface RawContactRow {
  [key: string]: unknown
}

function contactMatch(layout: ContactLayout, row: RawContactRow): ContactMatch | null {
  const username = row[layout.username]
  if (typeof username !== 'string' || username.length === 0) return null
  const remark = layout.remark ? row[layout.remark] : null
  const nickName = layout.nickName ? row[layout.nickName] : null
  const alias = layout.alias ? row[layout.alias] : null
  const displayName = [remark, nickName, alias].find((value) => typeof value === 'string' && value.length > 0)
  if (typeof displayName !== 'string') return null
  const matchedBy = displayName === remark ? 'remark' : displayName === nickName ? 'nick_name' : 'alias'
  return { username, displayName, matchedBy }
}

/**
 * Resolves an authorized group display name to its stable username. Only the
 * contact table's identifier/name columns are read; no chat content is touched.
 * Duplicate display names are rejected rather than guessed.
 */
export function resolveAuthorizedSession(contactDatabasePath: string, displayName: string): ContactMatch | null {
  const db = openReadOnly(contactDatabasePath)
  try {
    const layout = findContactLayout(db)
    if (!layout) return null
    const filters: string[] = []
    const params: string[] = []
    for (const column of [layout.remark, layout.nickName, layout.alias]) {
      if (!column) continue
      filters.push(`${quoteIdent(column)} = ?`)
      params.push(displayName)
    }
    if (filters.length === 0) return null
    const sql = `${contactSelect(layout)} where ${filters.join(' or ')}`
    const rows = db.prepare(sql).all(...params) as RawContactRow[]
    const matches = new Map<string, ContactMatch>()
    for (const row of rows) {
      const match = contactMatch(layout, row)
      if (!match) continue
      const previous = matches.get(match.username)
      if (!previous || match.matchedBy === 'remark') matches.set(match.username, match)
    }
    if (matches.size === 0) return null
    if (matches.size > 1) throw new AmbiguousWechatSessionError([...matches.values()])
    return [...matches.values()][0]
  } finally {
    db.close()
  }
}

export function findContactByUsername(contactDatabasePath: string, username: string): ContactMatch | null {
  const db = openReadOnly(contactDatabasePath)
  try {
    const layout = findContactLayout(db)
    if (!layout) return null
    const row = db.prepare(`${contactSelect(layout)} where ${quoteIdent(layout.username)} = ?`).get(username) as RawContactRow | undefined
    if (!row) return null
    return contactMatch(layout, row) ?? { username, displayName: username, matchedBy: 'username' }
  } finally {
    db.close()
  }
}

export function messageTableName(username: string) {
  if (!/^[A-Za-z0-9_@.\-]+$/.test(username)) throw new Error('Invalid WeChat username')
  return `Msg_${createHash('md5').update(username).digest('hex')}`
}

export interface WechatMessageTable {
  databasePath: string
  tableName: string
}

export function findMessageTables(databasePaths: string[], username: string): WechatMessageTable[] {
  const tableName = messageTableName(username)
  const matches: WechatMessageTable[] = []
  for (const databasePath of databasePaths) {
    const db = openReadOnly(databasePath)
    try {
      const row = db.prepare("select 1 from sqlite_master where type = 'table' and name = ?").get(tableName)
      if (row) matches.push({ databasePath, tableName })
    } finally {
      db.close()
    }
  }
  return matches
}

function messageKind(localType: number): WechatMessageKind {
  switch (localType) {
    case 1: return 'text'
    case 3: return 'image'
    case 34: return 'voice'
    case 42: return 'card'
    case 43: return 'video'
    case 47: return 'sticker'
    case 48: return 'location'
    case 49: return 'link'
    case 50: return 'call'
    case 10000: return 'system'
    case 10002: return 'revoke'
    default: return 'other'
  }
}

function toBytes(value: unknown): Buffer | null {
  if (value instanceof Uint8Array) return Buffer.from(value)
  if (typeof value === 'string') return Buffer.from(value)
  return null
}

function decodeText(messageContent: unknown, compressContent: unknown, compressionFlag: unknown) {
  const compressed = toBytes(compressContent)
  const direct = typeof messageContent === 'string' ? messageContent : null
  if (direct !== null && direct.length > 0) return { status: 'text' as const, text: direct }
  if (compressed && compressed.length > 0) {
    try {
      const text = zstdDecompressSync(compressed).toString('utf8')
      return text.length > 0 ? { status: 'text' as const, text } : { status: 'empty' as const, text: '' }
    } catch {
      return { status: 'needs_parser' as const, text: null }
    }
  }
  if (messageContent instanceof Uint8Array && messageContent.length > 0) {
    if (compressionFlag !== null && compressionFlag !== undefined && Number(compressionFlag) !== 0) {
      try {
        const text = zstdDecompressSync(Buffer.from(messageContent)).toString('utf8')
        return text.length > 0 ? { status: 'text' as const, text } : { status: 'empty' as const, text: '' }
      } catch {
        return { status: 'needs_parser' as const, text: null }
      }
    }
    try {
      const text = Buffer.from(messageContent).toString('utf8')
      return text.length > 0 ? { status: 'text' as const, text } : { status: 'needs_parser' as const, text: null }
    } catch {
      return { status: 'needs_parser' as const, text: null }
    }
  }
  return { status: 'empty' as const, text: '' }
}

interface MessageRow {
  local_id: number
  server_id?: string | null
  local_type?: number | null
  real_sender_id?: number | null
  create_time: number
  message_content?: unknown
  compress_content?: unknown
  WCDB_CT_message_content?: unknown
}

function senderMap(db: DatabaseSync): Map<number, string> {
  const map = new Map<number, string>()
  try {
    const exists = db.prepare("select 1 from sqlite_master where type = 'table' and name = 'Name2Id'").get()
    if (!exists) return map
    const rows = db.prepare('select rowid as id, user_name from Name2Id').all() as Array<{ id: number; user_name: string }>
    for (const row of rows) if (typeof row.user_name === 'string') map.set(row.id, row.user_name)
  } catch {
    // Sender mapping is optional; numeric ids remain stable identifiers.
  }
  return map
}

function selectColumns(columns: string[]) {
  const wanted = [
    'local_id',
    'server_id',
    'local_type',
    'real_sender_id',
    'create_time',
    'message_content',
    'compress_content',
    'WCDB_CT_message_content',
  ]
  // WeChat server IDs can exceed Number.MAX_SAFE_INTEGER. SQLite's Node API
  // otherwise throws while converting the integer before mapRow can run.
  return wanted.filter((name) => columns.includes(name)).map((name) =>
    name === 'server_id' ? 'cast("server_id" as text) as "server_id"' : quoteIdent(name))
}

function mapRow(row: MessageRow, senders: Map<number, string>): WechatMessageRecord {
  const localType = Number(row.local_type ?? 0)
  const kind = messageKind(localType)
  const serverId = typeof row.server_id === 'string' && /^\d+$/.test(row.server_id) && BigInt(row.server_id) > 0n
    ? row.server_id : null
  const stableId = serverId !== null ? `server:${serverId}` : `local:${row.local_id}:${row.create_time}`
  const senderId = typeof row.real_sender_id === 'number'
    ? senders.get(row.real_sender_id) ?? `id:${row.real_sender_id}`
    : ''
  const decoded = kind === 'text'
    ? decodeText(row.message_content, row.compress_content, row.WCDB_CT_message_content)
    : { status: 'unsupported_type' as const, text: null }
  return {
    localId: row.local_id,
    serverId,
    stableId,
    sentAtSeconds: row.create_time,
    sentAt: new Date(row.create_time * 1000),
    senderId,
    kind,
    localType,
    decodeStatus: decoded.status,
    text: decoded.text,
  }
}

export interface ReadMessagesOptions {
  since?: WechatCursor
  lookbackSeconds?: number
  /** Messages strictly before this second are baseline history and are ignored. */
  floorSeconds?: number
  limit?: number
}

export function readWechatMessages(
  databasePath: string,
  tableName: string,
  options: ReadMessagesOptions = {},
): WechatMessageRecord[] {
  if (!/^Msg_[0-9a-f]{32}$/.test(tableName)) throw new Error('Invalid WeChat message table')
  const limit = Math.max(1, Math.min(options.limit ?? 500, 5000))
  const db = openReadOnly(databasePath)
  try {
    const columns = tableColumns(db, tableName)
    if (!columns.includes('local_id') || !columns.includes('create_time')) throw new Error('Unexpected message table columns')
    const selected = selectColumns(columns)
    const where: string[] = []
    const params: Array<number> = []
    if (options.since) {
      const { sentAtSeconds, localId } = options.since
      const lookback = Math.max(0, options.lookbackSeconds ?? 0)
      where.push('(create_time > ? or (create_time = ? and local_id > ?)' + (lookback > 0 ? ' or create_time >= ?' : '') + ')')
      params.push(sentAtSeconds, sentAtSeconds, localId)
      if (lookback > 0) {
        const windowStart = Math.max(sentAtSeconds - lookback, (options.floorSeconds ?? 0) + 1)
        params.push(windowStart)
      }
    }
    const sql = `select ${selected.join(', ')} from ${quoteIdent(tableName)}`
      + (where.length ? ` where ${where.join(' and ')}` : '')
      + ' order by create_time asc, local_id asc limit ?'
    params.push(limit)
    const rows = db.prepare(sql).all(...params) as unknown as MessageRow[]
    const senders = senderMap(db)
    return rows.map((row) => mapRow(row, senders))
  } finally {
    db.close()
  }
}

export function readLatestWechatMessage(databasePath: string, tableName: string): WechatMessageRecord | null {
  if (!/^Msg_[0-9a-f]{32}$/.test(tableName)) throw new Error('Invalid WeChat message table')
  const db = openReadOnly(databasePath)
  try {
    const columns = tableColumns(db, tableName)
    if (!columns.includes('local_id') || !columns.includes('create_time')) throw new Error('Unexpected message table columns')
    const selected = selectColumns(columns)
    const row = db.prepare(
      `select ${selected.join(', ')} from ${quoteIdent(tableName)} order by create_time desc, local_id desc limit 1`,
    ).get() as unknown as MessageRow | undefined
    return row ? mapRow(row, senderMap(db)) : null
  } finally {
    db.close()
  }
}

export function latestAcrossTables(tables: WechatMessageTable[]) {
  let latest: WechatMessageRecord | null = null
  for (const table of tables) {
    const candidate = readLatestWechatMessage(table.databasePath, table.tableName)
    if (!candidate) continue
    if (!latest || candidate.sentAtSeconds > latest.sentAtSeconds
      || (candidate.sentAtSeconds === latest.sentAtSeconds && candidate.localId > latest.localId)) {
      latest = candidate
    }
  }
  return latest
}

/**
 * Reads every shard that contains the authorized table and merges by stable
 * message id. Other conversations' tables are never selected.
 */
export function readMessagesAcrossShards(
  tables: WechatMessageTable[],
  options: ReadMessagesOptions = {},
): WechatMessageRecord[] {
  const byStableId = new Map<string, WechatMessageRecord>()
  for (const table of tables) {
    for (const message of readWechatMessages(table.databasePath, table.tableName, options)) {
      const previous = byStableId.get(message.stableId)
      if (!previous || message.sentAtSeconds < previous.sentAtSeconds) byStableId.set(message.stableId, message)
    }
  }
  return [...byStableId.values()].sort((left, right) =>
    left.sentAtSeconds - right.sentAtSeconds || left.localId - right.localId)
}
