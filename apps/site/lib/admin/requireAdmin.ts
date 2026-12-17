import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { getDb } from "@/lib/db/client";
import { verifyAdminApiProof } from "./apiMfa";
import { users } from "@/lib/db/schema";

/**
 * admin 鉴权与角色解析(角色部分 2026-09-21 引入,见 docs/30-plan-entitlements.md)。
 *
 * 仓库里有两套 admin 鉴权,**别混**:
 * - **本文件**:`/api/v1/admin/*` 用 Bearer + 角色判定,面向脚本 / 客户端;
 * - **lib/admin/session.ts**:控制台页面用的 cookie 会话(单人账号密码),面向浏览器。
 *   单人账号意味着「登进来的就是 Owner」,所以**页面路径不需要角色区分** ——
 *   页面上的写操作(Server Action)由 session 守着即可。
 *
 * 角色(§6.4 当初规划的 Phase 1.5):
 *   owner              —— 全权,外加授权别人
 *   admin + can_write  —— 有改写能力
 *   admin              —— **只读**:进得了后台,所有写操作被拒
 *
 * 用法:
 *   const auth = await requireAdmin(req);   // 读操作
 *   const auth = await requireWrite(req);   // 写操作(在 requireAdmin 之上多一道)
 *   if ("response" in auth) return auth.response;
 */

export interface AdminRole {
  role: "owner" | "admin";
  canWrite: boolean;
}

/** 只认按固定账号 ID 显式授予的数据库角色，邮箱与环境白名单不授予权限。 */
export async function resolveAdminRole(userId: string): Promise<AdminRole | null> {
  const rows = await getDb()
    .select({ role: users.role, canWrite: users.canWrite })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const row = rows[0];
  if (row && (row.role === "admin" || row.role === "owner")) {
    // owner 恒可写(与 §4.1 的角色表一致);admin 看 can_write
    return { role: row.role, canWrite: row.role === "owner" || row.canWrite };
  }

  return null;
}

/** admin 鉴权:登录 + 是管理员(**只读也算**)。**读操作**用它。 */
export async function requireAdminIdentity(
  req: Request,
): Promise<
  | { user: { id: string; email: string; role: "owner" | "admin"; canWrite: boolean } }
  | { response: NextResponse }
> {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth;
  const admin = await resolveAdminRole(auth.user.id);
  if (!admin) {
    return {
      response: NextResponse.json({ error: "需要 admin 权限" }, { status: 403 }),
    };
  }
  return { user: { ...auth.user, ...admin } };
}

/** All interactive Bearer admin endpoints require a short-lived second-factor proof. */
export async function requireAdmin(req: Request) {
  const auth = await requireAdminIdentity(req);
  if ("response" in auth) return auth;
  if (!await verifyAdminApiProof(req, auth.user.id)) return {
    response: NextResponse.json({ error: "需要管理员二次验证", code: "admin_mfa_required" }, { status: 403 }),
  };
  return auth;
}

/**
 * 写操作守卫:在 `requireAdmin` 之上再要求写权限。
 *
 * **所有** admin 写端点都用它 —— 不只是改档位权益那几个。引入 `can_write` 之前这些
 * 写操作所有 admin 都能做,所以这是一处**行为变更**:未经授权的 admin 会变成只读。
 */
export async function requireWrite(
  req: Request,
): Promise<
  | { user: { id: string; email: string; role: "owner" | "admin"; canWrite: boolean } }
  | { response: NextResponse }
> {
  const admin = await requireAdmin(req);
  if ("response" in admin) return admin;
  if (!admin.user.canWrite) {
    return {
      response: NextResponse.json(
        { error: "当前账号只有查看权限;修改需要 Owner 授权" },
        { status: 403 },
      ),
    };
  }
  return admin;
}
