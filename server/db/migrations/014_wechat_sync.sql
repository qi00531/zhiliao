-- Authorized WeChat conversations, incremental cursors and stable dedupe keys.
-- No keys, plaintext databases or WAL contents are stored here.
create table wechat_authorized_sessions (
  workspace_id text not null default 'default',
  authorization_key text not null,
  session_id text not null,
  display_name text not null,
  matched_by text not null check (matched_by in ('remark', 'nick_name', 'alias', 'username', 'manual')),
  enabled boolean not null default true,
  authorized_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, authorization_key),
  unique (workspace_id, session_id)
);

create table wechat_sync_state (
  workspace_id text not null default 'default',
  session_id text not null,
  cursor_time integer,
  cursor_local_id integer,
  baseline_time integer,
  baselined_at timestamptz,
  last_polled_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, session_id)
);

create table wechat_seen_messages (
  workspace_id text not null default 'default',
  session_id text not null,
  stable_id text not null,
  local_id integer not null,
  server_id integer,
  sent_at timestamptz not null,
  sender_id text not null default '',
  message_kind text not null,
  ingest_status text not null check (ingest_status in ('ingested', 'needs_parser', 'skipped')),
  snapshot_id uuid references information_snapshots(id) on delete set null,
  first_seen_at timestamptz not null default now(),
  ingested_at timestamptz,
  primary key (workspace_id, session_id, stable_id)
);

create index wechat_seen_messages_cursor_idx
  on wechat_seen_messages (workspace_id, session_id, sent_at, local_id);

create table wechat_poll_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  session_id text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null check (status in ('baselined', 'idle', 'ingested', 'failed')),
  messages_seen integer not null default 0,
  messages_ingested integer not null default 0,
  needs_parser integer not null default 0,
  detection_delay_ms integer,
  wal_frames integer not null default 0,
  error text
);

create index wechat_poll_runs_recent_idx on wechat_poll_runs (workspace_id, started_at desc);
