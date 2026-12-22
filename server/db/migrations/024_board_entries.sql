alter table information_sources drop constraint information_sources_kind_check;
alter table information_sources add constraint information_sources_kind_check
  check (kind in ('text','webpage','file','rss','chatgpt','wechat','github','bilibili'));

-- One current presentation per document. Revisions and analyses live on immutable snapshots.
create table board_entries (
  document_id uuid primary key references information_documents(id) on delete cascade,
  snapshot_id uuid not null unique references information_snapshots(id) on delete cascade,
  source_label text not null,
  source_url text not null,
  image_url text,
  published_at timestamptz not null
);
