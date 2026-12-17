-- 官网内容(公告 / 版本 / 下载链接):单行表,id 恒为 1,由管理后台 upsert。
-- 列名与 lib/db/schema.ts 保持一致。
CREATE TABLE site_content (
  id smallint PRIMARY KEY,
  announcement text NOT NULL DEFAULT '',
  version text NOT NULL DEFAULT '0.1.0',
  download_win_url text NOT NULL DEFAULT '',
  download_mac_url text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
