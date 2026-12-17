-- 原文仍在 chat_messages；只保存归档索引、可追溯简要与修订。
-- 跟随会话生命周期，独立于档案回收站的十五天清理策略。
CREATE TABLE IF NOT EXISTS chat_memory (
  session_id TEXT PRIMARY KEY REFERENCES chat_sessions(id) ON DELETE CASCADE,
  data TEXT NOT NULL
);
