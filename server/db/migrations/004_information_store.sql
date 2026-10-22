create table information_sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  kind text not null check (kind in ('text', 'webpage', 'file')),
  canonical_key text not null,
  title text not null,
  original_url text,
  created_at timestamptz not null default now(),
  unique (workspace_id, canonical_key)
);

create table information_documents (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references information_sources(id) on delete cascade,
  stable_key text not null,
  title text not null,
  mime_type text not null,
  created_at timestamptz not null default now(),
  unique (source_id, stable_key)
);

create table information_snapshots (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references information_documents(id) on delete cascade,
  content_text text not null default '',
  content_bytes bytea,
  content_sha256 text not null,
  captured_at timestamptz not null default now(),
  unique (document_id, content_sha256)
);

create table information_evidence (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references information_snapshots(id) on delete cascade,
  source_url text,
  locator text not null,
  excerpt text not null default '',
  captured_at timestamptz not null default now()
);

create index information_documents_source_idx on information_documents (source_id);
create index information_snapshots_document_idx on information_snapshots (document_id, captured_at desc);
create index information_evidence_snapshot_idx on information_evidence (snapshot_id);
create unique index information_evidence_identity_idx
  on information_evidence (snapshot_id, coalesce(source_url, ''), locator);
