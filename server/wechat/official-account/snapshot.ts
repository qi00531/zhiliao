import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  validateDecryptedDatabase,
  WechatDecryptError,
  type WechatDecryptor,
  type WechatDecryptResult,
} from '../decrypt'
import { copyWechatSnapshot, resolveWechatOfficialAccountDatabaseSet } from '../snapshot'

export interface PreparedOfficialAccountSnapshot {
  contactDatabasePath: string
  bizDatabasePaths: string[]
  decryptMode: 'full' | 'incremental' | 'plain_snapshot'
  walFrames: number
  walCommitted: number
  cleanup(): Promise<void>
}

export async function prepareOfficialAccountSnapshot(options: {
  accountDirectory: string
  decryptor: WechatDecryptor
}): Promise<PreparedOfficialAccountSnapshot> {
  const set = await resolveWechatOfficialAccountDatabaseSet(options.accountDirectory)
  const encryptedDirectories: string[] = []
  let plainDirectory: string | null = null
  const cleanup = async () => {
    await Promise.all(encryptedDirectories.map((directory) => rm(directory, { recursive: true, force: true })))
    if (plainDirectory) await rm(plainDirectory, { recursive: true, force: true })
  }
  try {
    const contact = await copyWechatSnapshot({ databasePath: set.contact, targetName: 'contact' })
    encryptedDirectories.push(contact.directory)
    const biz = []
    for (let index = 0; index < set.bizMessages.length; index++) {
      const snapshot = await copyWechatSnapshot({ databasePath: set.bizMessages[index], targetName: `biz_message_${index}` })
      encryptedDirectories.push(snapshot.directory)
      biz.push(snapshot)
    }
    plainDirectory = await mkdtemp(join(tmpdir(), 'zhiliao-wechat-official-plain-'))
    await chmod(plainDirectory, 0o700)
    const jobs = [
      { name: 'contact', databasePath: contact.files.database, outputPath: join(plainDirectory, 'contact.db') },
      ...biz.map((snapshot, index) => ({
        name: `biz_message_${index}`,
        databasePath: snapshot.files.database,
        outputPath: join(plainDirectory!, `biz_message_${index}.db`),
      })),
    ]
    const results = await options.decryptor.decrypt(jobs)
    const byName = new Map<string, WechatDecryptResult>(results.map((result) => [result.name, result]))
    for (const job of jobs) {
      const result = byName.get(job.name)
      if (!result?.ok) throw new WechatDecryptError(`${job.name}:${result?.status ?? 'missing_result'}`)
      const validation = validateDecryptedDatabase(job.outputPath)
      if (!validation.ok) throw new WechatDecryptError(`${job.name}:${validation.error ?? 'invalid_database'}`)
    }
    return {
      contactDatabasePath: jobs[0].outputPath,
      bizDatabasePaths: jobs.slice(1).map((job) => job.outputPath),
      decryptMode: results.every((result) => result.mode === 'incremental') ? 'incremental' : 'full',
      walFrames: results.reduce((sum, result) => sum + result.walFrames, 0),
      walCommitted: results.reduce((sum, result) => sum + result.walCommitted, 0),
      cleanup,
    }
  } catch (error) {
    await cleanup()
    throw error
  }
}
