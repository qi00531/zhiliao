import type { Pool, PoolClient } from 'pg'
import { InformationRepository } from '../information/repository'
import {
  snapshotInputFor,
  type AuthorizedWechatSession,
  type StoredWechatCursor,
  type WechatIngestInput,
  type WechatIngestResult,
  type WechatSyncOutcome,
  type WechatSyncStore,
} from './sync'
import type { WechatCursor } from './reader'
import { WechatContextRepository } from './context-repository'

interface SessionRow {
  authorization_key: string
  session_id: string
  display_name: string
  matched_by: AuthorizedWechatSession['matchedBy']
}

interface CursorRow {
  cursor_time: number | null
  cursor_local_id: number | null
  baseline_time: number | null
  baselined_at: Date | null
  last_polled_at: Date | null
}

function sessionFromRow(row: SessionRow): AuthorizedWechatSession {
  return {
    authorizationKey: row.authorization_key,
    sessionId: row.session_id,
    displayName: row.display_name,
    matchedBy: row.matched_by,
  }
}

function cursorFromRow(row: CursorRow): StoredWechatCursor | null {
  if (row.cursor_time === null || row.cursor_local_id === null) return null
  return {
    sentAtSeconds: row.cursor_time,
    localId: row.cursor_local_id,
    baselineTime: row.baseline_time,
    baselinedAt: row.baselined_at,
    lastPolledAt: row.last_polled_at,
  }
}

function errorText(error: unknown) {
  const message = error instanceof Error ? error.message : 'unknown'
  return message.slice(0, 500)
}

/**
 * PostgreSQL-backed cursor and dedupe store. Message rows only keep stable
 * identifiers, timestamps and ingest status; the analysis payload goes through
 * the existing information snapshot model (kind = 'wechat').
 */
export class PostgresWechatStore implements WechatSyncStore {
  private readonly information: InformationRepository
  private readonly context: WechatContextRepository

  constructor(readonly pool: Pool, readonly workspaceId = 'default', context?: WechatContextRepository) {
    this.information = new InformationRepository(pool, workspaceId)
    this.context = context ?? new WechatContextRepository(pool, workspaceId)
  }

  async listVisibleMessages(limit = 20) {
    const result = await this.pool.query<{
      snapshot_id: string; display_name: string; sent_at: Date; summary: string | null; excerpt: string
    }>(
      `select s.snapshot_id, a.display_name, s.sent_at,
              c.summary, left(snap.content_text, 100) as excerpt
       from wechat_seen_messages s
       join wechat_authorized_sessions a on a.workspace_id=s.workspace_id
         and a.session_id=s.session_id and a.enabled
       join information_snapshots snap on snap.id=s.snapshot_id
       left join content_analyses c on c.snapshot_id=s.snapshot_id
       where s.workspace_id=$1 and s.ingest_status='ingested'
       order by s.sent_at desc, s.local_id desc limit $2`,
      [this.workspaceId, Math.min(Math.max(limit, 1), 50)],
    )
    return result.rows.map((row) => ({
      snapshotId: row.snapshot_id, group: row.display_name, sentAt: row.sent_at,
      summary: row.summary, excerpt: row.excerpt,
    }))
  }

  async getVisibleMessage(snapshotId: string) {
    const result = await this.pool.query<{ display_name: string; sent_at: Date; content_text: string; locator: string }>(
      `select a.display_name, s.sent_at, snap.content_text, e.locator
       from wechat_seen_messages s
       join wechat_authorized_sessions a on a.workspace_id=s.workspace_id
         and a.session_id=s.session_id and a.enabled
       join information_snapshots snap on snap.id=s.snapshot_id
       left join lateral (select locator from information_evidence where snapshot_id=s.snapshot_id limit 1) e on true
       where s.workspace_id=$1 and s.snapshot_id=$2 and s.ingest_status='ingested' limit 1`,
      [this.workspaceId, snapshotId],
    )
    const row = result.rows[0]
    return row ? { group: row.display_name, sentAt: row.sent_at, text: row.content_text, locator: row.locator } : null
  }

  async latestRun() {
    const result = await this.pool.query<{ status: string; finished_at: Date | null; error: string | null; source_mode: string }>(
      `select status, finished_at, error, source_mode from wechat_poll_runs where workspace_id=$1
       order by started_at desc limit 1`, [this.workspaceId],
    )
    return result.rows[0] ?? null
  }

  async getAuthorizedSession(authorizationKey: string): Promise<AuthorizedWechatSession | null> {
    const result = await this.pool.query<SessionRow>(
      `select authorization_key, session_id, display_name, matched_by
       from wechat_authorized_sessions
       where workspace_id = $1 and authorization_key = $2 and enabled`,
      [this.workspaceId, authorizationKey],
    )
    return result.rows[0] ? sessionFromRow(result.rows[0]) : null
  }

  async authorizeSession(session: AuthorizedWechatSession): Promise<void> {
    await this.pool.query(
      `insert into wechat_authorized_sessions
       (workspace_id, authorization_key, session_id, display_name, matched_by)
       values ($1,$2,$3,$4,$5)
       on conflict (workspace_id, authorization_key) do update set
         session_id = excluded.session_id,
         display_name = excluded.display_name,
         matched_by = excluded.matched_by,
         updated_at = now()`,
      [this.workspaceId, session.authorizationKey, session.sessionId, session.displayName, session.matchedBy],
    )
  }

  async getCursor(sessionId: string): Promise<StoredWechatCursor | null> {
    const result = await this.pool.query<CursorRow>(
      `select cursor_time, cursor_local_id, baseline_time, baselined_at, last_polled_at
       from wechat_sync_state
       where workspace_id = $1 and session_id = $2`,
      [this.workspaceId, sessionId],
    )
    return result.rows[0] ? cursorFromRow(result.rows[0]) : null
  }

  async saveBaseline(sessionId: string, cursor: WechatCursor, now: Date): Promise<void> {
    await this.pool.query(
      `insert into wechat_sync_state
       (workspace_id, session_id, cursor_time, cursor_local_id, baseline_time, baselined_at, last_polled_at, last_error, updated_at)
       values ($1,$2,$3,$4,$3,$5,null,null,$5)
       on conflict (workspace_id, session_id) do update set
         cursor_time = excluded.cursor_time,
         cursor_local_id = excluded.cursor_local_id,
         baseline_time = excluded.baseline_time,
         baselined_at = excluded.baselined_at,
         last_polled_at = null,
         last_error = null,
         updated_at = excluded.updated_at`,
      [this.workspaceId, sessionId, cursor.sentAtSeconds, cursor.localId, now],
    )
  }

  async touch(sessionId: string, now: Date): Promise<void> {
    await this.pool.query(
      `insert into wechat_sync_state (workspace_id, session_id, last_polled_at, updated_at)
       values ($1,$2,$3,$3)
       on conflict (workspace_id, session_id) do update set
         last_polled_at = excluded.last_polled_at,
         last_error = null,
         updated_at = excluded.updated_at`,
      [this.workspaceId, sessionId, now],
    )
  }

  async recordFailure(sessionId: string, reason: string): Promise<void> {
    await this.pool.query(
      `insert into wechat_sync_state (workspace_id, session_id, last_error, updated_at)
       values ($1,$2,$3,now())
       on conflict (workspace_id, session_id) do update set
         last_error = excluded.last_error,
         updated_at = now()`,
      [this.workspaceId, sessionId, reason.slice(0, 500)],
    )
  }

  async ingest(input: WechatIngestInput): Promise<WechatIngestResult> {
    const client = await this.pool.connect()
    let ingested = 0
    let needsParser = 0
    let skipped = 0
    try {
      await client.query('begin')
      for (const message of input.messages) {
        const snapshotInput = snapshotInputFor(input.session, message)
        const status = snapshotInput ? 'ingested' : message.kind === 'text' && message.decodeStatus === 'empty'
          ? 'skipped'
          : 'needs_parser'
        const inserted = await this.claimMessage(client, input.session.sessionId, message, status)
        if (!inserted) {
          skipped += 1
          continue
        }
        if (snapshotInput) {
          const stored = await this.information.saveSnapshotInTransaction(client, snapshotInput)
          await client.query(
            `update wechat_seen_messages
             set snapshot_id = $4, ingest_status = 'ingested', ingested_at = $5
             where workspace_id = $1 and session_id = $2 and stable_id = $3`,
            [this.workspaceId, input.session.sessionId, message.stableId, stored.snapshotId, input.now],
          )
          await this.context.addCurrentMessage(client, {
            sessionId: input.session.sessionId,
            snapshotId: stored.snapshotId,
            sentAt: message.sentAt,
          })
          ingested += 1
        } else if (status === 'needs_parser') {
          needsParser += 1
        } else {
          skipped += 1
        }
      }
      await client.query(
        `update wechat_sync_state
         set cursor_time = $3, cursor_local_id = $4, last_polled_at = $5, last_error = null, updated_at = $5
         where workspace_id = $1 and session_id = $2`,
        [this.workspaceId, input.session.sessionId, input.nextCursor.sentAtSeconds, input.nextCursor.localId, input.now],
      )
      await client.query('commit')
      return { ingested, needsParser, skipped }
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  }

  private async claimMessage(
    client: PoolClient,
    sessionId: string,
    message: WechatIngestInput['messages'][number],
    status: 'ingested' | 'needs_parser' | 'skipped',
  ) {
    const result = await client.query(
      `insert into wechat_seen_messages
       (workspace_id, session_id, stable_id, local_id, server_id, sent_at, sender_id, message_kind, ingest_status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       on conflict (workspace_id, session_id, stable_id) do nothing
       returning stable_id`,
      [
        this.workspaceId,
        sessionId,
        message.stableId,
        message.localId,
        message.serverId,
        message.sentAt,
        message.senderId,
        message.kind,
        status,
      ],
    )
    return (result.rowCount ?? 0) > 0
  }

  async recordRun(sessionId: string | null, outcome: WechatSyncOutcome | { status: 'failed'; error: string }, sourceMode: 'encrypted_wal' | 'plain_snapshot' = 'encrypted_wal') {
    if (outcome.status === 'failed') {
      await this.pool.query(
        `insert into wechat_poll_runs (workspace_id, session_id, finished_at, status, error, source_mode)
         values ($1,$2,now(),'failed',$3,$4)`,
        [this.workspaceId, sessionId, outcome.error.slice(0, 500), sourceMode],
      )
      return
    }
    await this.pool.query(
      `insert into wechat_poll_runs
       (workspace_id, session_id, finished_at, status, messages_seen, messages_ingested,
        needs_parser, detection_delay_ms, wal_frames, source_mode)
       values ($1,$2,now(),$3,$4,$5,$6,$7,$8,$9)`,
      [
        this.workspaceId,
        sessionId,
        outcome.status,
        outcome.status === 'ingested' ? outcome.messages : 0,
        outcome.status === 'ingested' ? outcome.ingested : 0,
        outcome.status === 'ingested' ? outcome.needsParser : 0,
        outcome.status === 'ingested' ? outcome.detectionDelayMs : null,
        outcome.walFrames,
        sourceMode,
      ],
    )
  }

  static describeError(error: unknown) {
    return errorText(error)
  }
}
