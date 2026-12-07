-- Selected local WeChat official accounts, metadata-only articles and title-level insights.
-- Never store decryption material, source database bytes or raw message payloads here.
create table wechat_official_accounts (
  workspace_id text not null default 'default',
  account_id text not null,
  display_name text not null,
  selected boolean not null default false,
  baseline_time integer,
  baseline_local_id integer,
  selected_at timestamptz,
  discovered_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, account_id)
);

create table wechat_official_sync_state (
  workspace_id text not null default 'default',
  account_id text not null,
  cursor_time integer not null,
  cursor_local_id integer not null,
  last_polled_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, account_id),
  foreign key (workspace_id, account_id)
    references wechat_official_accounts(workspace_id, account_id) on delete cascade
);

create table wechat_official_articles (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  account_id text not null,
  article_id text not null,
  notification_id text not null,
  position integer not null check (position > 0),
  title text not null check (char_length(title) between 1 and 500),
  source_url text not null,
  published_at timestamptz not null,
  received_at timestamptz not null,
  source_table text not null,
  source_local_id integer not null,
  snapshot_id uuid not null unique references information_snapshots(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (workspace_id, account_id, article_id),
  foreign key (workspace_id, account_id)
    references wechat_official_accounts(workspace_id, account_id) on delete restrict
);
create index wechat_official_articles_history_idx
  on wechat_official_articles(workspace_id, received_at desc, id desc);

create table wechat_official_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  first_article_at timestamptz not null,
  last_article_at timestamptz not null,
  quiet_until timestamptz not null,
  status text not null default 'open'
    check (status in ('open','processing','completed','empty','retryable','not_configured','failed')),
  attempt_count integer not null default 0,
  model text,
  last_error_code text,
  last_error_message text,
  claimed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index wechat_official_one_open_batch_idx
  on wechat_official_batches(workspace_id) where status='open';
create index wechat_official_batch_claim_idx
  on wechat_official_batches(status, quiet_until, created_at);

create table wechat_official_batch_articles (
  workspace_id text not null default 'default',
  batch_id uuid not null references wechat_official_batches(id) on delete cascade,
  article_id uuid not null references wechat_official_articles(id) on delete restrict,
  role text not null default 'current' check (role in ('current','context')),
  position integer not null,
  primary key (workspace_id, batch_id, article_id)
);

create table wechat_official_insights (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  batch_id uuid not null references wechat_official_batches(id) on delete cascade,
  kind text not null default 'notice' check (kind = 'notice'),
  title text not null check (char_length(title) between 1 and 120),
  detail text not null check (char_length(detail) between 1 and 500),
  normalized_key text not null,
  model text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, batch_id, normalized_key)
);

create table wechat_official_insight_sources (
  workspace_id text not null default 'default',
  insight_id uuid not null references wechat_official_insights(id) on delete cascade,
  article_id uuid not null references wechat_official_articles(id) on delete restrict,
  position integer not null,
  primary key (workspace_id, insight_id, article_id)
);

create table wechat_official_poll_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  finished_at timestamptz not null default now(),
  status text not null,
  accounts_seen integer not null default 0,
  notifications_seen integer not null default 0,
  articles_ingested integer not null default 0,
  decrypt_mode text,
  wal_frames integer not null default 0,
  wal_committed integer not null default 0,
  error text
);
