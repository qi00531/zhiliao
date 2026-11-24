// @vitest-environment node
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  WechatDecryptError,
  WindowsKeyHelperDecryptor,
  decryptDatabaseSet,
  parseHelperOutput,
  validateDecryptedDatabase,
  type WechatDecryptJob,
  type WechatDecryptResult,
  type WechatDecryptor,
} from './decrypt'
import type { WechatDatabaseSet } from './snapshot'

const temporary: string[] = []
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'zhiliao-decrypt-test-'))
  temporary.push(dir)
  return dir
}

afterEach(() => {
  while (temporary.length) rmSync(temporary.pop()!, { recursive: true, force: true })
})

function sqliteFixture(path: string, table: string) {
  const db = new DatabaseSync(path)
  db.exec(`create table "${table}"(id integer primary key, body text)`)
  db.prepare(`insert into "${table}"(body) values (?)`).run('ok')
  db.close()
}

function sourceSet() {
  const dir = tempDir()
  const set: WechatDatabaseSet = {
    contact: join(dir, 'contact.db'),
    session: join(dir, 'session.db'),
    messages: [join(dir, 'message_0.db'), join(dir, 'message_1.db')],
  }
  sqliteFixture(set.contact, 'contact')
  sqliteFixture(set.session, 'SessionTable')
  sqliteFixture(set.messages[0], 'Msg_a')
  sqliteFixture(set.messages[1], 'Msg_b')
  return { dir, set }
}

function copyingDecryptor(fixtures: Map<string, string>, results?: WechatDecryptResult[]): WechatDecryptor {
  return {
    async decrypt(jobs: WechatDecryptJob[]) {
      return jobs.map((job) => {
        const fixture = fixtures.get(job.name)
        if (fixture) {
          mkdirSync(join(job.outputPath, '..'), { recursive: true })
          copyFileSync(fixture, job.outputPath)
        }
        return results?.find((result) => result.name === job.name) ?? {
          name: job.name, ok: true, status: 'ok', pages: 2, walFrames: 1, walCommitted: 1,
        }
      })
    },
  }
}

describe('decryptDatabaseSet', () => {
  it('decrypts and validates contact, session and every message shard', async () => {
    const { dir, set } = sourceSet()
    const decryptor = copyingDecryptor(new Map([
      ['contact', set.contact],
      ['session', set.session],
      ['message_0', set.messages[0]],
      ['message_1', set.messages[1]],
    ]))
    const output = join(dir, 'plain')
    const plain = await decryptDatabaseSet(decryptor, set, output)

    expect(plain.contact).toBe(join(output, 'contact.db'))
    expect(plain.session).toBe(join(output, 'session.db'))
    expect(plain.messages).toEqual([join(output, 'message_0.db'), join(output, 'message_1.db')])
    expect(plain.mode).toBe('full')
    expect(validateDecryptedDatabase(plain.contact)).toMatchObject({ ok: true, quickCheck: 'ok' })
  })

  it('fails closed when the helper reports a key or decryption failure', async () => {
    const { dir, set } = sourceSet()
    const decryptor = copyingDecryptor(new Map(), [
      { name: 'contact', ok: false, status: 'key_not_found', pages: 0, walFrames: 0, walCommitted: 0 },
    ])
    await expect(decryptDatabaseSet(decryptor, set, join(dir, 'plain'))).rejects.toBeInstanceOf(WechatDecryptError)
  })

  it('fails closed when a plaintext output is not a valid SQLite database', async () => {
    const { dir, set } = sourceSet()
    const decryptor: WechatDecryptor = {
      async decrypt(jobs) {
        for (const job of jobs) {
          mkdirSync(join(job.outputPath, '..'), { recursive: true })
          if (job.name === 'contact') writeFileSync(job.outputPath, Buffer.alloc(8192, 7))
          else copyFileSync(set.contact, job.outputPath)
        }
        return jobs.map((job) => ({ name: job.name, ok: true, status: 'ok', pages: 2, walFrames: 0, walCommitted: 0 }))
      },
    }
    await expect(decryptDatabaseSet(decryptor, set, join(dir, 'plain'))).rejects.toThrow('contact:')
  })

  it('rejects a decryptor that silently omits a job', async () => {
    const { dir, set } = sourceSet()
    const decryptor: WechatDecryptor = { async decrypt() { return [] } }
    await expect(decryptDatabaseSet(decryptor, set, join(dir, 'plain'))).rejects.toThrow('missing_result')
  })
})

describe('validateDecryptedDatabase', () => {
  it('rejects a file that is not page aligned', () => {
    const path = join(tempDir(), 'odd.db')
    writeFileSync(path, Buffer.alloc(4097))
    expect(validateDecryptedDatabase(path)).toMatchObject({ ok: false, error: 'not_page_aligned' })
  })

  it('rejects a database without tables', () => {
    const path = join(tempDir(), 'empty.db')
    const db = new DatabaseSync(path)
    db.exec('create table t(x)')
    db.close()
    const db2 = new DatabaseSync(path)
    db2.exec('drop table t')
    db2.close()
    expect(validateDecryptedDatabase(path).ok).toBe(false)
  })
})

describe('parseHelperOutput', () => {
  it('parses results and stats without any key material', () => {
    const parsed = parseHelperOutput([
      'RESULT|contact|ok|12|3|2',
      'RESULT|session|key_not_found|||',
      'STATS|10|2048|3|4|5',
    ].join('\r\n'))

    expect(parsed.results).toEqual([
      { name: 'contact', ok: true, status: 'ok', pages: 12, walFrames: 3, walCommitted: 2 },
      { name: 'session', ok: false, status: 'key_not_found', pages: 0, walFrames: 0, walCommitted: 0 },
    ])
    expect(parsed.stats).toEqual({ regions: 10, bytes: 2048, literals: 3, saltHits: 4, binaryHits: 5 })
  })

  it('rejects output outside the allowlisted protocol', () => {
    expect(() => parseHelperOutput([
      'RESULT|message_0|ok|12|3|2|incremental',
      "x'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'",
    ].join('\n'))).toThrow('unexpected_output')
  })
})

describe('WindowsKeyHelperDecryptor v2 protocol', () => {
  it('passes the private state directory and protocol version', async () => {
    const calls: string[][] = []
    const decryptor = new WindowsKeyHelperDecryptor({
      helperPath: '/private/key-helper.ps1',
      stateDirectory: '/private/state',
      exec: async (_command, args) => {
        calls.push(args)
        return { stdout: 'RESULT|message_0|ok|10|4|2|incremental\n' }
      },
    })

    await decryptor.decrypt([{
      name: 'message_0',
      databasePath: '/input/message_0.db',
      outputPath: '/out/message_0.db',
    }])

    expect(calls[0]).toContain('-StateDirectory')
    expect(calls[0]).toContain('-ProtocolVersion')
    expect(calls[0]).toContain('2')
  })
})
