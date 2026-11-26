create table github_relay_clients (
  workspace_id text primary key,
  client_token_hash text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table github_install_sessions (
  session_id uuid primary key default gen_random_uuid(),
  workspace_id text not null references github_relay_clients(workspace_id) on delete cascade,
  state_hash text not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create table github_installations (
  workspace_id text not null references github_relay_clients(workspace_id) on delete cascade,
  installation_id text not null,
  account_login text,
  account_id text,
  repository_selection text,
  permissions jsonb,
  suspended_at timestamptz,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, installation_id)
);

create table github_authorized_repositories (
  workspace_id text not null,
  installation_id text not null,
  repository_id text not null,
  full_name text not null,
  private boolean not null default true,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, installation_id, repository_id),
  foreign key (workspace_id, installation_id)
    references github_installations(workspace_id, installation_id) on delete cascade
);

create table github_deliveries (
  workspace_id text not null references github_relay_clients(workspace_id) on delete cascade,
  delivery_id text not null,
  event text not null,
  action text,
  installation_id text,
  repository_id text,
  received_at timestamptz not null default now(),
  primary key (workspace_id, delivery_id)
);

create table github_relay_tasks (
  task_id uuid primary key default gen_random_uuid(),
  workspace_id text not null references github_relay_clients(workspace_id) on delete cascade,
  delivery_id text not null,
  event text not null,
  action text not null,
  installation_id text not null,
  repository_id text,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  encrypted_payload bytea,
  iv bytea,
  auth_tag bytea,
  status text not null default 'pending'
    check (status in ('pending', 'leased', 'acknowledged', 'retryable', 'failed', 'expired')),
  lease_id uuid,
  lease_until timestamptz,
  attempts integer not null default 0,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  expires_at timestamptz not null default (now() + interval '7 days'),
  unique (workspace_id, delivery_id),
  foreign key (workspace_id, delivery_id)
    references github_deliveries(workspace_id, delivery_id) on delete cascade,
  foreign key (workspace_id, installation_id)
    references github_installations(workspace_id, installation_id)
);

create index github_relay_tasks_claim_idx
  on github_relay_tasks (workspace_id, status, lease_until, created_at);

create index github_relay_tasks_expiry_idx
  on github_relay_tasks (status, expires_at);

create index github_deliveries_received_idx
  on github_deliveries (workspace_id, received_at);

create index github_install_sessions_expiry_idx
  on github_install_sessions (expires_at);
