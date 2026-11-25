alter table chatgpt_task_suggestions add column source_updated_at timestamptz;
create index chatgpt_task_suggestions_source_updated_idx
  on chatgpt_task_suggestions (workspace_id, source_updated_at desc);
