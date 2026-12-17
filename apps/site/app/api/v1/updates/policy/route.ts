import { NextResponse } from "next/server";
import { getUpdatePolicy } from "@/lib/updates/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 更新策略(公开):客户端启动时问一次,当前版本低于 `minimumSupportedVersion`
 * 且 `enforce = "hard"` 时阻断主流程、只留「立即升级」(docs/29 §5.3)。
 *
 * 无鉴权:这是给**还没登录**或登录态失效的旧客户端用的 —— 强制更新恰恰要在用户
 * 用不了产品的时候生效。
 */
export async function GET() {
  const policy = await getUpdatePolicy();
  return NextResponse.json(
    {
      ok: true,
      minimumSupportedVersion: policy.minimumSupportedVersion,
      enforce: policy.enforce,
      message: policy.message,
    },
    { headers: { "cache-control": "no-store, no-cache, must-revalidate" } },
  );
}
