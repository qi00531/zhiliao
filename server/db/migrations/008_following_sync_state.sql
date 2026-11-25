create table following_sync_state (
  workspace_id text not null,
  platform text not null check (platform in ('douyin','xiaohongshu','bilibili')),
  complete boolean not null default false,
  last_synced_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (workspace_id,platform)
);
