import type { Channel } from "@/lib/db/tenantSchema";

/**
 * 渠道 token 刷新管理器(27-D §6.3)
 *
 * 触发方式:
 * 1. 主动:推送前 check token_expires_at,剩余 < 5min → 提前刷
 * 2. 被动:推送收到 40001(wechat) / 21327(weibo) / 10005(douyin) → 立即刷
 * 3. 定时:systemd timer 每 30 min 扫"5 min 内过期"账号(走 22- timer 模式)
 *
 * v1 简化(PR-D1):只暴露 refreshToken() 接口 + isExpiringSoon() 判断 + 错误分类;
 * 实际各渠道 OAuth 实现走对应 channel-adapter(本批留 mock,真 SDK 后续接)。
 *
 * 同账号并发控制:用 PG advisory lock(22- 既有模式,见 tenantDb.ts:172)
 * 简化版 v1 走 withTenant 内的 SELECT FOR UPDATE 锁 channel_accounts 行,第二个请求等锁。
 */

export type TokenErrorCode =
  | "wechat_invalid_appsecret" // 40013 / 40125
  | "wechat_token_expired"     // 40001 / 42001
  | "weibo_refresh_expired"    // 21327
  | "weibo_token_expired"      // 10023
  | "douyin_invalid_refresh"   // 10005
  | "douyin_token_expired"     // 10010
  | "unknown";

export class TokenRefreshError extends Error {
  readonly code: TokenErrorCode;
  readonly retryable: boolean;
  constructor(code: TokenErrorCode, message: string, retryable: boolean) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

/** token 即将过期阈值:5 分钟(沿 27-D §6.3 主动刷新策略) */
export const TOKEN_REFRESH_AHEAD_MS = 5 * 60 * 1000;

/** 给定 expires_at,判断是否在 5min 内过期 */
export function isExpiringSoon(tokenExpiresAt: number | null | undefined, now: number = Date.now()): boolean {
  if (!tokenExpiresAt) return false;
  return tokenExpiresAt - now < TOKEN_REFRESH_AHEAD_MS;
}

/** 映射平台错误码 → TokenErrorCode(v1 简单映射) */
export function classifyError(platformCode: string | number | null): TokenErrorCode {
  if (platformCode === 40013 || platformCode === 40125) return "wechat_invalid_appsecret";
  if (platformCode === 40001 || platformCode === 42001) return "wechat_token_expired";
  if (platformCode === 21327) return "weibo_refresh_expired";
  if (platformCode === 10023) return "weibo_token_expired";
  if (platformCode === 10005) return "douyin_invalid_refresh";
  if (platformCode === 10010) return "douyin_token_expired";
  return "unknown";
}

/** v1 简化:返回"需要重新授权"还是"可以重试" */
export function isCredentialInvalid(err: TokenRefreshError): boolean {
  return (
    err.code === "wechat_invalid_appsecret" ||
    err.code === "weibo_refresh_expired" ||
    err.code === "douyin_invalid_refresh"
  );
}

/**
 * 渠道的 token 形态分类(给 refresh-token 路由做「该渠道是否支持刷新」的守卫)。
 *
 * 2026-09-18 渠道收敛后:公众号 / 视频号 / 微博移出范围,只剩抖音是
 * OAuth2 + refresh_token 形态;微信系(仅 app_secret 换 access_token,无 refresh_token)
 * 的渠道已全部移除 → `channelNeedsAppSecretOnly` 恒为 false。
 *
 * 保留这两个函数(而不是删掉调用点)是为了让路由的守卫逻辑保持「按形态判断」的语义:
 * 将来接回微信系或其它形态的渠道时,只改这里,路由不动。
 */
export function channelSupportsRefreshToken(channel: Channel): boolean {
  return channel === "douyin";
}

export function channelNeedsAppSecretOnly(_channel: Channel): boolean {
  return false;
}
