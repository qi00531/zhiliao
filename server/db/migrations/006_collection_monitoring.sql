create table collection_sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  platform text not null check (platform in ('douyin','xiaohongshu','bilibili')),
  collection_kind text not null check (collection_kind in ('favorites','likes','following')),
  external_key text not null,
  title text not null default '',
  status text not null default 'active' check (status in ('active','paused','experimental')),
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, platform, collection_kind, external_key)
);

create table collection_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  platform text not null check (platform in ('douyin','xiaohongshu','bilibili')),
  platform_item_id text not null,
  creator_id text not null default '',
  creator_name text not null default '',
  title text not null,
  description text not null default '',
  source_url text not null,
  published_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (workspace_id, platform, platform_item_id)
);

create table collection_source_items (
  source_id uuid not null references collection_sources(id) on delete cascade,
  item_id uuid not null references collection_items(id) on delete cascade,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (source_id, item_id)
);

create table goals (
  id uuid primary key default gen_random_uuid(), workspace_id text not null,
  title text not null, status text not null default 'active' check (status in ('active','paused','completed')),
  created_at timestamptz not null default now()
);

create table goal_item_matches (
  goal_id uuid not null references goals(id) on delete cascade,
  item_id uuid not null references collection_items(id) on delete cascade,
  relevant boolean not null, reason text not null default '',
  created_at timestamptz not null default now(), primary key (goal_id,item_id)
);

create table task_chains (
  id uuid primary key default gen_random_uuid(), workspace_id text not null,
  goal_id uuid not null references goals(id) on delete cascade,
  status text not null default 'suggested' check (status in ('suggested','active','completed')),
  created_at timestamptz not null default now(), confirmed_at timestamptz
);

create table task_chain_steps (
  id uuid primary key default gen_random_uuid(), chain_id uuid not null references task_chains(id) on delete cascade,
  position integer not null, title text not null, status text not null default 'pending'
    check (status in ('pending','current','completed','skipped')),
  created_at timestamptz not null default now(), unique(chain_id,position)
);

create table task_step_sources (
  step_id uuid not null references task_chain_steps(id) on delete cascade,
  item_id uuid not null references collection_items(id) on delete cascade,
  primary key(step_id,item_id)
);

create table activity_events (
  id uuid primary key default gen_random_uuid(), workspace_id text not null,
  kind text not null check (kind in ('task_completed','knowledge_saved')),
  occurred_at timestamptz not null default now(), title text not null, source_url text
);

