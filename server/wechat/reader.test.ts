// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AmbiguousWechatSessionError,
  findContactByUsername,
  findMessageTables,
  latestAcrossTables,
  messageTableName,
  readLatestWechatMessage,
  readMessagesAcrossShards,
  readWechatMessages,
  resolveAuthorizedSession,
} from './reader'

const GROUP = 'Future makers黑客松参赛选手群'
const GROUP_USERNAME = '12345678@chatroom'
const OTHER_USERNAME = '87654321@chatroom'

const temporary: string[] = []
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'zhiliao-reader-test-'))
  temporary.push(dir)
  return dir
}

afterEach(() => {
  while (temporary.length) rmSync(temporary.pop()!, { recursive: true, force: true })
})

function contactDb(options: { duplicate?: boolean } = {}) {
  const dir = tempDir()
  const path = join(dir, 'contact.db')
  const db = new DatabaseSync(path)
  db.exec('create table contact(username text primary key, alias text, nick_name text, remark text)')
  const insert = db.prepare('insert into contact(username, alias, nick_name, remark) values (?, ?, ?, ?)')
  insert.run(GROUP_USERNAME, null, GROUP, GROUP)
  insert.run(OTHER_USERNAME, null, '另一个群', '另一个群')
  insert.run('wxid_member', null, '成员昵称', '成员备注')
  if (options.duplicate) insert.run('99999999@chatroom', null, GROUP, null)
  db.close()
  return path
}

function messageDb(username: string, extraOtherTable = true) {
  const dir = tempDir()
  const path = join(dir, 'message_0.db')
  const table = messageTableName(username)
  const db = new DatabaseSync(path)
  db.exec('create table Name2Id(user_name text primary key, is_session integer)')
  db.prepare('insert into Name2Id(rowid, user_name, is_session) values (?, ?, ?)').run(1, 'wxid_self', 0)
  db.prepare('insert into Name2Id(rowid, user_name, is_session) values (?, ?, ?)').run(2, 'wxid_member', 0)
  db.exec(`create table "${table}"(
    local_id integer primary key autoincrement, server_id integer, local_type integer,
    sort_seq integer, real_sender_id integer, create_time integer, status integer,
    upload_status integer, download_status integer, server_seq integer, origin_source integer,
    source text, message_content text, compress_content blob,
    packed_info_data blob, WCDB_CT_message_content integer default null,
    WCDB_CT_source integer default null)`)
  const insert = db.prepare(`insert into "${table}"
    (server_id, local_type, real_sender_id, create_time, status, message_content, compress_content, WCDB_CT_message_content)
    values (?, ?, ?, ?, ?, ?, ?, ?)`)
  insert.run(100, 1, 1, 1_700_000_000, 2, '第一条文字', null, null)
  insert.run(101, 3, 2, 1_700_000_010, 2, '<img />', null, null)
  insert.run(102, 34, 2, 1_700_000_020, 2, '<voice />', null, null)
  insert.run(null, 1, 2, 1_700_000_030, 2, null, zstdCompressSync(Buffer.from('压缩文字')), 4)
  insert.run(103, 49, 2, 1_700_000_040, 2, '<appmsg />', null, null)
  insert.run(104, 10002, 2, 1_700_000_050, 4, null, null, null)
  insert.run(105, 1, 2, 1_700_000_060, 2, '', null, null)
  if (extraOtherTable) {
    const other = messageTableName(OTHER_USERNAME)
    db.exec(`create table "${other}"(local_id integer primary key autoincrement, server_id integer,
      local_type integer, real_sender_id integer, create_time integer, status integer,
      message_content text, compress_content blob, WCDB_CT_message_content integer default null)`)
    db.prepare(`insert into "${other}"(server_id, local_type, real_sender_id, create_time, status, message_content)
      values (?, ?, ?, ?, ?, ?)`).run(900, 1, 2, 1_700_000_070, 2, '未授权会话内容')
  }
  db.close()
  return path
}

describe('authorized session resolution', () => {
  it('resolves the exact group display name to a stable username', () => {
    expect(resolveAuthorizedSession(contactDb(), GROUP)).toEqual({
      username: GROUP_USERNAME,
      displayName: GROUP,
      matchedBy: 'remark',
    })
  })

  it('rejects duplicate display names instead of guessing', () => {
    expect(() => resolveAuthorizedSession(contactDb({ duplicate: true }), GROUP))
      .toThrow(AmbiguousWechatSessionError)
  })

  it('keeps the persisted username when the group is renamed', () => {
    const path = contactDb()
    expect(findContactByUsername(path, GROUP_USERNAME)?.displayName).toBe(GROUP)
    expect(findContactByUsername(path, 'wxid_absent')).toBeNull()
  })

  it('returns null when the name is absent', () => {
    expect(resolveAuthorizedSession(contactDb(), '不存在的群')).toBeNull()
  })
})

describe('authorized message reading', () => {
  it('maps the authorized username to the md5-named table only', () => {
    const path = messageDb(GROUP_USERNAME)
    expect(messageTableName(GROUP_USERNAME)).toBe(`Msg_${createHash('md5').update(GROUP_USERNAME).digest('hex')}`)
    const tables = findMessageTables([path], GROUP_USERNAME)
    expect(tables).toHaveLength(1)
    expect(tables[0].tableName).toBe(messageTableName(GROUP_USERNAME))
  })

  it('reads text, marks undecodable types, and never touches another conversation table', () => {
    const tables = findMessageTables([messageDb(GROUP_USERNAME)], GROUP_USERNAME)
    const messages = readMessagesAcrossShards(tables)

    expect(messages.map((message) => message.kind)).toEqual(['text', 'image', 'voice', 'text', 'link', 'revoke', 'text'])
    expect(messages.map((message) => message.text)).toEqual([
      '第一条文字', null, null, '压缩文字', null, null, '',
    ])
    expect(messages.some((message) => message.text === '未授权会话内容')).toBe(false)
    expect(messages[0]).toMatchObject({
      stableId: 'server:100',
      senderId: 'wxid_self',
      decodeStatus: 'text',
    })
    expect(messages[1].stableId).toBe('server:101')
    expect(messages[2].decodeStatus).toBe('unsupported_type')
    // server_id is null on the compressed row, so the local id + time is the fallback key.
    expect(messages[3].stableId).toBe('local:4:1700000030')
    expect(messages[6].decodeStatus).toBe('empty')
  })

  it('finds the latest message by time and local id', () => {
    const tables = findMessageTables([messageDb(GROUP_USERNAME)], GROUP_USERNAME)
    const latest = latestAcrossTables(tables)
    expect(latest).toMatchObject({ localId: 7, sentAtSeconds: 1_700_000_060 })
  })

  it('reads only messages after the cursor, plus the overlapping lookback window', () => {
    const tables = findMessageTables([messageDb(GROUP_USERNAME)], GROUP_USERNAME)
    const since = { sentAtSeconds: 1_700_000_030, localId: 4 }
    const afterCursor = readWechatMessages(tables[0].databasePath, tables[0].tableName, { since })
    expect(afterCursor.map((message) => message.localId)).toEqual([5, 6, 7])

    const withLookback = readWechatMessages(tables[0].databasePath, tables[0].tableName, {
      since,
      lookbackSeconds: 10,
    })
    expect(withLookback.map((message) => message.localId)).toEqual([3, 4, 5, 6, 7])
  })

  it('does not invent content for an image message', () => {
    const tables = findMessageTables([messageDb(GROUP_USERNAME)], GROUP_USERNAME)
    const messages = readMessagesAcrossShards(tables)
    const image = messages.find((message) => message.kind === 'image')!
    expect(image.text).toBeNull()
    expect(image.decodeStatus).toBe('unsupported_type')
  })

  it('preserves 64-bit WeChat server IDs without rounding or throwing', () => {
    const path = messageDb(GROUP_USERNAME)
    const db = new DatabaseSync(path)
    db.prepare(`insert into "${messageTableName(GROUP_USERNAME)}"
      (server_id, local_type, create_time, message_content) values (?, 1, ?, ?)`)
      .run(3454908121864071582n, 1_700_000_080, '测试长消息 ID')
    db.close()
    const latest = readLatestWechatMessage(path, messageTableName(GROUP_USERNAME))
    expect(latest?.stableId).toBe('server:3454908121864071582')
    expect(latest?.serverId).toBe('3454908121864071582')
  })

  it('returns no tables for an unauthorized username', () => {
    expect(findMessageTables([messageDb(GROUP_USERNAME)], 'wxid_not_authorized')).toEqual([])
  })
})

describe('message table discovery across shards', () => {
  it('queries each shard that contains the authorized table', () => {
    const first = tempDir()
    const second = tempDir()
    writeEmptyShard(join(first, 'message_0.db'), GROUP_USERNAME)
    writeEmptyShard(join(second, 'message_1.db'), GROUP_USERNAME)
    const tables = findMessageTables([join(first, 'message_0.db'), join(second, 'message_1.db')], GROUP_USERNAME)
    expect(tables).toHaveLength(2)
  })
})

function writeEmptyShard(path: string, username: string) {
  mkdirSync(join(path, '..'), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`create table "${messageTableName(username)}"(local_id integer primary key autoincrement,
    server_id integer, local_type integer, real_sender_id integer, create_time integer, status integer,
    message_content text, compress_content blob, WCDB_CT_message_content integer default null)`)
  db.close()
}
