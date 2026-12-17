-- 评审 §3 段:comments 数据(评论 + 聚类)
-- 双端同构,见 apps/desktop/src/main/migrations.ts v5

CREATE TABLE note_comments (
  id text PRIMARY KEY,
  record_id text NOT NULL,
  author_id text NOT NULL,
  author_name text NOT NULL,
  author_followers bigint,
  content text NOT NULL,
  published_at bigint NOT NULL,
  likes bigint NOT NULL DEFAULT 0,
  source text NOT NULL DEFAULT 'manual',
  is_high_intent boolean NOT NULL DEFAULT false,
  ai_reply text,
  clustered_at bigint,
  created_at bigint NOT NULL
);
CREATE INDEX idx_note_comments_record ON note_comments(record_id);
CREATE INDEX idx_note_comments_high_intent ON note_comments(is_high_intent);

CREATE TABLE comment_clusters (
  id text PRIMARY KEY,
  record_id text NOT NULL,
  topic text NOT NULL,
  count bigint NOT NULL,
  sample_ids jsonb NOT NULL,
  sentiment jsonb NOT NULL,
  high_intent_count bigint NOT NULL DEFAULT 0,
  generated_at bigint NOT NULL
);
CREATE INDEX idx_comment_clusters_record ON comment_clusters(record_id);
