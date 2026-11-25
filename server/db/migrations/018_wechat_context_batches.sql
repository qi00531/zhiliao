-- WeChat context batches, grounded insights and their source relations.
-- Only identifiers and derived text are stored; no keys, databases or WAL bytes.
create table wechat_context_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  session_id text not null,
  first_message_at timestamptz not null,
  last_message_at timestamptz not null,
  quiet_until timestamptz not null,
  status text not null default 'open'
    check (status in ('open','processing','completed','empty','retryable','failed','not_configured')),
  attempt_count integer not null default 0,
  model text,
  last_error_code text,
  last_error_message text,
  claimed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index wechat_context_one_open_batch_idx
  on wechat_context_batches (workspace_id, session_id) where status = 'open';
create index wechat_context_claim_idx
  on wechat_context_batches (status, quiet_until, created_at);

create table wechat_context_batch_messages (
  workspace_id text not null default 'default',
  batch_id uuid not null references wechat_context_batches(id) on delete cascade,
  snapshot_id uuid not null references information_snapshots(id) on delete cascade,
  role text not null default 'current' check (role in ('current','context')),
  position integer not null,
  primary key (workspace_id, batch_id, snapshot_id)
);

create table wechat_insights (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  batch_id uuid not null references wechat_context_batches(id) on delete cascade,
  session_id text not null,
  kind text not null check (kind in ('action', 'notice')),
  title text not null check (char_length(title) between 1 and 120),
  detail text not null check (char_length(detail) between 1 and 1000),
  normalized_key text not null,
  state text not null default 'unread' check (state in ('unread','acknowledged','completed')),
  model text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, batch_id, normalized_key)
);

create table wechat_insight_sources (
  workspace_id text not null default 'default',
  insight_id uuid not null references wechat_insights(id) on delete cascade,
  snapshot_id uuid not null references information_snapshots(id) on delete restrict,
  position integer not null,
  primary key (workspace_id, insight_id, snapshot_id)
);
