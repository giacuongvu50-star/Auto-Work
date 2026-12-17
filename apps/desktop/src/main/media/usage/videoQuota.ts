// 引力场 Gravity · 视频日额度(2026-09-23,见 docs/30-plan-entitlements.md §5.5)
//
// 与图片**完全同构** —— 取数逻辑在 `dailyQuota.ts` 里共用,这里只写视频不同的那几项:
// 权益字段 `videoDailyQuota`、自己的缓存键、兜底 1 条/天(Free 档)、量词「条」。
//
// **额度定得比图片紧**:H3 走按量计费,单条视频的成本比单张图片高一个量级 ——
// 但请记住:这道闸门仍然**不是安全边界**(BYOK,客户端拦),它管住的是「决定」,不是「能力」。

import { describeQuotaSource as describe, loadDailyQuota, type DailyQuota, type DailyQuotaSpec, type QuotaSource } from "./dailyQuota";

/** 缓存的 settings 键 —— 与图片分开存,别互相覆盖 */
export const VIDEO_QUOTA_CACHE_KEY = "video_quota_cache";

/** 从没拉到过服务端时的兜底额度 —— 取服务端 `PLANS_SEED` 里 Free 档的 1 条/天 */
export const FALLBACK_DAILY_QUOTA = 1;

export const VIDEO_QUOTA_SPEC: DailyQuotaSpec = {
  field: "videoDailyQuota",
  cacheKey: VIDEO_QUOTA_CACHE_KEY,
  fallback: FALLBACK_DAILY_QUOTA,
  unit: "条",
  label: "视频",
};

export type VideoQuotaSource = QuotaSource;
export type VideoQuota = DailyQuota;

/** 当前生效的视频日额度(每次生成前都重新拉,见 dailyQuota.ts) */
export function loadVideoQuota(): Promise<VideoQuota> {
  return loadDailyQuota(VIDEO_QUOTA_SPEC);
}

/** 额度的来源说明(超限文案用) */
export function describeQuotaSource(q: VideoQuota): string {
  return describe(q, VIDEO_QUOTA_SPEC);
}
