// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { listOfficialAccounts, readOfficialNotifications } from './reader'

const directories: string[] = []
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'zhiliao-official-reader-'))
  directories.push(dir)
  const contact = join(dir, 'contact.db')
  const biz = join(dir, 'biz.db')
  const accountId = 'gh_fixture'
  const table = `Msg_${createHash('md5').update(accountId).digest('hex')}`
  const c = new DatabaseSync(contact)
  c.exec('create table contact(username text primary key, nick_name text)')
  c.prepare('insert into contact values (?,?)').run(accountId, '测试公众号')
  c.close()
  const b = new DatabaseSync(biz)
  b.exec(`create table Name2Id(user_name text,is_session integer);
    create table "${table}"(local_id integer primary key,server_id integer,local_type integer,create_time integer,message_content text)`)
  b.prepare('insert into Name2Id values (?,1)').run(accountId)
  const xml = '<msg><appmsg><mmreader><category><item><title>更新</title><url>http://mp.weixin.qq.com/s?__biz=B&amp;mid=10&amp;idx=1</url><pub_time>1765000000</pub_time></item></category></mmreader></appmsg></msg>'
  const payload = [...zstdCompressSync(Buffer.from(xml))].join(',')
  b.prepare(`insert into "${table}" values (1,9007199254740993,21474836529,1765000100,?)`).run(payload)
  b.prepare(`insert into "${table}" values (2,2,1,1765000110,'unsupported')`).run()
  b.close()
  return { contact, biz, accountId }
}

afterEach(() => { while (directories.length) rmSync(directories.pop()!, { recursive: true, force: true }) })

describe('official account reader', () => {
  it('discovers message-backed accounts with human-readable names', () => {
    const { contact, biz, accountId } = fixture()
    expect(listOfficialAccounts(contact, [biz])).toEqual([{ accountId, displayName: '测试公众号', hasMessageTable: true }])
  })

  it('casts server ids to text, parses supported rows and counts skipped rows', () => {
    const { biz, accountId } = fixture()
    const result = readOfficialNotifications({ bizDbs: [biz], accountIds: [accountId], cursors: new Map(), lookbackSeconds: 300, limit: 20 })
    expect(result.notifications[0]).toMatchObject({ accountId, notificationId: 'server:9007199254740993', sourceLocalId: 1 })
    expect(result.notifications[0].articles).toHaveLength(1)
    expect(result.skipped).toBe(1)
    expect(result.nextCursors.get(accountId)).toEqual({ receivedAtSeconds: 1765000110, localId: 2 })
  })

  it('uses cursor overlap while keeping deterministic order', () => {
    const { biz, accountId } = fixture()
    const result = readOfficialNotifications({
      bizDbs: [biz], accountIds: [accountId],
      cursors: new Map([[accountId, { receivedAtSeconds: 1765000200, localId: 9 }]]),
      lookbackSeconds: 300, limit: 20,
    })
    expect(result.notifications).toHaveLength(1)
  })

  it('never reparses malformed rows at or before the selection baseline', () => {
    const { biz, accountId } = fixture()
    const db = new DatabaseSync(biz)
    const table = `Msg_${createHash('md5').update(accountId).digest('hex')}`
    db.prepare(`update "${table}" set message_content='legacy-invalid' where local_id=1`).run()
    db.close()
    const result = readOfficialNotifications({
      bizDbs: [biz], accountIds: [accountId],
      cursors: new Map([[accountId, { receivedAtSeconds: 1765000100, localId: 1 }]]),
      baselines: new Map([[accountId, { receivedAtSeconds: 1765000100, localId: 1 }]]),
      lookbackSeconds: 300, limit: 20,
    })
    expect(result.notifications).toEqual([])
    expect(result.nextCursors.get(accountId)).toEqual({ receivedAtSeconds: 1765000110, localId: 2 })
  })
})
