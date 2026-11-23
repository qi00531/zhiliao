// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  decideWechatIncrement,
  type FileStamp,
  type WalGeneration,
  type WechatIncrementObservation,
  type WechatIncrementState,
} from './incremental'

const database: FileStamp = { size: 20_578_304, mtimeMs: 1000, headerHex: 'db-header' }
const wal: WalGeneration = {
  magic: 0x377f0682,
  version: 3007000,
  pageSize: 4096,
  checkpointSequence: 202,
  salt1: 0x11223344,
  salt2: 0x55667788,
}

function state(overrides: Partial<WechatIncrementState> = {}): WechatIncrementState {
  return {
    database,
    wal,
    committedFrames: 12,
    checksum0: 10,
    checksum1: 20,
    ...overrides,
  }
}

function observation(overrides: Partial<WechatIncrementObservation> = {}): WechatIncrementObservation {
  return {
    database,
    wal,
    committedFrames: 15,
    prefixChecksum0: 10,
    prefixChecksum1: 20,
    baselineExists: true,
    ...overrides,
  }
}

describe('decideWechatIncrement', () => {
  it('continues only when the database stamp and WAL generation are unchanged', () => {
    expect(decideWechatIncrement(state(), observation())).toEqual({ mode: 'incremental', fromFrame: 12 })
  })

  it('uses a full snapshot when no prior state exists', () => {
    expect(decideWechatIncrement(null, observation())).toEqual({ mode: 'full', reason: 'no_state' })
  })

  it('uses a full snapshot when the plaintext baseline is missing', () => {
    expect(decideWechatIncrement(state(), observation({ baselineExists: false })))
      .toEqual({ mode: 'full', reason: 'baseline_missing' })
  })

  it('uses a full snapshot after a database checkpoint changes the main file', () => {
    expect(decideWechatIncrement(state(), observation({
      database: { ...database, mtimeMs: database.mtimeMs + 1 },
    }))).toEqual({ mode: 'full', reason: 'database_changed' })
  })

  it('uses a full snapshot when the WAL generation changes', () => {
    expect(decideWechatIncrement(state(), observation({
      wal: { ...wal, salt1: wal.salt1 ^ 1 },
    }))).toEqual({ mode: 'full', reason: 'wal_replaced' })
  })

  it('uses a full snapshot when the WAL resets to fewer committed frames', () => {
    expect(decideWechatIncrement(state(), observation({ committedFrames: 3 })))
      .toEqual({ mode: 'full', reason: 'wal_reset' })
  })

  it('uses a full snapshot when the prior frame checksum no longer chains', () => {
    expect(decideWechatIncrement(state(), observation({ prefixChecksum1: 21 })))
      .toEqual({ mode: 'full', reason: 'checksum_mismatch' })
  })
})
