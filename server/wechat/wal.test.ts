// @vitest-environment node
import { Buffer } from 'node:buffer'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  WAL_FRAME_HEADER_SIZE,
  WAL_HEADER_SIZE,
  WAL_MAGIC_LE_CHECKSUM,
  WAL_PAGE_SIZE,
  WAL_MAGIC_BE_CHECKSUM,
  parseWalPlan,
  planWalMerge,
  walChecksum,
} from './wal'

interface FrameSpec {
  pageNumber: number
  databaseSizePages?: number
  fill?: number
}

function buildWal(options: {
  frames: FrameSpec[]
  salt1?: number
  salt2?: number
  magic?: number
  truncateFrameBytes?: number
  corruptFrameIndex?: number
  corruptSaltIndex?: number
  corruptHeaderChecksum?: boolean
}): Buffer {
  const pageSize = WAL_PAGE_SIZE
  const salt1 = options.salt1 ?? 0x11223344
  const salt2 = options.salt2 ?? 0x55667788
  const magic = options.magic ?? WAL_MAGIC_LE_CHECKSUM
  const little = (magic & 1) === 0
  const header = Buffer.alloc(WAL_HEADER_SIZE)
  header.writeUInt32BE(magic, 0)
  header.writeUInt32BE(3007000, 4)
  header.writeUInt32BE(pageSize, 8)
  header.writeUInt32BE(0, 12)
  header.writeUInt32BE(salt1, 16)
  header.writeUInt32BE(salt2, 20)
  let state = walChecksum(header, 0, 24, little, [0, 0])
  header.writeUInt32BE(options.corruptHeaderChecksum ? (state[0] ^ 1) >>> 0 : state[0], 24)
  header.writeUInt32BE(state[1], 28)

  const chunks: Buffer[] = [header]
  for (let index = 0; index < options.frames.length; index++) {
    const spec = options.frames[index]
    const frame = Buffer.alloc(WAL_FRAME_HEADER_SIZE + pageSize, spec.fill ?? index + 1)
    frame.writeUInt32BE(spec.pageNumber, 0)
    frame.writeUInt32BE(spec.databaseSizePages ?? 0, 4)
    frame.writeUInt32BE(options.corruptSaltIndex === index ? (salt1 ^ 1) >>> 0 : salt1, 8)
    frame.writeUInt32BE(salt2, 12)
    state = walChecksum(frame, 0, 8, little, state)
    state = walChecksum(frame, WAL_FRAME_HEADER_SIZE, pageSize, little, state)
    frame.writeUInt32BE(state[0], 16)
    frame.writeUInt32BE(state[1], 20)
    if (options.corruptFrameIndex === index) frame[frame.length - 1] ^= 0xFF
    chunks.push(frame)
  }
  let wal = Buffer.concat(chunks)
  if (options.truncateFrameBytes) wal = wal.subarray(0, wal.length - options.truncateFrameBytes)
  return wal
}

const temporary: string[] = []
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'zhiliao-wal-test-'))
  temporary.push(dir)
  return dir
}

afterEach(() => {
  while (temporary.length) rmSync(temporary.pop()!, { recursive: true, force: true })
})

describe('WAL plan', () => {
  it('keeps committed frames and ignores trailing uncommitted frames', () => {
    const wal = buildWal({
      frames: [
        { pageNumber: 1 },
        { pageNumber: 2, databaseSizePages: 2 },
        { pageNumber: 2 },
      ],
    })
    const plan = parseWalPlan(wal)

    expect(plan.valid).toBe(true)
    expect(plan.frames).toHaveLength(3)
    expect(plan.committedFrames).toBe(2)
    expect(plan.databaseSizePages).toBe(2)
    expect(planWalMerge(2, plan)).toMatchObject({ logicalPages: 2 })
    expect(planWalMerge(2, plan).frames).toHaveLength(2)
  })

  it('stops at a frame with a foreign salt', () => {
    const wal = buildWal({
      frames: [
        { pageNumber: 1 },
        { pageNumber: 2, databaseSizePages: 2 },
        { pageNumber: 2, databaseSizePages: 2 },
      ],
      corruptSaltIndex: 1,
    })
    const plan = parseWalPlan(wal)

    expect(plan.valid).toBe(true)
    expect(plan.frames).toHaveLength(1)
    expect(plan.committedFrames).toBe(0)
    expect(plan.reason).toBe('bad_frame')
  })

  it('stops at a frame whose checksum does not chain', () => {
    const wal = buildWal({
      frames: [
        { pageNumber: 1 },
        { pageNumber: 2, databaseSizePages: 2 },
        { pageNumber: 2, databaseSizePages: 2 },
      ],
      corruptFrameIndex: 1,
    })
    const plan = parseWalPlan(wal)

    expect(plan.frames).toHaveLength(1)
    expect(plan.committedFrames).toBe(0)
    expect(plan.databaseSizePages).toBeNull()
  })

  it('rejects a corrupted WAL header checksum', () => {
    const wal = buildWal({ frames: [{ pageNumber: 1, databaseSizePages: 1 }], corruptHeaderChecksum: true })
    const plan = parseWalPlan(wal)

    expect(plan.valid).toBe(false)
    expect(plan.reason).toBe('bad_header_checksum')
  })

  it('accepts a short WAL with only a valid header', () => {
    const wal = buildWal({ frames: [] })
    const plan = parseWalPlan(wal)

    expect(plan).toMatchObject({ valid: true, committedFrames: 0, databaseSizePages: null })
    expect(planWalMerge(3, plan)).toEqual({ logicalPages: 3, frames: [] })
  })

  it('tolerates a partially written trailing frame', () => {
    const wal = buildWal({
      frames: [
        { pageNumber: 1 },
        { pageNumber: 2, databaseSizePages: 2 },
        { pageNumber: 2, databaseSizePages: 2 },
        { pageNumber: 2, databaseSizePages: 2 },
      ],
      truncateFrameBytes: 1000,
    })
    const plan = parseWalPlan(wal)

    expect(plan.valid).toBe(true)
    expect(plan.reason).toBe('truncated_frame')
    expect(plan.committedFrames).toBe(3)
    expect(planWalMerge(2, plan).logicalPages).toBe(2)
  })

  it('honours the commit database size for truncation', () => {
    const wal = buildWal({
      frames: [
        { pageNumber: 1 },
        { pageNumber: 2, databaseSizePages: 2 },
      ],
    })
    expect(planWalMerge(5, parseWalPlan(wal))).toMatchObject({ logicalPages: 2 })
  })

  it('rejects a commit that references a page missing from both sources', () => {
    const wal = buildWal({
      frames: [
        { pageNumber: 1 },
        { pageNumber: 3, databaseSizePages: 3 },
      ],
    })
    expect(() => planWalMerge(1, parseWalPlan(wal))).toThrow('missing_page')
  })

  it('uses big-endian checksum words when the magic says so', () => {
    const wal = buildWal({
      frames: [{ pageNumber: 1, databaseSizePages: 1 }],
      magic: WAL_MAGIC_BE_CHECKSUM,
    })
    expect(parseWalPlan(wal)).toMatchObject({ valid: true, committedFrames: 1 })
  })
})

describe('real SQLite WAL fixture', () => {
  it('shows new rows only when the WAL is present, and parses its committed frames', () => {
    const dir = tempDir()
    const source = join(dir, 'source.db')
    const db = new DatabaseSync(source)
    db.exec('pragma journal_mode = wal')
    db.exec('pragma wal_autocheckpoint = 0')
    db.exec('create table notes(id integer primary key, body text)')
    db.exec("insert into notes(body) values ('第一条')")
    db.exec("insert into notes(body) values ('第二条')")

    // Copy the database and WAL while the writer is still open: the main file
    // alone does not contain the committed rows yet.
    const withoutWal = join(dir, 'without-wal.db')
    const withWal = join(dir, 'with-wal.db')
    copyFileSync(source, withoutWal)
    copyFileSync(source, withWal)
    copyFileSync(`${source}-wal`, `${withWal}-wal`)
    const wal = readFileSync(`${source}-wal`)
    db.close()

    const stale = new DatabaseSync(withoutWal)
    let staleCount: number | null = null
    try {
      staleCount = (stale.prepare('select count(*) as n from notes').get() as { n: number }).n
    } catch {
      staleCount = null
    }
    stale.close()
    expect(staleCount === null || staleCount === 0).toBe(true)

    const current = new DatabaseSync(withWal)
    expect((current.prepare('select count(*) as n from notes').get() as { n: number }).n).toBe(2)
    const pageCount = (current.prepare('pragma page_count').get() as { page_count: number }).page_count
    current.close()

    const plan = parseWalPlan(wal)
    expect(plan.valid).toBe(true)
    expect(plan.committedFrames).toBeGreaterThan(0)
    expect(plan.databaseSizePages).toBe(pageCount)
  })
})
