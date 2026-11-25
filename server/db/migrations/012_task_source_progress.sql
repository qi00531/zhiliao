alter table task_step_sources add column position integer not null default 0;
alter table task_step_sources add column completed_at timestamptz;
alter table task_chains add column current_item_id uuid references collection_items(id) on delete set null;
update task_chains c set current_item_id=(select ss.item_id from task_chain_steps s
  join task_step_sources ss on ss.step_id=s.id where s.chain_id=c.id
  order by (s.status='current') desc,s.position,ss.position,ss.item_id limit 1)
where c.status='active';
