// @vitest-environment node
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import type { WechatDecryptor } from '../decrypt'
import { prepareOfficialAccountSnapshot } from './snapshot'

const directories: string[] = []
function accountFixture() {
  const root = mkdtempSync(join(tmpdir(), 'zhiliao-official-snapshot-'))
  directories.push(root)
  mkdirSync(join(root, 'db_storage', 'contact'), { recursive: true })
  mkdirSync(join(root, 'db_storage', 'message'), { recursive: true })
  for (const path of [join(root, 'db_storage', 'contact', 'contact.db'), join(root, 'db_storage', 'message', 'biz_message_0.db')]) {
    const db = new DatabaseSync(path); db.exec('create table fixture(id integer)'); db.close()
  }
  return root
}

afterEach(() => { while (directories.length) rmSync(directories.pop()!, { recursive: true, force: true }) })

describe('prepareOfficialAccountSnapshot', () => {
  it('validates outputs and removes all temporary files on cleanup', async () => {
    const paths: string[] = []
    const decryptor: WechatDecryptor = { async decrypt(jobs) {
      for (const job of jobs) { paths.push(job.databasePath, job.outputPath); copyFileSync(job.databasePath, job.outputPath) }
      return jobs.map((job) => ({ name: job.name, ok: true, status: 'ok', pages: 1, walFrames: 0, walCommitted: 0, mode: 'full' as const }))
    } }
    const prepared = await prepareOfficialAccountSnapshot({ accountDirectory: accountFixture(), decryptor })
    expect(prepared.bizDatabasePaths).toHaveLength(1)
    await prepared.cleanup()
    for (const path of paths) expect(() => statSync(path)).toThrow()
  })

  it('cleans snapshots when decryption fails', async () => {
    const inputs: string[] = []
    const decryptor: WechatDecryptor = { async decrypt(jobs) { inputs.push(...jobs.map((job) => job.databasePath)); throw new Error('fixture failure') } }
    await expect(prepareOfficialAccountSnapshot({ accountDirectory: accountFixture(), decryptor })).rejects.toThrow('fixture failure')
    for (const path of inputs) expect(() => statSync(path)).toThrow()
  })
})
