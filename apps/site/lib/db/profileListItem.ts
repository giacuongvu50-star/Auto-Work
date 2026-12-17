import type { Line } from "@gravity/core";

/**
 * 服务端 list 端点响应项(server-only,L3 of PR #150 review)。
 *
 * 与 core `Profile` 解耦 —— core types.ts 不修改,客户端 mock 与下游
 * consumer 不会感知到 deletedAt 字段。新增 server-only 接口,固化
 * 「所有 list 端点响应总是带 deletedAt: number | null」的契约。
 *
 * 字段命名与 apps/site/lib/db/tenantSchema.ts 的 profiles 列保持一致
 * (id / kind / createdAt / updatedAt / deletedAt);其他动态字段通过 data blob
 * 展开,索引签名 [k: string]: unknown 兜底。
 */
export interface ProfileListItem {
  id: string;
  kind: Line;
  /** 档案名(列里没有,落在 row.data jsonb 中);旧 INSERT 缺此字段,optional */
  name?: string;
  createdAt: number;
  updatedAt: number;
  /** 归档时间:null = 活跃;非空 = 已进回收站 */
  deletedAt: number | null;
  /** 行级 jsonb data 内其他 dynamic 字段(URL / problem / targetUsers /
   * background / strengths / interests 等),通过 spread 落到响应 */
  [k: string]: unknown;
}
