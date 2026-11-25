-- WeChat server message IDs exceed PostgreSQL int4 and JS safe integer range.
alter table wechat_seen_messages alter column server_id type bigint;
