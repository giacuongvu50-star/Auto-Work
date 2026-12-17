// 引力场 Gravity · 图片生成的当日用量(2026-09-22 重写)
//
// **这里只管记账,不再管档位与额度。**
//
// 原先这个文件还有一套自己的档位(`image_tier`: basic / pro)与按模型的配额表
// (`core` 的 `IMAGE_MODEL_QUOTAS`)。但那个档位键**从来没有人写过** —— 没有任何 UI 能改它,
// 于是永远是默认值,闸门等于不存在(2026-09-22 查证:`setTier` 的唯一调用方是它自己的测试)。
//
// 现在:额度由服务端的**档位权益**下发(`imageQuota.ts` 负责拉取与缓存),
// 这里只回答一个问题 ——「今天已经生成了几张」。两者在 `ipc.ts` 的 `image:generate` 里合起来用。
//
// 白名单键:
// - image_usage_<YYYY-MM-DD>:当天各模型用量(JSON: { "image-01": 3, ... })
//
// 按模型分开记是为了事后能看清「额度花在哪一档」;闸门只看**总数**(额度是每档一个总张数,
// 不分模型 —— 见 docs/30 §2)。配额 / 重置都不需要:key 带日期,隔天自动失效。

import type { ImageModelId } from "@gravity/core";
import { getSetting, setSetting } from "../../storage";

/** 渲染层字段 → settings 表键(同 AUTO_PUBLISH_KEYS 模式,单边映射不漂移) */
export const IMAGE_USAGE_KEYS = {
  /** 用量按天滚:YYYY-MM-DD 后缀。隔天 / 隔月 settings 自动失效,无需手动清理 */
  usagePrefix: "image_usage_",
} as const;

/** 今天的日期 key 后缀,本地时区 YYYY-MM-DD */
function todayDateKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 完整 usage key:image_usage_2026-09-22 */
function usageKey(dateKey: string): string {
  return `${IMAGE_USAGE_KEYS.usagePrefix}${dateKey}`;
}

/** 当日用量 JSON 结构 */
export interface UsageToday {
  [modelId: string]: number;
}

/** 读当日用量 —— 返回 { [modelId]: count },缺失模型返 0 */
export function getUsageToday(): UsageToday {
  return parseUsage(getSetting(usageKey(todayDateKey())));
}

/** 当日用量增加(生成成功后调) */
export function recordUsage(modelId: ImageModelId): UsageToday {
  const dateKey = todayDateKey();
  const k = usageKey(dateKey);
  const current = parseUsage(getSetting(k));
  current[modelId] = (current[modelId] ?? 0) + 1;
  setSetting(k, JSON.stringify(current));
  return current;
}

/** 当日某模型已用次数(排查「额度花在哪一档」时看它) */
export function usageOf(modelId: ImageModelId): number {
  return getUsageToday()[modelId] ?? 0;
}

/** 当日**总**张数 —— 闸门比的是它(额度按档位给一个总张数,不按模型分) */
export function imagesUsedToday(): number {
  return Object.values(getUsageToday()).reduce((sum, n) => sum + n, 0);
}

/** 解析 usage JSON,容错(损坏 / 非对象 → 返空) */
function parseUsage(raw: string | null): UsageToday {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: UsageToday = {};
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
