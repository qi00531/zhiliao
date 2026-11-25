alter table wechat_poll_runs
  add column source_mode text not null default 'encrypted_wal'
  check (source_mode in ('encrypted_wal', 'plain_snapshot'));
