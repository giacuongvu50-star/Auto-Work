import type { Profile } from "../../types";

/**
 * 档案是否「真的建好了」。
 *
 * 服务端租户迁移 0002 会给每个新建 schema 种一个 `data='{}'` 的 default 档案,
 * 本地模式选完轨道之后也会留下同样形状的空壳 —— 一个 `{}`:**它是 truthy 的**。
 * 一旦被当成「已建档」:
 *
 * - 主进程:`buildSystemContext` 走 product 分支读 `profile.problem.slice()` → TypeError,
 *   新用户发第一条聊天消息即崩(这是它最早被写出来的原因);
 * - 渲染层:`StatePanel` 读 `profile.id.slice(-8)` → 整个工作台**白屏**
 *   (2026-09-28 真机跑出来的:新账号选「推广我的产品」之后直接白屏,
 *   而白屏没有任何提示,用户只会以为应用坏了)。
 *
 * 两处是同一个判据,所以它住在 core:主进程与渲染层各写一份,必然只修其中一边。
 *
 * 排除待完善工作空间，再检查 `name`：占位名称不代表用户已经完成基础信息。
 *
 * 写成类型守卫(`profile is Profile`)而不是返回 boolean:调用处判完就能直接读
 * `profile.kind` / `profile.problem`,不必再补一个 `|| !profile` 来帮 TS 收窄。
 */
export function hasRealProfile(profile: Profile | null | undefined): profile is Profile {
  return Boolean(profile && profile.setupStatus !== "pending" && typeof profile.name === "string" && profile.name.trim());
}
