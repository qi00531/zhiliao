// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import type { SnapshotInput } from '../information/repository'
import { messageTableName } from './reader'
import {
  snapshotInputFor,
  syncOnce,
  type AuthorizedWechatSession,
  type StoredWechatCursor,
  type WechatIngestInput,
  type WechatIngestResult,
  type WechatSyncStore,
} from './sync'

const GROUP = 'Future makers黑客松参赛选手群'
const USERNAME = '12345678@chatroom'
const TABLE = messageTableName(USERNAME)

const temporary: string[] = []
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'zhiliao-sync-test-'))
  temporary.push(dir)
  return dir
}

afterEach(() => {
  while (temporary.length) rmSync(temporary.pop()!, { recursive: true, force: true })
})

function fixture() {
  const dir = tempDir()
  const contact = join(dir, 'contact.db')
  const messages = join(dir, 'message_0.db')

  const c = new DatabaseSync(contact)
  c.exec('create table contact(username text primary key, alias text, nick_name text, remark text)')
  c.prepare('insert into contact values (?, ?, ?, ?)').run(USERNAME, null, GROUP, GROUP)
  c.close()

  const m = new DatabaseSync(messages)
  m.exec('create table Name2Id(user_name text primary key, is_session integer)')
  m.prepare('insert into Name2Id(rowid, user_name, is_session) values (1, ?, 0)').run('wxid_member')
  m.exec(`create table "${TABLE}"(
    local_id integer primary key autoincrement, server_id integer, local_type integer,
    sort_seq integer, real_sender_id integer, create_time integer, status integer,
    upload_status integer, download_status integer, server_seq integer, origin_source integer,
    source text, message_content text, compress_content blob,
    packed_info_data blob, WCDB_CT_message_content integer default null)`)
  m.prepare(`insert into "${TABLE}"(local_id, server_id, local_type, real_sender_id, create_time, status, message_content)
    values (?, ?, ?, ?, ?, 2, ?)`).run(1, 100, 1, 1, 1_700_000_000, '历史消息')
  m.close()

  return { dir, contact, messages }
}

function appendMessage(messagesPath: string, message: {
  localId: number
  serverId?: number | null
  type?: number
  time: number
  text?: string | null
}) {
  const db = new DatabaseSync(messagesPath)
  db.prepare(`insert into "${TABLE}"(local_id, server_id, local_type, real_sender_id, create_time, status, message_content)
    values (?, ?, ?, 1, ?, 2, ?)`).run(
    message.localId,
    message.serverId ?? message.localId + 1000,
    message.type ?? 1,
    message.time,
    message.text ?? null,
  )
  db.close()
}

class MemoryStore implements WechatSyncStore {
  sessions = new Map<string, AuthorizedWechatSession>()
  cursors = new Map<string, StoredWechatCursor>()
  seen = new Map<string, Set<string>>()
  snapshots: SnapshotInput[] = []
  ingestCalls = 0
  failures: string[] = []
  failNextIngest = false

  async getAuthorizedSession(key: string) {
    return this.sessions.get(key) ?? null
  }

  async authorizeSession(session: AuthorizedWechatSession) {
    this.sessions.set(session.authorizationKey, session)
  }

  async getCursor(sessionId: string) {
    return this.cursors.get(sessionId) ?? null
  }

  async saveBaseline(sessionId: string, cursor: { sentAtSeconds: number; localId: number }, now: Date) {
    this.cursors.set(sessionId, { ...cursor, baselineTime: cursor.sentAtSeconds, baselinedAt: now, lastPolledAt: null })
  }

  async touch(sessionId: string, now: Date) {
    const cursor = this.cursors.get(sessionId)
    if (cursor) this.cursors.set(sessionId, { ...cursor, lastPolledAt: now })
  }

  async ingest(input: WechatIngestInput): Promise<WechatIngestResult> {
    this.ingestCalls += 1
    if (this.failNextIngest) {
      this.failNextIngest = false
      throw new Error('database unavailable')
    }
    let ingested = 0
    let needsParser = 0
    let skipped = 0
    const seen = this.seen.get(input.session.sessionId) ?? new Set<string>()
    for (const message of input.messages) {
      if (seen.has(message.stableId)) {
        skipped += 1
        continue
      }
      seen.add(message.stableId)
      const snapshot = snapshotInputFor(input.session, message)
      if (snapshot) {
        this.snapshots.push(snapshot)
        ingested += 1
      } else if (message.kind === 'text' && message.decodeStatus === 'empty') {
        skipped += 1
      } else {
        needsParser += 1
      }
    }
    this.seen.set(input.session.sessionId, seen)
    this.cursors.set(input.session.sessionId, {
      ...input.nextCursor,
      baselineTime: this.cursors.get(input.session.sessionId)?.baselineTime ?? input.nextCursor.sentAtSeconds,
      baselinedAt: this.cursors.get(input.session.sessionId)?.baselinedAt ?? input.now,
      lastPolledAt: input.now,
    })
    return { ingested, needsParser, skipped }
  }

  async recordFailure(sessionId: string, reason: string) {
    this.failures.push(`${sessionId}:${reason}`)
  }
}

function harness() {
  const files = fixture()
  const store = new MemoryStore()
  let cleanupCalls = 0
  const run = () => syncOnce({
    authorizationKey: GROUP,
    prepare: async () => ({
      contactDatabasePath: files.contact,
      messageDatabasePaths: [files.messages],
      pages: 5,
      walFrames: 2,
      cleanup: async () => { cleanupCalls += 1 },
    }),
    store,
    now: () => new Date(1_700_000_100_000),
    lookbackSeconds: 300,
  })
  return { files, store, run, cleanupCalls: () => cleanupCalls }
}

describe('wechat incremental sync', () => {
  it('baselines without ingesting history', async () => {
    const { store, run } = harness()
    const outcome = await run()

    expect(outcome.status).toBe('baselined')
    expect(outcome.cursor).toEqual({ sentAtSeconds: 1_700_000_000, localId: 1 })
    expect(store.snapshots).toHaveLength(0)
    expect(store.sessions.get(GROUP)?.sessionId).toBe(USERNAME)
  })

  it('ingests a new message once and dedupes repeated polls', async () => {
    const { files, store, run } = harness()
    await run()
    appendMessage(files.messages, { localId: 2, serverId: 501, time: 1_700_000_050, text: '新消息' })

    const second = await run()
    expect(second.status).toBe('ingested')
    expect(second.status === 'ingested' && second.ingested).toBe(1)
    expect(store.snapshots.map((snapshot) => snapshot.contentText)).toEqual(['新消息'])

    const third = await run()
    expect(third.status).toBe('idle')
    expect(store.snapshots).toHaveLength(1)
  })

  it('records non-text messages without creating a snapshot', async () => {
    const { files, store, run } = harness()
    await run()
    appendMessage(files.messages, { localId: 2, serverId: 502, type: 3, time: 1_700_000_050, text: null })

    const outcome = await run()
    expect(outcome.status).toBe('ingested')
    expect(outcome.status === 'ingested' && outcome.needsParser).toBe(1)
    expect(store.snapshots).toHaveLength(0)
  })

  it('reconsiders a message backfilled after the baseline inside the lookback window', async () => {
    const { files, store, run } = harness()
    await run()
    appendMessage(files.messages, { localId: 2, serverId: 503, time: 1_700_000_050, text: '新消息' })
    await run()
    // Older than the current cursor but newer than the baseline floor, written late.
    appendMessage(files.messages, { localId: 3, serverId: 504, time: 1_700_000_020, text: '补写' })

    const outcome = await run()
    expect(outcome.status).toBe('ingested')
    expect(store.snapshots.map((snapshot) => snapshot.contentText)).toEqual(['新消息', '补写'])
  })

  it('never treats pre-baseline history as new when the lookback overlaps it', async () => {
    const { files, store, run } = harness()
    await run()
    await run()
    appendMessage(files.messages, { localId: 2, serverId: 505, time: 1_699_999_990, text: '基线前历史' })

    const outcome = await run()
    expect(outcome.status === 'idle' || (outcome.status === 'ingested' && outcome.ingested === 0)).toBe(true)
    expect(store.snapshots).toHaveLength(0)
  })

  it('does not advance the cursor when persistence fails', async () => {
    const { files, store, run } = harness()
    await run()
    const baseline = store.cursors.get(USERNAME)
    appendMessage(files.messages, { localId: 2, serverId: 504, time: 1_700_000_050, text: '会失败' })
    store.failNextIngest = true

    await expect(run()).rejects.toThrow('database unavailable')
    expect(store.cursors.get(USERNAME)).toEqual(baseline)
    expect(store.snapshots).toHaveLength(0)
    expect(store.failures).toHaveLength(1)

    const retry = await run()
    expect(retry.status).toBe('ingested')
    expect(store.snapshots.map((snapshot) => snapshot.contentText)).toEqual(['会失败'])
  })

  it('keeps using the persisted username after a group rename', async () => {
    const { files, store, run } = harness()
    await run()
    const contact = new DatabaseSync(files.contact)
    contact.prepare('update contact set remark = ?, nick_name = ? where username = ?')
      .run('Future makers 黑客松 2026', 'Future makers 黑客松 2026', USERNAME)
    contact.close()

    const outcome = await run()
    expect(outcome.session.sessionId).toBe(USERNAME)
    expect(outcome.session.displayName).toBe('Future makers 黑客松 2026')
  })

  it('reports detection delay against the newest message time', async () => {
    const { files, run } = harness()
    await run()
    appendMessage(files.messages, { localId: 2, serverId: 505, time: 1_700_000_090, text: '延迟' })

    const outcome = await run()
    expect(outcome.status).toBe('ingested')
    expect(outcome.status === 'ingested' && outcome.detectionDelayMs).toBe(10_000)
  })

  it('fails when the authorized group is absent', async () => {
    const files = fixture()
    const contact = new DatabaseSync(files.contact)
    contact.exec('delete from contact')
    contact.close()
    const store = new MemoryStore()

    await expect(syncOnce({
      authorizationKey: GROUP,
      prepare: async () => ({
        contactDatabasePath: files.contact,
        messageDatabasePaths: [files.messages],
        pages: 1,
        walFrames: 0,
      }),
      store,
    })).rejects.toThrow('not found')
  })

  it('always cleans up the private snapshot data', async () => {
    const { files, run, cleanupCalls } = harness()
    await run()
    expect(cleanupCalls()).toBe(1)

    const store = new MemoryStore()
    appendMessage(files.messages, { localId: 2, time: 1_700_000_050, text: 'x' })
    store.failNextIngest = true
    await expect(syncOnce({
      authorizationKey: 'missing group',
      prepare: async () => ({
        contactDatabasePath: files.contact,
        messageDatabasePaths: [files.messages],
        pages: 1,
        walFrames: 0,
        cleanup: async () => { throw new Error('ignored') },
      }),
      store,
    })).rejects.toThrow()
  })
})
