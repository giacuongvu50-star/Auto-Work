import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/**
 * 管理员单人账号密码(凭据走环境变量):
 *   ADMIN_ACCOUNT  账号,默认 admin
 *   ADMIN_PASSWORD 密码;生产环境(VERCEL / NODE_ENV=production)必须显式配置,否则拒绝登录;
 *                  仅开发期回退默认密码 gravity-admin-dev
 * 会话:带过期时间的签名 token(payload.sig 形式,HMAC-SHA256,默认 12 小时),cookie httpOnly。
 * 签名本身不授权；所有控制台访问还必须匹配数据库中未撤销、未过期的令牌哈希。
 */

const ADMIN_ACCOUNT = process.env.ADMIN_ACCOUNT ?? "admin";

function resolvePassword(): string | null {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  if (process.env.VERCEL || process.env.NODE_ENV === "production") return null;
  return "gravity-admin-dev";
}

const ADMIN_PASSWORD = resolvePassword();
const SECRET = `${ADMIN_PASSWORD ?? "unconfigured"}:${process.env.ADMIN_TOTP_SECRET ?? ""}`;

export const SESSION_COOKIE = "gravity_admin";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function sign(payload: string): string {
  return createHmac("sha256", SECRET).update(payload).digest("hex");
}

export function verifyCredentials(account: string, password: string): boolean {
  if (!ADMIN_PASSWORD) {
    throw new Error("生产环境未配置 ADMIN_PASSWORD,已拒绝登录");
  }
  return account === ADMIN_ACCOUNT && password === ADMIN_PASSWORD;
}

export function issueToken(sid = randomUUID(), expiresAt = Date.now() + SESSION_TTL_MS): string {
  const payload = JSON.stringify({ sid, exp: expiresAt });
  const encoded = Buffer.from(payload, "utf8").toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

/** Signature validation only. Authorization additionally requires a live database session. */
export function readAdminClaims(token: string | undefined | null): {sid:string;exp:number} | null {
  if (!token || token.length>4096 || !ADMIN_PASSWORD) return null;
  const dot=token.lastIndexOf(".");if(dot<=0)return null;
  const payload=token.slice(0,dot),sig=token.slice(dot+1);
  if(!/^[a-f0-9]{64}$/.test(sig))return null;
  if(!timingSafeEqual(Buffer.from(sig),Buffer.from(sign(payload))))return null;
  try {
    const data=JSON.parse(Buffer.from(payload,"base64url").toString("utf8"));
    if(typeof data.sid!=="string" || !/^[0-9a-f-]{36}$/.test(data.sid) || !Number.isSafeInteger(data.exp) || data.exp<=Date.now())return null;
    return {sid:data.sid,exp:data.exp};
  } catch{return null;}
}
export function verifyToken(token: string | undefined | null): boolean { return Boolean(readAdminClaims(token)); }

/** 独立用途的操作预览签名，不是登录或写权限证明。 */
export function signAdminPreview(payload: string): string { return sign(`preview:${payload}`); }
export function verifyAdminPreviewSignature(payload:string,signature:string):boolean {
  return /^[a-f0-9]{64}$/.test(signature) && timingSafeEqual(Buffer.from(signature),Buffer.from(signAdminPreview(payload)));
}
