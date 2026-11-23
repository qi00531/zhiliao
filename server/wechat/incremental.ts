export interface FileStamp {
  size: number
  mtimeMs: number
  headerHex: string
}

export interface WalGeneration {
  magic: number
  version: number
  pageSize: number
  checkpointSequence: number
  salt1: number
  salt2: number
}

export interface WechatIncrementState {
  database: FileStamp
  wal: WalGeneration
  committedFrames: number
  checksum0: number
  checksum1: number
}

export interface WechatIncrementObservation {
  database: FileStamp
  wal: WalGeneration
  committedFrames: number
  prefixChecksum0: number
  prefixChecksum1: number
  baselineExists: boolean
}

export type IncrementDecision =
  | { mode: 'incremental'; fromFrame: number }
  | {
    mode: 'full'
    reason:
      | 'no_state'
      | 'database_changed'
      | 'wal_reset'
      | 'wal_replaced'
      | 'checksum_mismatch'
      | 'baseline_missing'
  }

function sameDatabaseStamp(left: FileStamp, right: FileStamp) {
  return left.size === right.size
    && left.mtimeMs === right.mtimeMs
    && left.headerHex === right.headerHex
}

function sameWalGeneration(left: WalGeneration, right: WalGeneration) {
  return left.magic === right.magic
    && left.version === right.version
    && left.pageSize === right.pageSize
    && left.checkpointSequence === right.checkpointSequence
    && left.salt1 === right.salt1
    && left.salt2 === right.salt2
}

export function decideWechatIncrement(
  previous: WechatIncrementState | null,
  current: WechatIncrementObservation,
): IncrementDecision {
  if (!previous) return { mode: 'full', reason: 'no_state' }
  if (!current.baselineExists) return { mode: 'full', reason: 'baseline_missing' }
  if (!sameDatabaseStamp(previous.database, current.database)) {
    return { mode: 'full', reason: 'database_changed' }
  }
  if (!sameWalGeneration(previous.wal, current.wal)) {
    return { mode: 'full', reason: 'wal_replaced' }
  }
  if (current.committedFrames < previous.committedFrames) {
    return { mode: 'full', reason: 'wal_reset' }
  }
  if (current.prefixChecksum0 !== previous.checksum0
    || current.prefixChecksum1 !== previous.checksum1) {
    return { mode: 'full', reason: 'checksum_mismatch' }
  }
  return { mode: 'incremental', fromFrame: previous.committedFrames }
}
