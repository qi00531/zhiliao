create table chatgpt_task_extractions (
  workspace_id text not null,
  conversation_key text not null,
  content_sha256 text not null,
  model text not null,
  analyzed_at timestamptz not null default now(),
  primary key (workspace_id, conversation_key)
);

create table chatgpt_task_suggestions (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  conversation_key text not null,
  snapshot_id uuid not null references information_snapshots(id) on delete cascade,
  title text not null,
  evidence_excerpt text not null,
  status text not null default 'suggested' check (status in ('suggested','accepted','ignored')),
  created_at timestamptz not null default now(),
  unique (workspace_id, conversation_key, title)
);
create index chatgpt_task_suggestions_recent_idx on chatgpt_task_suggestions (workspace_id, created_at desc);
