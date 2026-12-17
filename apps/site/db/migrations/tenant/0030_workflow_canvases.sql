-- 节点式创作画布（与 apps/site/lib/db/tenantSchema.ts 与客户端 migrations.ts 双端同构）
CREATE TABLE IF NOT EXISTS workflow_canvases (
  id text PRIMARY KEY,
  profile_id text NOT NULL,
  task_id text,
  name text NOT NULL,
  is_template boolean NOT NULL DEFAULT false,
  nodes_json jsonb NOT NULL,
  edges_json jsonb NOT NULL,
  viewport_json jsonb,
  run_state_json jsonb,
  final_asset_id text,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_canvases_profile_updated ON workflow_canvases(profile_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_canvases_task ON workflow_canvases(task_id);
