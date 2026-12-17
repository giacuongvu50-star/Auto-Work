/** Development/test in-memory limiter. Production routes use sharedRateLimit.ts
 * (PostgreSQL atomic UPSERT, database time, fail closed). */

export function getClientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]?.trim() || "0.0.0.0";
  const real = req.headers.get("x-real-ip");
  if (real) return real.trim();
  return "0.0.0.0";
}

/**
 * 单次尝试结果(让调用方标记成功 / 失败,决定是否计入限流桶) */
export type RateLimitAttempt = { ok: boolean };

export interface RateLimitConfig {
  /** 路由标识(限流桶 key 一部分),eg "auth:login" */
  name: string;
  /** 桶大小(允许的次数) */
  limit: number;
  /** 桶时间窗(毫秒) */
  windowMs: number;
  /** false=任意请求都计数;true=只计数失败(verifyPassword 返回 ok 时不计)。
   *  仅适合 sign-in 类;register / session 永远 false。 */
  failureOnly?: boolean;
}

export interface RateLimitDecision {
  /** 是否放行 */
  allow: boolean;
  /** 距下次重试的秒数(放行时=0) */
  retryAfterSec: number;
  /** 当前桶已用次数(放行时 = 用后值) */
  count: number;
  /** 桶上限 */
  limit: number;
}

/**
 * RateLimitStore 接口 — 抽象限流后端,本地内存 / Redis / 任何其他实现。
 *
 * 实现要满足:
 * - 进程内 / 跨进程安全(multi-instance Next.js 部署时,每个 key 的桶在所有 worker 共享)
 * - 原子 incr(check + count + expire 整体原子,避免 race)
 * - clear 是幂等的(不存在的 key 也不报错)
 *
 * 此同步接口只用于开发与测试；网络存储必须使用异步接口。
 */
export interface RateLimitStore {
  /**
   * 计入 1 次,返桶当前状态(allow / count / retryAfter)。
   * 实现要做\"先查再增\"两步原子:标准做法是 Lua 脚本或 MULTI/EXEC。
   */
  incr(key: string, limit: number, windowMs: number, now?: number): RateLimitDecision;
  /** 清桶(用户成功登录后重置额度) */
  clear(key: string): void;
  /** 测试用:清掉所有桶 */
  reset(): void;
}

interface Bucket {
  count: number;
  windowStart: number;
}

/** 默认实现:进程内 Map(M1 / dev / 单实例 production 用) */
class InMemoryRateLimitStore implements RateLimitStore {
  private readonly store = new Map<string, Bucket>();

  /** 惰性清理过期桶,避免 store 无限增长 */
  private cleanup(now: number, windowMs: number): void {
    for (const [k, b] of this.store) {
      if (now - b.windowStart >= windowMs) this.store.delete(k);
    }
  }

  incr(key: string, limit: number, windowMs: number, now: number = Date.now()): RateLimitDecision {
    const bucket = this.store.get(key);
    const fresh = !bucket || now - bucket.windowStart >= windowMs;
    if (fresh) {
      this.cleanup(now, windowMs);
      this.store.set(key, { count: 1, windowStart: now });
      return { allow: true, retryAfterSec: 0, count: 1, limit };
    }
    const nextCount = bucket.count + 1;
    if (nextCount > limit) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((bucket.windowStart + windowMs - now) / 1000),
      );
      return { allow: false, retryAfterSec, count: bucket.count, limit };
    }
    bucket.count = nextCount;
    return { allow: true, retryAfterSec: 0, count: nextCount, limit };
  }

  clear(key: string): void {
    this.store.delete(key);
  }

  reset(): void {
    this.store.clear();
  }
}

const DEFAULT_STORE: RateLimitStore = new InMemoryRateLimitStore();
let activeStore: RateLimitStore = DEFAULT_STORE;

/**
 * 注入自定义 store(典型场景:RedisRateLimitStore,M3 多实例部署时调一次)。
 * 调用方负责生命周期(connect / disconnect),不在这里管理。 */
export function setRateLimitStore(store: RateLimitStore): void {
  activeStore = store;
}

/** 测试 / observability:拿当前 store(不应该 mutate) */
export function getRateLimitStore(): RateLimitStore {
  return activeStore;
}

/**
 * 检查 + 计入 1 次尝试。
 * - ok=true 时:bucket 计数归零(sign-in 成功后,用户重新有完整窗口额度)
 * - ok=false 时:bucket +1;超 limit 返回 allow=false
 * - \`now\` 可选,默认 Date.now();测试桶过期行为时传固定值
 */
export function checkRate(
  ip: string,
  cfg: RateLimitConfig,
  attempt: RateLimitAttempt,
  now: number = Date.now(),
): RateLimitDecision {
  // failure-only 但调用方说这次成功 → 直接清桶
  if (cfg.failureOnly && attempt.ok) {
    activeStore.clear(`${cfg.name}:${ip}`);
    return { allow: true, retryAfterSec: 0, count: 0, limit: cfg.limit };
  }
  return activeStore.incr(`${cfg.name}:${ip}`, cfg.limit, cfg.windowMs, now);
}

/**
 * 路由侧 helper:套在 handler 开头。
 * - 放行 → 返回 null(handler 继续)
 * - 拒绝 → 返回 429 Response(handler 直接 return)
 *
 * 用法:
 *   const denied = rateLimitGate(req, { name: "auth:login", limit: 5, windowMs: 60_000, failureOnly: true });
 *   if (denied) return denied;
 *   // ... 正常 handler
 *   recordRate(req, cfg, { ok });  // failure-only 模式在 handler 结尾告知成败
 */
export function rateLimitGate(req: Request, cfg: RateLimitConfig): Response | null {
  const ip = getClientIp(req);
  const decision = checkRate(ip, cfg, { ok: false }); // 默认当作失败尝试预占
  if (!decision.allow) {
    return new Response(
      JSON.stringify({
        error: "请求过于频繁,请稍后再试",
        retryAfterSec: decision.retryAfterSec,
      }),
      {
        status: 429,
        headers: {
          "content-type": "application/json",
          "retry-after": String(decision.retryAfterSec),
        },
      },
    );
  }
  return null;
}

/** 在 handler 结尾调,告知限流这次尝试是否成功。
 *  - failureOnly 模式 + 成功 → 清桶(用户输对了,重新拿到完整额度)
 *  - failureOnly 模式 + 失败 → 什么都不做:\`rateLimitGate\` 进门时已经预占了这 1 次。
 *    这里再计一次的话,一次失败算两次,限额 5 实际第 3 次就锁(评审 #286 blocker 1)
 *  - 非 failureOnly → no-op(每个请求在 gate 处都已计数) */
export function recordRate(
  req: Request,
  cfg: RateLimitConfig,
  attempt: RateLimitAttempt,
): void {
  if (!cfg.failureOnly || !attempt.ok) return;
  activeStore.clear(`${cfg.name}:${getClientIp(req)}`);
}

/** 测试用:重置全部桶(每个测试用 fresh 状态)。
 *  调用方应 ensure 单测隔离,不要在 prod 代码路径调。 */
export function __resetRateLimitStoreForTests(): void {
  activeStore.reset();
}
