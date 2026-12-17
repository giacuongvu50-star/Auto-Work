// 引力场 Gravity · 「每日生成额度」的取数层(图片 / 视频共用)
//
// 2026-09-22 为图片写的,2026-09-23 加视频时抽成共用 —— 两者**完全同构**,只有字段名、
// 量词、兜底值不同。这份逻辑(三档取数 + 缓存 + 兜底)复制第二遍必然会漂:
// 漂的是「拿不到额度时放行还是兜底」这种最不该出错的地方。
//
// 额度由**档位权益**决定,而档位权益的真源在服务端:
//   `PLANS_SEED`(代码基线)→ 管理员在 /admin/plans 覆写 → `/billing/plans` 返回**生效值**
//   → 这里按用户自己的 plan 取出来。管理员改完即生效,客户端不用发版 —— 这就是把闸门
//   做成「拉服务端配置」而不是「写死在 core 里一张表」的理由。
//
// ⚠️ **这不是安全边界**。图片与视频都走 BYOK:用户拿自己的 MiniMax Key 直连平台,
// 请求根本不经过我们,服务端无从拒绝。这一层改本地 settings 表、或让拉取一直失败,就能绕过 ——
// 它是**产品档位约束**,不是防滥用手段。所以:**别在任何用户可见的文案里承诺「服务端会拦」**
// (docs/30 §1 把那种承诺叫空头承诺,伤的是信任)。
//
// 取数优先级(高 → 低):
//   1. 服务端刚拉到的   —— 正常路径
//   2. 上次成功拉到的缓存 —— 断网 / 服务端临时挂了,按上次的口径继续(而不是放行)
//   3. Free 档兜底值     —— 从没成功拉到过(未登录 / 本地模式)。**断网不等于无限额**

import { apiMode, apiV1 } from "../../apiClient";
import { getSetting, setSetting } from "../../storage";

/** 额度的来源 —— 错误文案要如实说明「这个数是从哪来的」,不然用户没法判断该怎么办 */
export type QuotaSource = "server" | "cache" | "fallback";

export interface DailyQuota {
  /** 当日可生成的条 / 张数 */
  dailyQuota: number;
  /** 依据的档位 id(兜底时为 null:压根没拿到服务端的档位) */
  planId: string | null;
  source: QuotaSource;
}

/** 一种额度(图片 / 视频)的差异部分 —— 全在这里,逻辑在下面共用 */
export interface DailyQuotaSpec {
  /** 服务端档位权益里的字段名 */
  field: "imageDailyQuota" | "videoDailyQuota" | "taskImageRequestLimit" | "taskImageRepairLimit" | "taskVideoStartLimit";
  /** 缓存的 settings 键(两种额度各存各的,别互相覆盖) */
  cacheKey: string;
  /**
   * 从没拉到过服务端时的兜底额度 —— 取 **Free 档**的值。
   *
   * 为什么是 Free 而不是更大的数:兜底要**保守**。宁可让一个付费用户在断网时先按免费额度
   * 受限(他会看到来源说明,知道去检查网络),也不能让任何人断网即无限额 —— 后者等于闸门
   * 不存在。数值与服务端 `PLANS_SEED` 的 free 档保持一致,**改那边时记得一并改这里**;
   * 漂移的后果只是「没登录时的兜底略宽或略紧」,不影响已登录用户(他们走服务端值)。
   */
  fallback: number;
  /** 量词,只用于文案:"张" / "条" */
  unit: string;
  /** 中文名,只用于文案:"图片" / "视频" */
  label: string;
}

interface CachedQuota {
  dailyQuota: number;
  planId: string;
}

/**
 * 拉一次服务端:先问「我是哪个档位」,再取那个档位的生效权益。
 *
 * 两次调用而不是一次:`/billing/subscription` 给档位、`/billing/plans` 给生效权益 ——
 * 后者已经是「基线 + 管理员覆写」合并后的值(`loadEntitlements`),所以管理员改完
 * 立刻能到这里,不需要新增服务端端点。
 *
 * 任何一步不满足都返 null(交给上层走缓存 / 兜底),**不抛**:
 * 未登录(401)、本地模式、老服务端没有这个字段、档位已下架 —— 这些都不该让「生成」
 * 整个失败,但也都不该被当成「额度无限」。
 */
async function fetchQuotaFromServer(spec: DailyQuotaSpec): Promise<CachedQuota | null> {
  if (!apiMode()) return null; // 本地模式:没有服务端,连档位都没有

  const sub = await apiV1.getSubscription();
  const planId = sub.plan;
  if (!planId) return null;

  const { items } = await apiV1.getBillingPlans();
  // `/billing/plans` 只返回**在售**档位。用户的档位若已下架(极端情况:管理员下架了他
  // 正持有的档)会查不到 —— 那时返回 null 走兜底,而不是当成 0 把他卡死。
  const mine = items.find((p) => p.id === planId);
  const quota = mine?.entitlements?.[spec.field];
  if (typeof quota !== "number" || !Number.isFinite(quota) || quota < 0) return null;

  return { dailyQuota: Math.floor(quota), planId };
}

function readCache(spec: DailyQuotaSpec): CachedQuota | null {
  const raw = getSetting(spec.cacheKey);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedQuota>;
    if (typeof parsed.dailyQuota !== "number" || !Number.isFinite(parsed.dailyQuota)) return null;
    return {
      dailyQuota: Math.max(0, Math.floor(parsed.dailyQuota)),
      planId: typeof parsed.planId === "string" ? parsed.planId : "",
    };
  } catch {
    return null; // 脏数据当没有缓存,不抛
  }
}

/**
 * 当前生效的额度。
 *
 * **每次生成前都重新拉**:管理员调完额度,用户下一次生成就该按新值走,不留缓存的过期窗口。
 * 代价是每次生成多两次 API 往返 —— 生成本身是秒级到分钟级的,这点延迟无所谓;
 * 而拉不到时立刻退到缓存,所以网络抖动不会挡住生成。
 */
export async function loadDailyQuota(spec: DailyQuotaSpec): Promise<DailyQuota> {
  let fresh: CachedQuota | null = null;
  try {
    fresh = await fetchQuotaFromServer(spec);
  } catch {
    // 网络错 / 401 / 5xx 都走这里:让生成能不能进行由下面的缓存与兜底决定,
    // 而不是由「这次网络好不好」决定
    fresh = null;
  }

  if (fresh) {
    setSetting(spec.cacheKey, JSON.stringify(fresh));
    return { ...fresh, source: "server" };
  }

  const cached = readCache(spec);
  if (cached) return { ...cached, source: "cache" };

  return { dailyQuota: spec.fallback, planId: null, source: "fallback" };
}

/** 额度的来源说明(错误文案用;不含「服务端会拦」这类承诺,见文件头) */
export function describeQuotaSource(q: DailyQuota, spec: DailyQuotaSpec): string {
  switch (q.source) {
    case "server":
      return q.planId ? `当前档位:${q.planId}` : "当前档位";
    case "cache":
      return "这次没连上服务端,按上次同步到的额度";
    case "fallback":
      return `还没同步到你的档位(未登录或连不上服务端),先按免费档的 ${spec.fallback} ${spec.unit}/天`;
  }
}

/**
 * 超限文案。三件事缺一不可:**已用多少、额度多少、怎么提高** ——
 * 只说「配额用完」用户不知道是产品规则还是故障,也不知道下一步该做什么。
 */
export function quotaExceededMessage(q: DailyQuota, spec: DailyQuotaSpec, used: number): string {
  return (
    `今天的${spec.label}额度用完了(已生成 ${used} ${spec.unit},额度 ${q.dailyQuota} ${spec.unit}/天)。` +
    `${describeQuotaSource(q, spec)}。额度按订阅档位给,升档可以多生成;已生成的内容不受影响。`
  );
}
