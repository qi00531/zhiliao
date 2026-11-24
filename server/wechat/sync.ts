import { createHash } from 'node:crypto'
import type { SnapshotInput } from '../information/repository'
import {
  findContactByUsername,
  findMessageTables,
  latestAcrossTables,
  readMessagesAcrossShards,
  resolveAuthorizedSession,
  type WechatCursor,
  type WechatMessageRecord,
  type WechatMessageTable,
} from './reader'

export interface AuthorizedWechatSession {
  /** The user-supplied display name that authorized this conversation. */
  authorizationKey: string
  /** The stable conversation username (never used as a cursor). */
  sessionId: string
  /** The current display name from contact.db. */
  displayName: string
  matchedBy: 'remark' | 'nick_name' | 'alias' | 'username' | 'manual'
}

export interface StoredWechatCursor extends WechatCursor {
  /** Message time recorded at baseline; lookback never crosses it. */
  baselineTime: number | null
  baselinedAt: Date | null
  lastPolledAt: Date | null
}

export interface WechatIngestResult {
  ingested: number
  needsParser: number
  skipped: number
}

export interface WechatIngestInput {
  session: AuthorizedWechatSession
  messages: WechatMessageRecord[]
  nextCursor: WechatCursor
  now: Date
}

export interface WechatSyncStore {
  getAuthorizedSession(authorizationKey: string): Promise<AuthorizedWechatSession | null>
  authorizeSession(session: AuthorizedWechatSession): Promise<void>
  getCursor(sessionId: string): Promise<StoredWechatCursor | null>
  saveBaseline(sessionId: string, cursor: WechatCursor, now: Date): Promise<void>
  /** Records a completed poll without changing the message cursor. */
  touch(sessionId: string, now: Date): Promise<void>
  /**
   * Persists seen messages, snapshots and the cursor in one transaction. If it
   * throws, nothing is committed and the caller must not advance the cursor.
   */
  ingest(input: WechatIngestInput): Promise<WechatIngestResult>
  recordFailure?(sessionId: string, reason: string): Promise<void>
}

export interface WechatSyncPreparedData {
  contactDatabasePath?: string
  /** Explicitly authorized session resolved from a user-provided plaintext snapshot. */
  sessionCandidate?: AuthorizedWechatSession
  messageDatabasePaths: string[]
  pages: number
  walFrames: number
  decryptMode?: 'full' | 'incremental'
  cleanup?: () => Promise<void>
}

export type WechatSyncOutcome =
  | {
      status: 'baselined'
      session: AuthorizedWechatSession
      cursor: WechatCursor
      pages: number
      walFrames: number
      decryptMode?: 'full' | 'incremental'
    }
  | {
      status: 'idle'
      session: AuthorizedWechatSession
      cursor: WechatCursor
      pages: number
      walFrames: number
      decryptMode?: 'full' | 'incremental'
    }
  | {
      status: 'ingested'
      session: AuthorizedWechatSession
      cursor: WechatCursor
      messages: number
      ingested: number
      needsParser: number
      skipped: number
      detectionDelayMs: number | null
      pages: number
      walFrames: number
      decryptMode?: 'full' | 'incremental'
    }

export class WechatSessionNotFoundError extends Error {
  constructor(readonly displayName: string) {
    super('Authorized WeChat group was not found in contact.db')
    this.name = 'WechatSessionNotFoundError'
  }
}

export class WechatSyncError extends Error {
  constructor(readonly reason: string) {
    super(`WeChat sync failed: ${reason}`)
    this.name = 'WechatSyncError'
  }
}

export function snapshotInputFor(
  session: AuthorizedWechatSession,
  message: WechatMessageRecord,
): SnapshotInput | null {
  if (message.kind !== 'text' || message.decodeStatus !== 'text') return null
  const text = message.text ?? ''
  if (text.trim().length === 0) return null
  return {
    kind: 'wechat',
    canonicalKey: `wechat:${session.sessionId}`,
    stableKey: `wechat:${session.sessionId}:${message.stableId}`,
    title: `微信 · ${session.displayName}`,
    mimeType: 'text/plain',
    contentText: text,
    contentBytes: null,
    contentSha256: createHash('sha256').update(text).digest('hex'),
    sourceUrl: null,
    locator: `wechat://${session.sessionId}/${message.stableId}`,
    excerpt: text.slice(0, 80),
  }
}

function maxCursor(current: WechatCursor, messages: WechatMessageRecord[]): WechatCursor {
  let next = current
  for (const message of messages) {
    if (message.sentAtSeconds > next.sentAtSeconds
      || (message.sentAtSeconds === next.sentAtSeconds && message.localId > next.localId)) {
      next = { sentAtSeconds: message.sentAtSeconds, localId: message.localId }
    }
  }
  return next
}

function requireTables(databasePaths: string[], sessionId: string): WechatMessageTable[] {
  const tables = findMessageTables(databasePaths, sessionId)
  if (tables.length === 0) throw new WechatSyncError('message_table_missing')
  return tables
}

/**
 * Runs one read-only poll against an already-decrypted, quick-checked snapshot.
 * Baseline runs never ingest history. Incremental runs use a short lookback so
 * late/out-of-order writes are reconsidered, relying on the seen table for
 * deduplication. The cursor advances only through a successful transaction.
 */
export async function syncOnce(deps: {
  authorizationKey: string
  prepare: () => Promise<WechatSyncPreparedData>
  store: WechatSyncStore
  now?: () => Date
  lookbackSeconds?: number
  limit?: number
}): Promise<WechatSyncOutcome> {
  const now = deps.now?.() ?? new Date()
  let prepared: WechatSyncPreparedData | null = null
  let session: AuthorizedWechatSession | null = null
  try {
    prepared = await deps.prepare()
    session = await deps.store.getAuthorizedSession(deps.authorizationKey)
    if (!session) {
      if (prepared.sessionCandidate?.authorizationKey === deps.authorizationKey) session = prepared.sessionCandidate
      else {
        if (!prepared.contactDatabasePath) throw new WechatSessionNotFoundError(deps.authorizationKey)
        const match = resolveAuthorizedSession(prepared.contactDatabasePath, deps.authorizationKey)
        if (!match) throw new WechatSessionNotFoundError(deps.authorizationKey)
        session = {
          authorizationKey: deps.authorizationKey,
          sessionId: match.username,
          displayName: match.displayName,
          matchedBy: match.matchedBy,
        }
      }
      await deps.store.authorizeSession(session)
    } else if (prepared.contactDatabasePath) {
      const current = findContactByUsername(prepared.contactDatabasePath, session.sessionId)
      if (current && current.displayName !== session.displayName) {
        session = { ...session, displayName: current.displayName }
        await deps.store.authorizeSession(session)
      }
    }

    if (prepared.sessionCandidate && session.sessionId !== prepared.sessionCandidate.sessionId) {
      throw new WechatSyncError('authorized_session_mismatch')
    }

    const authorized = session
    const tables = requireTables(prepared.messageDatabasePaths, authorized.sessionId)
    const stored = await deps.store.getCursor(authorized.sessionId)

    if (!stored) {
      const latest = latestAcrossTables(tables)
      const cursor: WechatCursor = latest
        ? { sentAtSeconds: latest.sentAtSeconds, localId: latest.localId }
        : { sentAtSeconds: 0, localId: 0 }
      await deps.store.saveBaseline(authorized.sessionId, cursor, now)
      return {
        status: 'baselined',
        session: authorized,
        cursor,
        pages: prepared.pages,
        walFrames: prepared.walFrames,
        ...(prepared.decryptMode ? { decryptMode: prepared.decryptMode } : {}),
      }
    }

    const lookback = stored.lastPolledAt ? (deps.lookbackSeconds ?? 300) : 0
    const messages = readMessagesAcrossShards(tables, {
      since: { sentAtSeconds: stored.sentAtSeconds, localId: stored.localId },
      lookbackSeconds: lookback,
      floorSeconds: stored.baselineTime ?? stored.sentAtSeconds,
      limit: deps.limit,
    })
    const nextCursor = maxCursor({ sentAtSeconds: stored.sentAtSeconds, localId: stored.localId }, messages)

    if (messages.length === 0) {
      await deps.store.touch(authorized.sessionId, now)
      return {
        status: 'idle',
        session: authorized,
        cursor: nextCursor,
        pages: prepared.pages,
        walFrames: prepared.walFrames,
        ...(prepared.decryptMode ? { decryptMode: prepared.decryptMode } : {}),
      }
    }

    const result = await deps.store.ingest({
      session: authorized,
      messages,
      nextCursor,
      now,
    })
    if (result.ingested === 0 && result.needsParser === 0) {
      return { status: 'idle', session: authorized, cursor: nextCursor,
        pages: prepared.pages, walFrames: prepared.walFrames,
        ...(prepared.decryptMode ? { decryptMode: prepared.decryptMode } : {}) }
    }
    const newest = Math.max(...messages.map((message) => message.sentAt.getTime()))
    const detectionDelayMs = Number.isFinite(newest) ? Math.max(0, now.getTime() - newest) : null

    return {
      status: 'ingested',
      session: authorized,
      cursor: nextCursor,
      messages: messages.length,
      ingested: result.ingested,
      needsParser: result.needsParser,
      skipped: result.skipped,
      detectionDelayMs,
      pages: prepared.pages,
      walFrames: prepared.walFrames,
      ...(prepared.decryptMode ? { decryptMode: prepared.decryptMode } : {}),
    }
  } catch (error) {
    if (session) await deps.store.recordFailure?.(session.sessionId, error instanceof Error ? error.message : 'unknown')
    throw error
  } finally {
    await prepared?.cleanup?.().catch(() => undefined)
  }
}

export function nextPollDelay(intervalMs: number) {
  return Math.max(1000, intervalMs)
}
