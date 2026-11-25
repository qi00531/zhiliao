import { Buffer } from 'node:buffer'

export const WAL_PAGE_SIZE = 4096
export const WAL_HEADER_SIZE = 32
export const WAL_FRAME_HEADER_SIZE = 24
export const SQLITE_WAL_VERSION = 3007000
export const WAL_MAGIC_LE_CHECKSUM = 0x377f0682
export const WAL_MAGIC_BE_CHECKSUM = 0x377f0683

export interface WalHeader {
  magic: number
  version: number
  pageSize: number
  checkpointSequence: number
  salt1: number
  salt2: number
}

export interface WalFrame {
  index: number
  pageNumber: number
  databaseSizePages: number
  page: Buffer
}

export interface WalPlan {
  valid: boolean
  reason?: 'too_short' | 'bad_magic' | 'bad_version' | 'bad_page_size' | 'bad_header_checksum' | 'bad_frame' | 'truncated_frame'
  header: WalHeader | null
  frames: WalFrame[]
  committedFrames: number
  databaseSizePages: number | null
}

export interface WalMergePlan {
  logicalPages: number
  frames: WalFrame[]
}

export class WalMergeError extends Error {
  constructor(readonly reason: 'missing_page' | 'invalid_database_size') {
    super(`WAL merge rejected: ${reason}`)
    this.name = 'WalMergeError'
  }
}

/**
 * SQLite WAL checksums are cumulative over 8-byte words. The magic number's
 * low bit selects whether words are read little-endian (0x...82) or
 * big-endian (0x...83), matching SQLite's walChecksumBytes().
 */
export function walChecksum(
  data: Buffer,
  offset: number,
  length: number,
  littleEndian: boolean,
  state: [number, number],
): [number, number] {
  let [s0, s1] = state
  const end = offset + length
  for (let cursor = offset; cursor + 7 < end; cursor += 8) {
    const a = littleEndian ? data.readUInt32LE(cursor) : data.readUInt32BE(cursor)
    const b = littleEndian ? data.readUInt32LE(cursor + 4) : data.readUInt32BE(cursor + 4)
    s0 = (s0 + a + s1) >>> 0
    s1 = (s1 + b + s0) >>> 0
  }
  return [s0, s1]
}

export function parseWalHeader(wal: Buffer): { header: WalHeader; littleEndian: boolean } | null {
  if (wal.length < WAL_HEADER_SIZE) return null
  const magic = wal.readUInt32BE(0)
  if (magic !== WAL_MAGIC_LE_CHECKSUM && magic !== WAL_MAGIC_BE_CHECKSUM) return null
  const header: WalHeader = {
    magic,
    version: wal.readUInt32BE(4),
    pageSize: wal.readUInt32BE(8),
    checkpointSequence: wal.readUInt32BE(12),
    salt1: wal.readUInt32BE(16),
    salt2: wal.readUInt32BE(20),
  }
  return { header, littleEndian: (magic & 1) === 0 }
}

/**
 * Parses the WAL sidecar without decrypting it. Frame headers, salts and
 * checksums are plaintext, so this is safe to run on a copied WAL and is the
 * authority for which frames may be merged. It never returns page contents
 * beyond the raw frame bytes.
 */
export function parseWalPlan(wal: Buffer, pageSize = WAL_PAGE_SIZE): WalPlan {
  const empty: WalPlan = {
    valid: false,
    header: null,
    frames: [],
    committedFrames: 0,
    databaseSizePages: null,
  }
  if (wal.length < WAL_HEADER_SIZE) return { ...empty, reason: 'too_short' }

  const parsed = parseWalHeader(wal)
  if (!parsed) return { ...empty, reason: 'bad_magic' }
  const { header, littleEndian } = parsed
  if (header.version !== SQLITE_WAL_VERSION) return { ...empty, header, reason: 'bad_version' }
  if (header.pageSize !== pageSize) return { ...empty, header, reason: 'bad_page_size' }

  const [s0, s1] = walChecksum(wal, 0, 24, littleEndian, [0, 0])
  if (s0 !== wal.readUInt32BE(24) || s1 !== wal.readUInt32BE(28)) {
    return { ...empty, header, reason: 'bad_header_checksum' }
  }

  const frameSize = WAL_FRAME_HEADER_SIZE + pageSize
  const frames: WalFrame[] = []
  // The header checksum seeds the cumulative frame checksum chain.
  let state: [number, number] = [s0, s1]
  let lastCommit = -1
  let reason: WalPlan['reason']

  const available = Math.floor((wal.length - WAL_HEADER_SIZE) / frameSize)
  for (let index = 0; index < available; index++) {
    const offset = WAL_HEADER_SIZE + index * frameSize
    const pageNumber = wal.readUInt32BE(offset)
    const databaseSizePages = wal.readUInt32BE(offset + 4)
    const salt1 = wal.readUInt32BE(offset + 8)
    const salt2 = wal.readUInt32BE(offset + 12)
    const checksum0 = wal.readUInt32BE(offset + 16)
    const checksum1 = wal.readUInt32BE(offset + 20)
    if (salt1 !== header.salt1 || salt2 !== header.salt2) break

    state = walChecksum(wal, offset, 8, littleEndian, state)
    state = walChecksum(wal, offset + WAL_FRAME_HEADER_SIZE, pageSize, littleEndian, state)
    if (state[0] !== checksum0 || state[1] !== checksum1) break

    frames.push({
      index,
      pageNumber,
      databaseSizePages,
      page: wal.subarray(offset + WAL_FRAME_HEADER_SIZE, offset + frameSize),
    })
    if (databaseSizePages > 0) lastCommit = frames.length - 1
  }

  const remainder = (wal.length - WAL_HEADER_SIZE) % frameSize
  if (frames.length < available) {
    // A bad salt/checksum means this frame and everything after it are invalid.
    reason = 'bad_frame'
  } else if (remainder !== 0) {
    reason = 'truncated_frame'
  }

  return {
    valid: true,
    ...(reason ? { reason } : {}),
    header,
    frames,
    committedFrames: lastCommit + 1,
    databaseSizePages: lastCommit >= 0 ? frames[lastCommit].databaseSizePages : null,
  }
}

/**
 * Produces the page plan for a merged plaintext database. Only frames up to
 * and including the last commit marker are eligible; trailing uncommitted
 * frames are ignored. The last commit's database size may truncate pages that
 * still exist in the main database.
 */
export function planWalMerge(mainPages: number, plan: WalPlan): WalMergePlan {
  if (mainPages <= 0) throw new WalMergeError('invalid_database_size')
  if (!plan.valid || plan.committedFrames === 0 || plan.databaseSizePages === null) {
    return { logicalPages: mainPages, frames: [] }
  }
  const logicalPages = plan.databaseSizePages
  if (logicalPages <= 0) throw new WalMergeError('invalid_database_size')

  const frames = plan.frames.slice(0, plan.committedFrames)
  const fromWal = new Set<number>()
  for (const frame of frames) {
    if (frame.pageNumber > 0 && frame.pageNumber <= logicalPages) fromWal.add(frame.pageNumber)
  }
  for (let page = 1; page <= logicalPages; page++) {
    if (page > mainPages && !fromWal.has(page)) throw new WalMergeError('missing_page')
  }
  return { logicalPages, frames }
}
