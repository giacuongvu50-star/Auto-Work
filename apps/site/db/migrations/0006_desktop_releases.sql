-- 桌面端更新分发(自建分发的控制面,public schema)
-- 配套:docs/29-desktop-update-distribution.md §6
-- 时间戳:public schema 沿用 timestamptz DEFAULT now()(见 0001~0005 + schema.ts)

-- 1. desktop_releases —— 每个「版本 × 平台 × 架构」一行
CREATE TABLE IF NOT EXISTS desktop_releases (
  id text PRIMARY KEY,
  version text NOT NULL,
  platform text NOT NULL,
  arch text NOT NULL,
  channel text NOT NULL DEFAULT 'latest',
  filename text NOT NULL,
  file_path text NOT NULL,
  size_bytes bigint NOT NULL,
  sha512 text NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  released_by text,
  CONSTRAINT desktop_releases_status_chk
    CHECK (status IN ('draft', 'active', 'paused', 'superseded')),
  CONSTRAINT desktop_releases_platform_chk
    CHECK (platform IN ('mac', 'win', 'linux'))
);

-- 更新清单按 (channel, platform, status) 查;「下发」是一事务里改一批同版本的行
CREATE INDEX IF NOT EXISTS idx_desktop_releases_status
  ON desktop_releases (channel, platform, status);
CREATE INDEX IF NOT EXISTS idx_desktop_releases_version
  ON desktop_releases (version, platform, arch);

-- 2. desktop_update_policy —— 单行策略表(强制更新的最低可用版本)
CREATE TABLE IF NOT EXISTS desktop_update_policy (
  id smallint PRIMARY KEY,
  minimum_supported_version text NOT NULL DEFAULT '0.0.0',
  enforce text NOT NULL DEFAULT 'hard',
  message text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT desktop_update_policy_single_row_chk CHECK (id = 1),
  CONSTRAINT desktop_update_policy_enforce_chk CHECK (enforce IN ('hard', 'soft'))
);

INSERT INTO desktop_update_policy (id) VALUES (1)
ON CONFLICT (id) DO NOTHING;
