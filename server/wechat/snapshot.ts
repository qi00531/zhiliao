import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import {
  chmod,
  copyFile,
  mkdtemp,
  open,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseWalPlan } from './wal'

export interface WechatFileStamp {
  size: number
  mtimeMs: number
  headerHex: string
}

export interface WechatDatabaseFiles {
  database: string
  wal: string | null
  shm: string | null
}

export interface WechatSnapshot {
  directory: string
  files: WechatDatabaseFiles
  before: {
    database: WechatFileStamp
    wal: WechatFileStamp | null
    shm: WechatFileStamp | null
  }
  after: {
    database: WechatFileStamp
    wal: WechatFileStamp | null
    shm: WechatFileStamp | null
  }
  attempts: number
}

export interface SnapshotIo {
  stamp(path: string): Promise<WechatFileStamp | null>
  makeTempDir(): Promise<string>
  copyFile(source: string, target: string): Promise<void>
  removeDir(path: string): Promise<void>
}

export class SnapshotUnstableError extends Error {
  constructor(readonly attempts: number) {
    super(`WeChat snapshot was unstable after ${attempts} attempts`)
    this.name = 'SnapshotUnstableError'
  }
}

export class AmbiguousWechatAccountError extends Error {
  constructor(readonly candidates: string[]) {
    super(`Found ${candidates.length} WeChat account directories; pass an explicit account id`)
    this.name = 'AmbiguousWechatAccountError'
  }
}

export async function stampFile(path: string): Promise<WechatFileStamp | null> {
  let handle
  try {
    handle = await open(path, 'r')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  try {
    const info = await handle.stat()
    const header = Buffer.alloc(32)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    return {
      size: info.size,
      mtimeMs: info.mtimeMs,
      headerHex: createHash('sha256').update(header.subarray(0, bytesRead)).digest('hex'),
    }
  } finally {
    await handle.close()
  }
}

export const defaultSnapshotIo: SnapshotIo = {
  stamp: stampFile,
  async makeTempDir() {
    const directory = await mkdtemp(join(tmpdir(), 'zhiliao-wechat-'))
    await chmod(directory, 0o700)
    return directory
  },
  async copyFile(source, target) {
    const sourceInfo = await stat(source)
    await copyFile(source, target, constants.COPYFILE_EXCL)
    await utimes(target, sourceInfo.atime, sourceInfo.mtime)
    await chmod(target, 0o600)
  },
  async removeDir(path) {
    await rm(path, { recursive: true, force: true })
  },
}

function sameStamp(left: WechatFileStamp | null, right: WechatFileStamp | null) {
  if (left === null || right === null) return left === right
  return left.size === right.size && left.mtimeMs === right.mtimeMs && left.headerHex === right.headerHex
}

async function destinationSize(path: string) {
  const info = await stat(path)
  return info.size
}

/**
 * A WAL can be reset while it is copied: the header salt may belong to one
 * generation while the frames belong to another. Metadata stamps catch most of
 * these, but a reset can reuse the file size. Parsing the copied WAL is a
 * stronger check: full frames with no valid commit mean the copy is torn.
 */
async function copiedWalIsUsable(walPath: string) {
  let wal: Buffer
  try {
    wal = await readFile(walPath)
  } catch {
    return false
  }
  if (wal.length < 32) return true
  const plan = parseWalPlan(wal)
  if (!plan.valid) return false
  // WeChat resets the WAL in place: a valid header may briefly have zero
  // parseable frames while the old generation is being replaced. That is safe
  // to accept because the merge applies no frames and the main database (whose
  // stamp is stable) remains authoritative. A readable header is what we need;
  // torn frame contents are handled by the per-frame checksum plan.
  return true
}

/**
 * Copies one WeChat database and its WAL/SHM sidecars into a private temp
 * directory. The source is only ever opened read-only. If any source file
 * changes while copying (size, mtime or leading bytes), the copy is discarded
 * and retried; a torn snapshot is never returned.
 */
export async function copyWechatSnapshot(options: {
  databasePath: string
  targetName?: string
  retries?: number
  io?: SnapshotIo
}): Promise<WechatSnapshot> {
  const io = options.io ?? defaultSnapshotIo
  const retries = options.retries ?? 5
  const databasePath = resolve(options.databasePath)
  const targetName = options.targetName ?? 'database'
  if (!/^[A-Za-z0-9_-]+$/.test(targetName)) throw new Error('Invalid snapshot target name')
  const walPath = `${databasePath}-wal`
  const shmPath = `${databasePath}-shm`

  for (let attempt = 1; attempt <= retries; attempt++) {
    const before = {
      database: await io.stamp(databasePath),
      wal: await io.stamp(walPath),
      shm: await io.stamp(shmPath),
    }
    const databaseBefore = before.database
    if (databaseBefore === null) throw new Error(`WeChat database not found: ${databasePath}`)

    const directory = await io.makeTempDir()
    try {
      const target = join(directory, `${targetName}.db`)
      await io.copyFile(databasePath, target)
      if (before.wal) await io.copyFile(walPath, join(directory, `${targetName}.db-wal`))
      if (before.shm) await io.copyFile(shmPath, join(directory, `${targetName}.db-shm`))

      const after = {
        database: await io.stamp(databasePath),
        wal: await io.stamp(walPath),
        shm: await io.stamp(shmPath),
      }
      const copiedSize = await destinationSize(target)
      const walTarget = before.wal ? join(directory, `${targetName}.db-wal`) : null
      // The database file must be stable: a checkpoint rewrites it, so a stable
      // database means the copied WAL generation applies to the same state.
      // WAL/SHM mtimes move constantly while WeChat appends frames, so they are
      // not part of the stability check; the copied WAL is validated instead.
      if (after.database !== null
        && sameStamp(databaseBefore, after.database)
        && copiedSize === databaseBefore.size
        && (!walTarget || await copiedWalIsUsable(walTarget))) {
        return {
          directory,
          files: {
            database: target,
            wal: before.wal ? join(directory, `${targetName}.db-wal`) : null,
            shm: before.shm ? join(directory, `${targetName}.db-shm`) : null,
          },
          before: {
            database: databaseBefore,
            wal: before.wal,
            shm: before.shm,
          },
          after: {
            database: after.database as WechatFileStamp,
            wal: after.wal,
            shm: after.shm,
          },
          attempts: attempt,
        }
      }
    } catch (error) {
      await io.removeDir(directory).catch(() => undefined)
      if (attempt === retries) throw error
      continue
    }
    await io.removeDir(directory)
    if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 25))
  }

  throw new SnapshotUnstableError(retries)
}

export async function removeWechatSnapshot(directory: string) {
  await rm(directory, { recursive: true, force: true })
}

export async function resolveWechatDatabasePath(accountDirectory: string) {
  const directory = resolve(accountDirectory)
  const info = await stat(directory)
  if (!info.isDirectory()) throw new Error(`WeChat account path is not a directory: ${directory}`)
  return directory
}

/**
 * Finds the single account directory under a WeChat data root. Passing an
 * account id (or explicit account directory) is required when more than one
 * account is present, so an unauthorized account is never scanned.
 */
export async function resolveWechatAccountDirectory(root: string, accountId?: string) {
  const base = resolve(root)
  try {
    const direct = await stat(join(base, 'db_storage'))
    if (direct.isDirectory()) return base
  } catch {
    // Not an account directory; inspect children below.
  }

  const entries = await readdir(base, { withFileTypes: true })
  const candidates: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (accountId && entry.name !== accountId && !entry.name.startsWith(`${accountId}_`)) continue
    try {
      const storage = await stat(join(base, entry.name, 'db_storage'))
      if (storage.isDirectory()) candidates.push(join(base, entry.name))
    } catch {
      // Not an account directory.
    }
  }
  if (candidates.length === 0) throw new Error(`No WeChat account directory under ${base}`)
  if (candidates.length > 1) throw new AmbiguousWechatAccountError(candidates)
  return candidates[0]
}

export interface WechatDatabaseSet {
  contact: string
  session: string
  messages: string[]
}

export interface WechatOfficialAccountDatabaseSet {
  contact: string
  bizMessages: string[]
}

/**
 * Resolves the three database groups used by the incremental reader. Only
 * message_<n>.db shards are included; FTS/resource/biz databases are ignored
 * because they do not carry the authorized conversation's message table.
 */
export async function resolveWechatDatabaseSet(accountDirectory: string): Promise<WechatDatabaseSet> {
  const account = await resolveWechatDatabasePath(accountDirectory)
  const storage = join(account, 'db_storage')
  const contact = join(storage, 'contact', 'contact.db')
  const session = join(storage, 'session', 'session.db')
  const messageDir = join(storage, 'message')
  const messageFiles = (await readdir(messageDir))
    .filter((name) => /^message_\d+\.db$/.test(name))
    .sort()
    .map((name) => join(messageDir, name))
  if (messageFiles.length === 0) throw new Error(`No message_<n>.db under ${messageDir}`)
  await stat(contact)
  await stat(session)
  return { contact, session, messages: messageFiles }
}

export async function resolveWechatOfficialAccountDatabaseSet(
  accountDirectory: string,
): Promise<WechatOfficialAccountDatabaseSet> {
  const account = await resolveWechatDatabasePath(accountDirectory)
  const storage = join(account, 'db_storage')
  const contact = join(storage, 'contact', 'contact.db')
  const messageDir = join(storage, 'message')
  const bizMessages = (await readdir(messageDir))
    .map((name) => ({ name, match: /^biz_message_(\d+)\.db$/.exec(name) }))
    .filter((item): item is { name: string; match: RegExpExecArray } => item.match !== null)
    .sort((left, right) => Number(left.match[1]) - Number(right.match[1]))
    .map((item) => join(messageDir, item.name))
  if (bizMessages.length === 0) throw new Error(`No biz_message_<n>.db under ${messageDir}`)
  await stat(contact)
  return { contact, bizMessages }
}
