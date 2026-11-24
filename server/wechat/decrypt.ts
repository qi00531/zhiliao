import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { WechatDatabaseSet } from './snapshot'

const execFileAsync = promisify(execFile)

export interface WechatDecryptJob {
  name: string
  databasePath: string
  outputPath: string
}

export interface WechatDecryptResult {
  name: string
  ok: boolean
  status: string
  pages: number
  walFrames: number
  walCommitted: number
  mode?: 'full' | 'incremental'
}

export interface WechatDecryptor {
  decrypt(jobs: WechatDecryptJob[]): Promise<WechatDecryptResult[]>
}

export interface DecryptedDatabaseSet {
  contact: string
  session: string
  messages: string[]
  pages: number
  walFrames: number
  walCommitted: number
  perDatabase: WechatDecryptResult[]
  mode: 'full' | 'incremental'
}

export interface DecryptedValidation {
  ok: boolean
  quickCheck: string
  pageCount: number
  tables: number
  error?: string
}

export class WechatDecryptError extends Error {
  constructor(readonly status: string) {
    super(`WeChat decryption failed: ${status}`)
    this.name = 'WechatDecryptError'
  }
}

/**
 * Validates the plaintext output produced by the local key helper. A failed
 * quick check means the snapshot is discarded and the cursor must not move.
 */
export function validateDecryptedDatabase(path: string): DecryptedValidation {
  let db: DatabaseSync | null = null
  try {
    const file = statSync(path).size
    if (file % 4096 !== 0) return { ok: false, quickCheck: 'not_checked', pageCount: 0, tables: 0, error: 'not_page_aligned' }
    db = new DatabaseSync(path, { readOnly: true })
    const quick = db.prepare('pragma quick_check').get() as { quick_check?: string } | undefined
    const quickCheck = quick?.quick_check ?? 'unknown'
    const pageCount = (db.prepare('pragma page_count').get() as { page_count?: number } | undefined)?.page_count ?? 0
    const tables = (db.prepare("select count(*) as n from sqlite_master where type = 'table'").get() as { n: number }).n
    if (quickCheck !== 'ok') return { ok: false, quickCheck, pageCount, tables, error: 'quick_check_failed' }
    if (pageCount <= 0 || tables <= 0) return { ok: false, quickCheck, pageCount, tables, error: 'empty_database' }
    return { ok: true, quickCheck, pageCount, tables }
  } catch (error) {
    return {
      ok: false,
      quickCheck: 'error',
      pageCount: 0,
      tables: 0,
      error: error instanceof Error ? error.message : 'open_failed',
    }
  } finally {
    db?.close()
  }
}

function databaseJobs(set: WechatDatabaseSet, outputDirectory: string): WechatDecryptJob[] {
  const jobs: WechatDecryptJob[] = [
    { name: 'contact', databasePath: set.contact, outputPath: join(outputDirectory, 'contact.db') },
    { name: 'session', databasePath: set.session, outputPath: join(outputDirectory, 'session.db') },
  ]
  set.messages.forEach((databasePath, index) => {
    jobs.push({
      name: `message_${index}`,
      databasePath,
      outputPath: join(outputDirectory, `message_${index}.db`),
    })
  })
  return jobs
}

/**
 * Decrypts contact, session and every message shard through the local helper,
 * then validates each plaintext database with SQLite quick_check. The plaintext
 * files live only in the caller's private snapshot directory.
 */
export async function decryptDatabaseSet(
  decryptor: WechatDecryptor,
  set: WechatDatabaseSet,
  outputDirectory: string,
): Promise<DecryptedDatabaseSet> {
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 })
  for (const path of [set.contact, set.session, ...set.messages]) await stat(path)
  const jobs = databaseJobs(set, outputDirectory)
  const results = await decryptor.decrypt(jobs)

  const byName = new Map(results.map((result) => [result.name, result]))
  for (const job of jobs) {
    const result = byName.get(job.name)
    if (!result) throw new WechatDecryptError(`${job.name}:missing_result`)
    if (!result.ok) throw new WechatDecryptError(`${job.name}:${result.status}`)
    const validation = validateDecryptedDatabase(job.outputPath)
    if (!validation.ok) throw new WechatDecryptError(`${job.name}:${validation.error ?? 'invalid_database'}`)
  }

  return {
    contact: jobs.find((job) => job.name === 'contact')!.outputPath,
    session: jobs.find((job) => job.name === 'session')!.outputPath,
    messages: jobs.filter((job) => job.name.startsWith('message_')).map((job) => job.outputPath),
    pages: results.reduce((total, result) => total + result.pages, 0),
    walFrames: results.reduce((total, result) => total + result.walFrames, 0),
    walCommitted: results.reduce((total, result) => total + result.walCommitted, 0),
    perDatabase: results,
    mode: results.every((result) => result.mode === 'incremental') ? 'incremental' : 'full',
  }
}

export interface HelperOutput {
  results: WechatDecryptResult[]
  stats: { regions: number; bytes: number; literals: number; saltHits: number; binaryHits: number } | null
}

/**
 * Parses the helper's line protocol. The helper never emits key material; each
 * RESULT line contains only a database name, status and page/frame counts.
 */
export function parseHelperOutput(stdout: string): HelperOutput {
  const results: WechatDecryptResult[] = []
  let stats: HelperOutput['stats'] = null
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const parts = line.split('|')
    if (parts[0] === 'RESULT' && (parts.length === 6 || parts.length === 7)) {
      const values = parts.slice(3, 6)
      if (values.some((value) => value !== '' && !/^\d+$/.test(value))) {
        throw new WechatDecryptError('unexpected_output')
      }
      const mode = parts[6]
      if (mode !== undefined && mode !== 'full' && mode !== 'incremental') {
        throw new WechatDecryptError('unexpected_output')
      }
      results.push({
        name: parts[1],
        ok: parts[2] === 'ok',
        status: parts[2],
        pages: Number.parseInt(parts[3] || '0', 10) || 0,
        walFrames: Number.parseInt(parts[4] || '0', 10) || 0,
        walCommitted: Number.parseInt(parts[5] || '0', 10) || 0,
        ...(mode ? { mode } : {}),
      })
    } else if (parts[0] === 'STATS' && parts.length === 6) {
      if (parts.slice(1).some((value) => !/^\d+$/.test(value))) {
        throw new WechatDecryptError('unexpected_output')
      }
      stats = {
        regions: Number.parseInt(parts[1], 10) || 0,
        bytes: Number.parseInt(parts[2], 10) || 0,
        literals: Number.parseInt(parts[3], 10) || 0,
        saltHits: Number.parseInt(parts[4], 10) || 0,
        binaryHits: Number.parseInt(parts[5], 10) || 0,
      }
    } else {
      throw new WechatDecryptError('unexpected_output')
    }
  }
  return { results, stats }
}

async function windowsPath(path: string) {
  if (process.platform === 'win32') return path
  const { stdout } = await execFileAsync('wslpath', ['-w', path])
  return stdout.trim()
}

export interface WindowsKeyHelperOptions {
  helperPath: string
  stateDirectory: string
  timeoutMs?: number
  exec?: (command: string, args: string[], options: { timeout: number; maxBuffer: number }) => Promise<{ stdout: string }>
}

/**
 * Production decryptor: delegates key acquisition, page decryption and WAL
 * merging to a reviewed Windows helper. The key never crosses the process
 * boundary; only RESULT metadata is parsed here.
 */
export class WindowsKeyHelperDecryptor implements WechatDecryptor {
  constructor(private readonly options: WindowsKeyHelperOptions) {}

  async decrypt(jobs: WechatDecryptJob[]): Promise<WechatDecryptResult[]> {
    if (jobs.length === 0) return []
    const helper = await windowsPath(this.options.helperPath)
    const stateDirectory = await windowsPath(this.options.stateDirectory)
    const spec = (await Promise.all(jobs.map(async (job) =>
      `${job.name}|${await windowsPath(job.databasePath)}|${await windowsPath(job.outputPath)}`)))
      .join(';')
    const exec = this.options.exec ?? (async (command, args, options) => {
      const result = await execFileAsync(command, args, options)
      return { stdout: result.stdout }
    })
    try {
      const { stdout } = await exec(
        'powershell.exe',
        [
          '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
          '-File', helper,
          '-Jobs', spec,
          '-StateDirectory', stateDirectory,
          '-ProtocolVersion', '2',
        ],
        { timeout: this.options.timeoutMs ?? 180_000, maxBuffer: 1024 * 1024 },
      )
      return parseHelperOutput(stdout).results
    } catch (error) {
      const value = error as { code?: number | string; killed?: boolean; stdout?: string }
      const detail = (value.stdout ?? '').split(/\r?\n/).find((line) => line.startsWith('ERROR|'))
      const suffix = [
        value.code !== undefined ? `code=${value.code}` : null,
        value.killed ? 'killed' : null,
        detail ? detail.slice(0, 200) : null,
      ].filter(Boolean).join(';')
      throw new WechatDecryptError(`helper_failed${suffix ? `:${suffix}` : ''}`)
    }
  }
}
