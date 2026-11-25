create table followed_creators (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  platform text not null check (platform in ('douyin','xiaohongshu','bilibili')),
  creator_id text not null,
  creator_name text not null default '',
  profile_url text not null,
  baseline_complete boolean not null default false,
  last_seen_at timestamptz not null default now(),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id,platform,creator_id)
);
create table followed_creator_posts (
  creator_id uuid not null references followed_creators(id) on delete cascade,
  item_id uuid not null references collection_items(id) on delete cascade,
  is_update boolean not null,
  first_seen_at timestamptz not null default now(),
  primary key (creator_id,item_id)
);
create index followed_creator_posts_updates_idx on followed_creator_posts (first_seen_at desc) where is_update;
