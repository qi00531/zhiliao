alter table information_sources drop constraint if exists information_sources_kind_check;
alter table information_sources add constraint information_sources_kind_check
  check (kind in ('text', 'webpage', 'file', 'rss', 'chatgpt', 'wechat', 'github'));
