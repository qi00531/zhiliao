-- Local GitHub events, object state, quiet-window batches, and grounded insights.
-- Only normalized event text and identifiers are stored; raw relay payloads stay in the relay.
create table github_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  delivery_id text not null,
  event_type text not null,
  action text not null,
  installation_id text not null,
  repository_id text not null,
  repository text not null,
  object_type text not null check (object_type in ('issue', 'pull_request', 'release', 'workflow_run')),
  object_id text not null,
  number integer,
  title text not null,
  body text not null default '',
  actor text not null,
  occurred_at timestamptz not null,
  source_url text not null,
  current_user_relation text not null
    check (current_user_relation in ('assignee', 'reviewer', 'author', 'participant', 'none')),
  snapshot_id uuid not null references information_snapshots(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (workspace_id, delivery_id)
);

create index github_events_object_idx
  on github_events (workspace_id, repository_id, object_type, object_id, occurred_at);

create table github_objects (
  workspace_id text not null default 'default',
  repository_id text not null,
  repository text not null,
  object_type text not null check (object_type in ('issue', 'pull_request', 'release', 'workflow_run')),
  object_id text not null,
  number integer,
  title text not null,
  source_url text not null,
  last_event_type text not null,
  last_action text not null,
  last_actor text not null,
  last_occurred_at timestamptz not null,
  current_user_relation text not null
    check (current_user_relation in ('assignee', 'reviewer', 'author', 'participant', 'none')),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, repository_id, object_type, object_id)
);

create table github_context_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  repository_id text not null,
  object_type text not null check (object_type in ('issue', 'pull_request', 'release', 'workflow_run')),
  object_id text not null,
  first_event_at timestamptz not null,
  last_event_at timestamptz not null,
  quiet_until timestamptz not null,
  status text not null default 'open'
    check (status in ('open', 'processing', 'completed', 'empty', 'retryable', 'failed')),
  attempt_count integer not null default 0,
  model text,
  last_error_code text,
  claimed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index github_context_one_open_batch_idx
  on github_context_batches (workspace_id, repository_id, object_type, object_id)
  where status = 'open';

create index github_context_claim_idx
  on github_context_batches (status, quiet_until, created_at);

create table github_context_batch_events (
  workspace_id text not null default 'default',
  batch_id uuid not null references github_context_batches(id) on delete cascade,
  event_id uuid not null references github_events(id) on delete restrict,
  role text not null default 'current' check (role in ('current', 'context')),
  position integer not null,
  primary key (workspace_id, batch_id, event_id)
);

create index github_context_batch_events_batch_idx
  on github_context_batch_events (workspace_id, batch_id, role, position);

create table github_insights (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  batch_id uuid not null references github_context_batches(id) on delete cascade,
  repository_id text not null,
  repository text not null,
  object_type text not null check (object_type in ('issue', 'pull_request', 'release', 'workflow_run')),
  object_id text not null,
  kind text not null check (kind in ('action', 'notice')),
  title text not null check (char_length(title) between 1 and 120),
  detail text not null check (char_length(detail) between 1 and 1000),
  normalized_key text not null,
  state text not null default 'unread' check (state in ('unread', 'acknowledged', 'completed')),
  model text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, batch_id, normalized_key)
);

create index github_insights_list_idx
  on github_insights (workspace_id, created_at desc);

create table github_insight_sources (
  workspace_id text not null default 'default',
  insight_id uuid not null references github_insights(id) on delete cascade,
  event_id uuid not null references github_events(id) on delete restrict,
  position integer not null,
  primary key (workspace_id, insight_id, event_id)
);

create index github_insight_sources_insight_idx
  on github_insight_sources (workspace_id, insight_id, position);
