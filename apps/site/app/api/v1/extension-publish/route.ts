import { withRequestTenant } from "@/lib/db/workspaceContext";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api/requireAuth";
import { CollectionError } from "@/lib/db/collectionRepo";
import { extensionPublish } from "@/lib/db/extensionPublishRepo";
export const runtime = "nodejs";
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  let body;
  try {
    const reader = req.body?.getReader();
    if (!reader) throw new Error("缺少请求体");
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        size += value.length;
        if (size > 32768) { await reader.cancel(); return NextResponse.json({ error: "发布请求过大" }, { status: 413 }); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("请求不合法");
  } catch { return NextResponse.json({ error: "发布请求不合法" }, { status: 400 }); }
  // 传 userId:插件直发是第三条发布入口,同样受每月发布上限约束(见 extensionPublish 注释)
  try { return NextResponse.json(await withRequestTenant(req, auth.user.id, db => extensionPublish(db, body, auth.user.id))); }
  catch (error) {
    return NextResponse.json({ error: error instanceof CollectionError ? error.message : "发布操作未确认，请核对任务状态" }, { status: error instanceof CollectionError ? error.status : 503 });
  }
}
