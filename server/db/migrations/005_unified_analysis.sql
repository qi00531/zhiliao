alter table information_sources drop constraint if exists information_sources_kind_check;
alter table information_sources add constraint information_sources_kind_check
  check (kind in ('text', 'webpage', 'file', 'rss'));

alter table rss_items add column if not exists snapshot_id uuid references information_snapshots(id);
create unique index if not exists rss_items_snapshot_id_unique
  on rss_items(snapshot_id) where snapshot_id is not null;

create table content_analysis_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  snapshot_id uuid not null references information_snapshots(id) on delete cascade,
  analysis_version integer not null default 1,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'completed', 'failed', 'not_configured', 'waiting_for_parser')),
  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error_code text,
  last_error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (snapshot_id, analysis_version)
);

create index content_analysis_jobs_due_idx
  on content_analysis_jobs (next_attempt_at, created_at)
  where status in ('pending', 'failed');

create table content_analyses (
  snapshot_id uuid primary key references information_snapshots(id) on delete cascade,
  analysis_version integer not null,
  summary text not null,
  categories jsonb not null default '[]'::jsonb,
  reusable boolean not null,
  topic_suggestion text,
  relation_reason text not null default '',
  evidence_refs jsonb not null default '[]'::jsonb,
  model text not null,
  completed_at timestamptz not null default now()
);

create table knowledge_topics (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  title text not null,
  summary text not null,
  primary_category text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, title)
);

create table knowledge_topic_sources (
  topic_id uuid not null references knowledge_topics(id) on delete cascade,
  snapshot_id uuid not null references information_snapshots(id) on delete cascade,
  relation_reason text not null default '',
  created_at timestamptz not null default now(),
  primary key (topic_id, snapshot_id)
);

create table knowledge_topic_relations (
  from_topic_id uuid not null references knowledge_topics(id) on delete cascade,
  to_topic_id uuid not null references knowledge_topics(id) on delete cascade,
  kind text not null check (kind in ('supports', 'supplements', 'conflicts', 'updates', 'applies_to')),
  created_at timestamptz not null default now(),
  primary key (from_topic_id, to_topic_id, kind),
  check (from_topic_id <> to_topic_id)
);
