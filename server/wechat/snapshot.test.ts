// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AmbiguousWechatAccountError,
  SnapshotUnstableError,
  copyWechatSnapshot,
  defaultSnapshotIo,
  removeWechatSnapshot,
  resolveWechatAccountDirectory,
  resolveWechatDatabaseSet,
  resolveWechatOfficialAccountDatabaseSet,
} from './snapshot'
import { WAL_MAGIC_LE_CHECKSUM, walChecksum } from './wal'

const temporary: string[] = []
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'zhiliao-snapshot-test-'))
  temporary.push(dir)
  return dir
}

function walHeader() {
  const header = Buffer.alloc(32)
  header.writeUInt32BE(WAL_MAGIC_LE_CHECKSUM, 0)
  header.writeUInt32BE(3007000, 4)
  header.writeUInt32BE(4096, 8)
  header.writeUInt32BE(0, 12)
  header.writeUInt32BE(1, 16)
  header.writeUInt32BE(2, 20)
  const [s0, s1] = walChecksum(header, 0, 24, true, [0, 0])
  header.writeUInt32BE(s0, 24)
  header.writeUInt32BE(s1, 28)
  return header
}

function fixture() {
  const dir = tempDir()
  const databasePath = join(dir, 'message_0.db')
  writeFileSync(databasePath, Buffer.from('db-main-header-'.repeat(2)))
  writeFileSync(`${databasePath}-wal`, walHeader())
  writeFileSync(`${databasePath}-shm`, Buffer.from('shm-header-'.repeat(2)))
  return { dir, databasePath }
}

afterEach(() => {
  while (temporary.length) rmSync(temporary.pop()!, { recursive: true, force: true })
})

describe('copyWechatSnapshot', () => {
  it('copies db, wal and shm into a private directory without touching the source', async () => {
    const { databasePath } = fixture()
    const sourceMtime = statSync(databasePath).mtimeMs
    const snapshot = await copyWechatSnapshot({ databasePath })

    expect(snapshot.attempts).toBe(1)
    expect(snapshot.files.wal).not.toBeNull()
    expect(snapshot.files.shm).not.toBeNull()
    expect(readFileSync(snapshot.files.database, 'utf8')).toBe(readFileSync(databasePath, 'utf8'))
    expect(statSync(databasePath).mtimeMs).toBe(sourceMtime)
    expect(Math.abs(statSync(snapshot.files.database).mtimeMs - sourceMtime)).toBeLessThan(1)
    expect(statSync(snapshot.directory).mode & 0o777).toBe(0o700)
    expect(statSync(snapshot.files.database).mode & 0o777).toBe(0o600)

    await removeWechatSnapshot(snapshot.directory)
    expect(() => statSync(snapshot.directory)).toThrow()
  })

  it('retries and discards a torn WAL copy', async () => {
    const { databasePath } = fixture()
    let torn = false
    const io = {
      ...defaultSnapshotIo,
      async copyFile(source: string, target: string) {
        await defaultSnapshotIo.copyFile(source, target)
        if (!torn && target.endsWith('.db-wal')) {
          torn = true
          writeFileSync(target, Buffer.alloc(32 + 4120))
        }
      },
    }

    const snapshot = await copyWechatSnapshot({ databasePath, io, retries: 3 })
    expect(snapshot.attempts).toBe(2)
    expect(readFileSync(snapshot.files.wal!, 'utf8')).toBe(readFileSync(`${databasePath}-wal`, 'utf8'))
  })

  it('fails closed when every attempt sees a changing source', async () => {
    const { databasePath } = fixture()
    let counter = 0
    const io = {
      ...defaultSnapshotIo,
      async copyFile(source: string, target: string) {
        await defaultSnapshotIo.copyFile(source, target)
        counter += 1
        writeFileSync(source, Buffer.from(`db-main-header-${counter}`))
      },
    }

    await expect(copyWechatSnapshot({ databasePath, io, retries: 2 })).rejects.toBeInstanceOf(SnapshotUnstableError)
  })

  it('keeps the original error after exhausting copies that fail', async () => {
    const { databasePath } = fixture()
    const io = {
      ...defaultSnapshotIo,
      async copyFile() {
        throw new Error('copy failed')
      },
    }

    await expect(copyWechatSnapshot({ databasePath, io, retries: 2 })).rejects.toThrow('copy failed')
  })

  it('rejects a missing database', async () => {
    await expect(copyWechatSnapshot({ databasePath: join(tempDir(), 'missing.db') })).rejects.toThrow('not found')
  })
})

describe('WeChat account resolution', () => {
  it('accepts an explicit account directory', async () => {
    const root = tempDir()
    mkdirSync(join(root, 'db_storage'))
    await expect(resolveWechatAccountDirectory(root)).resolves.toBe(root)
  })

  it('requires an account id when multiple accounts exist', async () => {
    const root = tempDir()
    for (const name of ['wxid_one_abcd', 'wxid_two_abcd']) mkdirSync(join(root, name, 'db_storage'), { recursive: true })

    await expect(resolveWechatAccountDirectory(root)).rejects.toBeInstanceOf(AmbiguousWechatAccountError)
    await expect(resolveWechatAccountDirectory(root, 'wxid_two')).resolves.toBe(join(root, 'wxid_two_abcd'))
  })

  it('selects only message_<n>.db shards and the contact/session databases', async () => {
    const root = tempDir()
    const storage = join(root, 'db_storage')
    mkdirSync(join(storage, 'message'), { recursive: true })
    mkdirSync(join(storage, 'contact'), { recursive: true })
    mkdirSync(join(storage, 'session'), { recursive: true })
    for (const name of ['message_0.db', 'message_1.db', 'message_fts.db', 'biz_message_0.db', 'message_resource.db']) {
      writeFileSync(join(storage, 'message', name), 'x')
    }
    writeFileSync(join(storage, 'contact', 'contact.db'), 'x')
    writeFileSync(join(storage, 'session', 'session.db'), 'x')

    const set = await resolveWechatDatabaseSet(root)
    expect(set.messages.map((path) => path.split('/').pop())).toEqual(['message_0.db', 'message_1.db'])
    expect(set.contact.endsWith('contact/contact.db')).toBe(true)
    expect(set.session.endsWith('session/session.db')).toBe(true)
  })

  it('selects only numbered biz_message shards in numeric order', async () => {
    const root = tempDir()
    const messageDir = join(root, 'db_storage', 'message')
    mkdirSync(messageDir, { recursive: true })
    for (const name of ['biz_message_10.db', 'biz_message_2.db', 'biz_message_fts.db', 'message_0.db']) {
      writeFileSync(join(messageDir, name), 'x')
    }
    mkdirSync(join(root, 'db_storage', 'contact'), { recursive: true })
    writeFileSync(join(root, 'db_storage', 'contact', 'contact.db'), 'x')

    const set = await resolveWechatOfficialAccountDatabaseSet(root)
    expect(set.bizMessages.map((path) => path.split('/').pop())).toEqual(['biz_message_2.db', 'biz_message_10.db'])
    expect(set.contact.endsWith('contact/contact.db')).toBe(true)
  })

  it('fails closed when no official-account shard exists', async () => {
    const root = tempDir()
    mkdirSync(join(root, 'db_storage', 'message'), { recursive: true })
    mkdirSync(join(root, 'db_storage', 'contact'), { recursive: true })
    writeFileSync(join(root, 'db_storage', 'contact', 'contact.db'), 'x')
    await expect(resolveWechatOfficialAccountDatabaseSet(root)).rejects.toThrow('No biz_message_<n>.db')
  })
})
