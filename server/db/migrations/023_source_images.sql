-- Only store source-provided image URLs. Old records may have no image.
alter table rss_items add column image_url text;
alter table collection_items add column image_url text;
alter table wechat_official_articles add column image_url text;
