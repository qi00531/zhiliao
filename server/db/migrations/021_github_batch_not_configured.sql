alter table github_context_batches drop constraint if exists github_context_batches_status_check;
alter table github_context_batches add constraint github_context_batches_status_check
  check (status in ('open', 'processing', 'completed', 'empty', 'retryable', 'failed', 'not_configured'));
