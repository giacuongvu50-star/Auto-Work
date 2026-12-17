// 引力场 Gravity · 图片日额度(2026-09-22,见 docs/30-plan-entitlements.md §5.4)
//
// 取数逻辑(服务端 → 缓存 → 免费档兜底)在 `dailyQuota.ts` 里,与视频共用一份 ——
// 这里只写图片与视频**不同**的那几项:权益字段名、缓存键、兜底值、量词。
//
// ⚠️ 图片额度**不是安全边界**:走 BYOK,用户拿自己的 Key 直连海螺,服务端拦不住 ——
// 详见 `dailyQuota.ts` 文件头。

import { describeQuotaSource as describe, loadDailyQuota, type DailyQuota, type DailyQuotaSpec, type QuotaSource } from "./dailyQuota";

/** 缓存的 settings 键(与白名单键同风格:改这里不用改别的) */
export const IMAGE_QUOTA_CACHE_KEY = "image_quota_cache";

/** 从没拉到过服务端时的兜底额度 —— 取服务端 `PLANS_SEED` 里 Free 档的 3 张/天 */
export const FALLBACK_DAILY_QUOTA = 3;

export const IMAGE_QUOTA_SPEC: DailyQuotaSpec = {
  field: "imageDailyQuota",
  cacheKey: IMAGE_QUOTA_CACHE_KEY,
  fallback: FALLBACK_DAILY_QUOTA,
  unit: "张",
  label: "图片",
};

/** 额度的来源 —— 错误文案要如实说明「这个数是从哪来的」,不然用户没法判断该怎么办 */
export type ImageQuotaSource = QuotaSource;
export type ImageQuota = DailyQuota;

/** 当前生效的图片日额度(每次生成前都重新拉,见 dailyQuota.ts) */
export function loadImageQuota(): Promise<ImageQuota> {
  return loadDailyQuota(IMAGE_QUOTA_SPEC);
}

/** 额度的来源说明(超限文案用) */
export function describeQuotaSource(q: ImageQuota): string {
  return describe(q, IMAGE_QUOTA_SPEC);
}
