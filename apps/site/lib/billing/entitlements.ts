import { and, count as sqlCount, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { planOverrides, plans, users } from "@/lib/db/schema";
import type { TenantDb } from "@/lib/db/tenantDb";
import { mediaAccounts, profiles, publishJobs } from "@/lib/db/tenantSchema";
import { currentPeriodRange, type PlanSeed } from "./plansData";

/**
 * 档位权益的读取层(2026-09-21,见 docs/30-plan-entitlements.md)。
 *
 * **生效值 = 代码 seed 的基线 + 管理员覆写**,两层各有各的真源、互不覆盖:
 *
 *   `plans.entitlements`   ← `PLANS_SEED` upsert,代码改动仍能到达所有环境
 *   `plan_overrides`       ← 管理员在后台改,追加式,不会被下次启动的 seed 冲掉
 *
 * 这正是把两者分成两张表的原因:合在一张表里,`seedPlans()` 的 upsert 会把管理员的
 * 改动覆盖回去 —— 「改完第二天自己变回去」是最难查的那种 bug。
 */

export type Entitlements = PlanSeed["entitlements"];

/**
 * 覆写只认这三个 field。
 *
 * 白名单不是洁癖:覆写表是**追加式**的,一次手写 SQL 手滑或将来字段改名留下的脏行会
 * 永远躺在里面,不加约束就会被合并进权益对象、静默地产生一个不存在的字段。
 */
/** 租户领域对象创建闸门。媒体每日额度另由 ai/mediaUsage.ts 在平台代理入口原子预扣。 */
export const SERVER_ENFORCED_FIELDS = ["maxProfiles", "maxAccounts", "monthlyPublishLimit"] as const;

/** 客户端也使用的媒体权益；平台生成另检查每日图片/视频额度，离线 BYOK 仍仅由客户端计数。 */
export const CLIENT_ENFORCED_FIELDS = ["imageDailyQuota", "videoDailyQuota", "taskImageRequestLimit", "taskImageRepairLimit"] as const;

export type ServerEnforcedField = (typeof SERVER_ENFORCED_FIELDS)[number];

/** 管理员可覆写的全部权益字段(= 后台表单逐行渲染的那几项) */
export const ENTITLEMENT_FIELDS: readonly string[] = [
  ...SERVER_ENFORCED_FIELDS,
  ...CLIENT_ENFORCED_FIELDS,
];

/**
 * 编译期兜底:`Entitlements` 以后加了字段却忘了归到上面两组之一,这里会报错。
 *
 * 不这么盯一下的话,新字段会**静默无效** —— 后台列表没有它、拦也不拦,而类型检查全绿。
 * (`docs/30` 里「手抄枚举过期」已经被咬过好几次,这次用类型钉住。)
 */
type NoUnclassified<T extends never> = T;
export type EntitlementClassificationCheck = NoUnclassified<
  Exclude<keyof Entitlements, "taskVideoStartLimit" | ServerEnforcedField | (typeof CLIENT_ENFORCED_FIELDS)[number]>
>;

/**
 * **在售**也是可覆写的档位字段 —— 下架/上架是运营动作,不该每次都要发版才能做。
 * 与权益同一套规则:覆写优先,`value = null` 恢复代码基线(`PLANS_SEED.active`)。
 */
export const ACTIVE_FIELD = "active";

/** 覆写表里每个 field 的**最新一条** —— 追加式表里「最新一条」即生效值。 */
async function loadLatestOverrides(planId: string): Promise<Map<string, unknown>> {
  const rows = await getDb()
    .select({ field: planOverrides.field, value: planOverrides.value })
    .from(planOverrides)
    .where(eq(planOverrides.planId, planId))
    .orderBy(desc(planOverrides.createdAt));

  // 覆写记录量极小(管理员改档位不是高频动作),在 JS 里去重比写 DISTINCT ON 更直白,
  // 也不用让 drizzle 绕开它不支持的语法。
  const latest = new Map<string, unknown>();
  for (const r of rows) if (!latest.has(r.field)) latest.set(r.field, r.value);
  return latest;
}

/**
 * 某档位的**生效权益**。档位不存在返回 null(调用方按 404 / 拒绝处理)。
 */
export async function loadEntitlements(planId: string): Promise<Entitlements | null> {
  const planRows = await getDb()
    .select({ entitlements: plans.entitlements })
    .from(plans)
    .where(eq(plans.id, planId))
    .limit(1);
  if (planRows.length === 0) return null;

  const merged: Entitlements = { taskImageRequestLimit:18, taskImageRepairLimit:9, ...((planRows[0].entitlements ?? {}) as Entitlements) };
  for (const [field, value] of await loadLatestOverrides(planId)) {
    if (!ENTITLEMENT_FIELDS.includes(field)) continue; // 脏数据挡在门外
    if (value === null) continue; // `value = null` = 撤销覆写,保留基线值
    (merged as Record<string, unknown>)[field] = value;
  }
  return merged;
}

/**
 * 某档位是否**在售**(代码基线 `plans.active` 打底,覆写优先)。档位不存在返回 null。
 *
 * 写成独立函数而不是塞进 `Entitlements`:在售不是「权益」,它是一个布尔状态,
 * 混进权益对象会让「权益」这个概念变形。两者共用同一张覆写表,只是 field 不同。
 */
export async function loadPlanActive(planId: string): Promise<boolean | null> {
  const planRows = await getDb()
    .select({ active: plans.active })
    .from(plans)
    .where(eq(plans.id, planId))
    .limit(1);
  if (planRows.length === 0) return null;

  const override = (await loadLatestOverrides(planId)).get(ACTIVE_FIELD);
  // undefined(没覆写)与 null(撤销覆写)都回到基线
  if (override === undefined || override === null) return planRows[0].active;
  return override === true;
}

/** 某用户的**生效权益**(先解析他的档位)。用户不存在返回 null。 */
export async function loadUserEntitlements(
  userId: string,
): Promise<{ planId: string; entitlements: Entitlements } | null> {
  const userRows = await getDb()
    .select({ plan: users.plan })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (userRows.length === 0) return null;

  const planId = userRows[0].plan ?? "free";
  const entitlements = await loadEntitlements(planId);
  if (!entitlements) return null; // 用户的 plan 指向一个不存在的档位(数据不一致)
  return { planId, entitlements };
}

// ─────────────────────────────────────────────────────────────────────────────
// 校验:各创建入口在真正写入之前调用
// ─────────────────────────────────────────────────────────────────────────────

export type EntitlementField = keyof Entitlements;

/** 超限时抛这个,由调用方转成 403 + 可读文案(别让 PG / TypeError 的堆栈漏给用户)。 */
export class EntitlementExceededError extends Error {
  constructor(
    readonly field: ServerEnforcedField,
    readonly limit: number,
    readonly current: number,
  ) {
    super(`已达档位上限(${field}: ${current}/${limit})`);
    this.name = "EntitlementExceededError";
  }
}

/**
 * 各维度**当前用量**。
 *
 * 全部走**租户 schema** 的同一张连接 —— 与创建路径同一个库,不会读到不一致的快照。
 * 三个口径各有一个易错点,写在下面各自的位置上。
 */
const counters: Record<ServerEnforcedField, (db: TenantDb) => Promise<number>> = {
  /** 档案排除软删；恢复时重新检查名额。 */
  maxProfiles: async (db) => {
    const [row] = await db
      .select({ n: sqlCount() })
      .from(profiles)
      .where(isNull(profiles.deletedAt));
    return Number(row?.n ?? 0);
  },

  /**
   * 绑定账号:只数账号中心的 `mediaAccounts`。
   * **不含** `channelAccounts` —— 那是发布渠道凭证(服务于插件发布链路),不是「用户绑定的
   * 账号」,语义不同;且该表当前还是 mock 数据(见 docs/30 §8)。
   */
  maxAccounts: async (db) => {
    const [row] = await db.select({ n: sqlCount() }).from(mediaAccounts);
    return Number(row?.n ?? 0);
  },

  /**
   * 每月发布:**按自然月**统计 `publishJobs.createdAt`(**创建**时间,不是发布时间)。
   *
   * 为什么数「创建的任务」而不是「已发布的记录」:检查点在**创建时**。若数已发布记录,
   * 用户可以在一条都没真发出去之前排上百个任务 —— 计数还停在 0,上限形同虚设。
   * 语义上也更准:这一项约束的是「每月能发起多少次发布」。
   *
   * 周期口径与配额系统一致(`currentPeriodRange`,UTC 自然月)。
   */
  monthlyPublishLimit: async (db) => {
    const { periodStart } = currentPeriodRange();
    const [row] = await db
      .select({ n: sqlCount() })
      .from(publishJobs)
      .where(gte(publishJobs.createdAt, periodStart));
    return Number(row?.n ?? 0);
  },
};

/**
 * 断言「还能再建一个」;超限抛 `EntitlementExceededError`。
 *
 * **必须在持有 lockCreationQuota 的事务内调用**,并且紧邻真正的写入 —— 检查与写入分开在两个
 * 事务里,中间的窗口足够并发请求一起挤进来。
 *
 * 档位不存在(用户 plan 指向一个不存在的档位)时**放行**:权益查不出来是数据问题,
 * 不该让用户连档案都建不了 —— 这类异常交给告警,不要在这里变成用户可见的 403。
 */
export async function assertCanCreate(input: {
  userId: string;
  db: TenantDb;
  /** 只能是**服务端会拦**的字段 —— 传客户端拦的字段(如 imageDailyQuota)这里编译不过 */
  field: ServerEnforcedField;
}): Promise<void> {
  const loaded = await loadUserEntitlements(input.userId);
  if (!loaded) return;
  const limit = loaded.entitlements[input.field];
  if (typeof limit !== "number") return; // 该维度没配 → 不限制

  const current = await counters[input.field](input.db);
  if (current >= limit) throw new EntitlementExceededError(input.field, limit, current);
}

/** 把 `EntitlementExceededError` 转成给用户看的响应;不是这个错就返回 null 让调用方继续。 */
export function entitlementErrorResponse(err: unknown): Response | null {
  if (!(err instanceof EntitlementExceededError)) return null;
  const label: Record<ServerEnforcedField, string> = {
    maxProfiles: "档案",
    maxAccounts: "绑定账号",
    monthlyPublishLimit: "本月发布条数",
  };
  // 文案要说清「到了哪个上限、当前多少、怎么办」—— 只回一句「已达上限」用户不知道该删什么
  return Response.json(
    {
      error: `${label[err.field]}已达当前档位上限(${err.current}/${err.limit}),升级档位可提高上限`,
    },
    { status: 403 },
  );
}

/**
 * 端点用的一行式守卫:通过返回 null,超限返回**可直接 return 的响应**。
 *
 *   const denied = await guardCreate({ userId, db, field: "maxProfiles" });
 *   if (denied) return denied;
 *
 * ⚠️ 调用点要放在**确认是新增之后** —— 多个入口是 upsert / onConflictDoNothing,
 * 对已存在的行做「更新」或「忽略」不该被上限拦住(那是误伤,不是保护)。
 */
export async function guardCreate(input: {
  userId: string;
  db: TenantDb;
  /** 同 `assertCanCreate`:只接服务端会拦的字段 */
  field: ServerEnforcedField;
}): Promise<Response | null> {
  try {
    await assertCanCreate(input);
    return null;
  } catch (err) {
    const denied = entitlementErrorResponse(err);
    if (denied) return denied;
    throw err;
  }
}

/** 同一租户同一配额的所有创建入口共用事务锁，检查和写入之间不释放。 */
export async function lockCreationQuota(db: TenantDb, userId: string, field: ServerEnforcedField): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`creation-quota:${userId}:${field}`}))`);
}

/** 必须将幂等判断、配额检查、实际写入一起放进回调。 */
export async function withCreationQuota<T>(db: TenantDb, userId: string, field: ServerEnforcedField, fn: (tx: TenantDb) => Promise<T>): Promise<T> {
  return db.transaction(async tx => {
    await lockCreationQuota(tx, userId, field);
    return fn(tx);
  });
}
