import { createHash } from "node:crypto";

/** 数据内容版本，不增加迁移；用于锁内比较，防止并发编辑静默覆盖。 */
export function contentRevision(row: { variants: unknown; usedAssetIds: unknown }): string {
  return createHash("sha256").update(JSON.stringify([row.variants, row.usedAssetIds])).digest("hex");
}
