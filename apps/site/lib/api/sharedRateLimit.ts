import { createHash } from "node:crypto";
import { getPool } from "@/lib/db/client";
import { checkRate, getClientIp, rateLimitGate, type RateLimitConfig } from "./rateLimit";

/** Production uses database time and one atomic UPSERT; an unavailable store fails closed. */
export async function sharedRateLimitGate(key: string, limit: number, windowMs: number): Promise<Response | null> {
  try {
    let count: number;
    let retry: number;
    if (process.env.NODE_ENV !== "production") {
      const decision = checkRate(key, { name: "shared", limit, windowMs }, { ok: false });
      count = decision.allow ? decision.count : limit + 1;
      retry = decision.retryAfterSec;
    } else {
      const pool = getPool();
      const digest = createHash("sha256").update(key).digest("hex");
      const result = await pool.query<{ count: number; retry: number }>(`
        INSERT INTO public.security_rate_limits AS bucket (key, count, expires_at)
        VALUES ($1, 1, clock_timestamp() + $2 * interval '1 millisecond')
        ON CONFLICT (key) DO UPDATE SET
          count = CASE WHEN bucket.expires_at <= clock_timestamp() THEN 1 ELSE least(bucket.count + 1, $3 + 1) END,
          expires_at = CASE WHEN bucket.expires_at <= clock_timestamp() THEN clock_timestamp() + $2 * interval '1 millisecond' ELSE bucket.expires_at END
        RETURNING count, greatest(1, ceil(extract(epoch FROM expires_at - clock_timestamp())))::integer AS retry
      `, [digest, windowMs, limit]);
      ({ count, retry } = result.rows[0]);
      await pool.query("DELETE FROM public.security_rate_limits WHERE expires_at < clock_timestamp() - interval '1 day'");
    }
    if (count <= limit) return null;
    return Response.json({ error: "请求过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(Math.max(1, retry)) } });
  } catch {
    return Response.json({ error: "请求保护服务暂不可用" }, { status: 503 });
  }
}

export async function sharedRequestRateLimitGate(req: Request, cfg: RateLimitConfig): Promise<Response | null> {
  if (process.env.NODE_ENV !== "production") return rateLimitGate(req, cfg);
  // Production counts every attempt. Success never resets a shared attacker's bucket.
  return sharedRateLimitGate(`${cfg.name}:${getClientIp(req)}`, cfg.limit, cfg.windowMs);
}
