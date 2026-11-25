// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { pollPlainWechatOnce } from './plain'
import type { WechatSyncStore, AuthorizedWechatSession, StoredWechatCursor, WechatIngestInput } from './sync'

const group = '测试授权群'
const username = '12345@chatroom'
const table = `Msg_${createHash('md5').update(username).digest('hex')}`
const otherTable = `Msg_${createHash('md5').update('other@chatroom').digest('hex')}`
const dirs: string[] = []

afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }) })

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'zhiliao-plain-test-'))
  dirs.push(directory)
  const path = join(directory, 'message.db')
  const db = new DatabaseSync(path)
  db.exec('create table Name2Id(user_name text, is_session integer)')
  db.prepare('insert into Name2Id values (?, 1)').run(username)
  db.prepare('insert into Name2Id values (?, 1)').run('other@chatroom')
  for (const name of [table, otherTable]) {
    db.exec(`create table "${name}"(local_id integer primary key, server_id integer,
      local_type integer, create_time integer, message_content text)`)
  }
  db.prepare(`insert into "${table}" values (1, 100, 1, 1700000000, '基线消息')`).run()
  db.close()
  return path
}

class MemoryStore implements WechatSyncStore {
  session: AuthorizedWechatSession | null = null
  cursor: StoredWechatCursor | null = null
  seen = new Set<string>()
  texts: string[] = []
  async getAuthorizedSession() { return this.session }
  async authorizeSession(session: AuthorizedWechatSession) { this.session = session }
  async getCursor() { return this.cursor }
  async saveBaseline(_id: string, cursor: { sentAtSeconds: number; localId: number }, now: Date) {
    this.cursor = { ...cursor, baselineTime: cursor.sentAtSeconds, baselinedAt: now, lastPolledAt: null }
  }
  async touch() {}
  async ingest(input: WechatIngestInput) {
    let ingested = 0
    for (const message of input.messages) {
      if (this.seen.has(message.stableId)) continue
      this.seen.add(message.stableId)
      if (message.text) { this.texts.push(message.text); ingested++ }
    }
    this.cursor = { ...input.nextCursor, baselineTime: this.cursor?.baselineTime ?? null,
      baselinedAt: this.cursor?.baselinedAt ?? null, lastPolledAt: input.now }
    return { ingested, needsParser: 0, skipped: input.messages.length - ingested }
  }
}

describe('user-provided decrypted snapshot', () => {
  it('uses a verified group view without asking for a table hash', async () => {
    const path = fixture()
    const db = new DatabaseSync(path)
    db.exec(`create view "${group}" as select * from "${table}"`)
    db.close()
    const store = new MemoryStore()
    const result = await pollPlainWechatOnce({ databasePath: path, authorizedGroup: group, store })
    expect(result.status).toBe('baselined')
    expect(store.session?.sessionId).toBe(username)
  })

  it('resolves the group from a supplied contact snapshot and rejects conflicting mappings', async () => {
    const path = fixture()
    const contactPath = join(path, '..', 'contact.db')
    const contact = new DatabaseSync(contactPath)
    contact.exec('create table contact(username text primary key, nick_name text, remark text, alias text)')
    contact.prepare('insert into contact values (?, ?, null, null)').run(username, group)
    contact.close()
    const store = new MemoryStore()
    expect((await pollPlainWechatOnce({ databasePath: path, contactDatabasePath: contactPath,
      authorizedGroup: group, store })).status).toBe('baselined')
    expect(store.session?.matchedBy).toBe('nick_name')
    await expect(pollPlainWechatOnce({ databasePath: path, contactDatabasePath: contactPath,
      authorizedTable: otherTable, authorizedGroup: group, store })).rejects.toThrow('mapping mismatch')
  })

  it('baselines history, then ingests only authorized new messages once', async () => {
    const path = fixture()
    const store = new MemoryStore()
    const run = () => pollPlainWechatOnce({ databasePath: path, authorizedTable: table,
      authorizedGroup: group, store })
    expect((await run()).status).toBe('baselined')
    expect(store.texts).toEqual([])

    const db = new DatabaseSync(path)
    db.prepare(`insert into "${table}" values (2, ?, 1, 1700000010, '授权群新消息')`)
      .run(3454908121864071582n)
    db.prepare(`insert into "${otherTable}" values (1, 200, 1, 1700000020, '其他群消息')`).run()
    db.close()

    expect((await run()).status).toBe('ingested')
    expect(store.texts).toEqual(['授权群新消息'])
    expect((await run()).status).toBe('idle')
    expect(store.texts).toHaveLength(1)
  })

  it('rejects a table that cannot be matched to a stable group ID', async () => {
    const path = fixture()
    const store = new MemoryStore()
    await expect(pollPlainWechatOnce({ databasePath: path, authorizedTable: `Msg_${'0'.repeat(32)}`,
      authorizedGroup: group, store })).rejects.toThrow('Authorized message table missing')
    expect(store.session).toBeNull()
  })
})
