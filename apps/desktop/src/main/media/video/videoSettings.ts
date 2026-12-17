// 引力场 Gravity · 视频生成的当日用量(2026-09-23 重写,与 imageSettings 同构)
//
// **这里只管记账,不再管档位与额度。**
//
// 原先这个文件还带一套自己的档位(`video_tier`: basic / pro)与配额表
// (`core` 的 `VIDEO_MODEL_QUOTAS`)。与图片当初一样,那个档位键**从来没有人写过** ——
// 没有任何 UI 能改它,`getVideoTier()` 永远返回默认值,闸门等于不存在
// (2026-09-23 查证:`setVideoTier` 零调用方)。
//
// 现在:额度由服务端的**档位权益**下发(`videoQuota.ts` 负责拉取与缓存,字段 `videoDailyQuota`),
// 这里只回答一个问题 ——「今天已经生成了几条」。两者在 `ipc.ts` 的 `video:generate` 里合起来用。
//
// 白名单键:
// - video_usage_<YYYY-MM-DD>:当天各模型用量(JSON: { "MiniMax-H3": 2 })
//
// 按模型分开记是为了事后看得清「额度花在哪一档」;闸门只看**总数**(额度是每档一个总条数)。
// 键带日期,隔天自动失效,不需要清理。

import type { VideoModelId } from "@gravity/core";
import { getSetting, setSetting } from "../../storage";

/** 渲染层字段 → settings 表键(同 imageSettings 的键映射模式) */
export const VIDEO_USAGE_KEYS = {
  /** 用量按天滚:YYYY-MM-DD 后缀。隔天 / 隔月 settings 自动失效,无需手动清理 */
  usagePrefix: "video_usage_",
} as const;

/** 今天的日期 key 后缀,本地时区 YYYY-MM-DD */
function todayDateKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 完整 usage key:video_usage_2026-09-23 */
function usageKey(dateKey: string): string {
  return `${VIDEO_USAGE_KEYS.usagePrefix}${dateKey}`;
}

/** 当日用量 JSON 结构 */
export interface VideoUsageToday {
  [modelId: string]: number;
}

/** 读当日用量 —— 返回 { [modelId]: count },缺失模型返 0 */
export function getVideoUsageToday(): VideoUsageToday {
  return parseUsage(getSetting(usageKey(todayDateKey())));
}

/** 当日用量增加(生成**成功**后调 —— 失败的那次不该消耗额度) */
export function recordVideoUsage(modelId: VideoModelId | "explainer"): VideoUsageToday {
  const dateKey = todayDateKey();
  const k = usageKey(dateKey);
  const current = parseUsage(getSetting(k));
  current[modelId] = (current[modelId] ?? 0) + 1;
  setSetting(k, JSON.stringify(current));
  return current;
}

/** 当日某模型已生成条数(排查「额度花在哪一档」时看它) */
export function videoUsageOf(modelId: VideoModelId): number {
  return getVideoUsageToday()[modelId] ?? 0;
}

/** 当日**总**条数 —— 闸门比的是它(额度按档位给一个总条数,不按模型分) */
export function videosUsedToday(): number {
  return Object.values(getVideoUsageToday()).reduce((sum, n) => sum + n, 0);
}

/** 解析 usage JSON,容错(损坏 / 非对象 → 返空) */
function parseUsage(raw: string | null): VideoUsageToday {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: VideoUsageToday = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "number" && v >= 0 && Number.isFinite(v)) {
        out[k] = Math.floor(v);
      }
    }
    return out;
  } catch {
    return {};
  }
}
