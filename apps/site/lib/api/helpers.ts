import { NextResponse } from "next/server";

/** 统一 JSON 错误响应 */
export function jsonError(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

/** 解析 JSON 请求体;非法 JSON 返回 null */
export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await req.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** tenant_kv 允许的键(客户端设备态指针) */
export const KV_KEYS = ["active_line", "active_profile_id", "active_session_id", "last_page_text"] as const;

export function isKvKey(key: string): key is (typeof KV_KEYS)[number] {
  return (KV_KEYS as readonly string[]).includes(key);
}
