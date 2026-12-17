-- 账号与会话(public schema)。
-- users:密码只存 scrypt 哈希;email 规范化小写。
-- sessions:只存令牌 SHA-256,不落原始令牌;过期时间 30 天(应用层写)。
CREATE TABLE users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX idx_sessions_user ON sessions(user_id);
