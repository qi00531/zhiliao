alter table content_analyses add column key_points jsonb not null default '[]'::jsonb;
alter table knowledge_topics add column key_points jsonb not null default '[]'::jsonb;
