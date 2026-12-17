import { withRequestTenant } from "@/lib/db/workspaceContext";
import { NextResponse } from "next/server";
import { COLLECTION_MAX_BYTES, validateCollectionBatch } from "@gravity/core";
import { requireAuth } from "@/lib/api/requireAuth";
import { CollectionError, ingestCollection } from "@/lib/db/collectionRepo";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  let batch;
  try {
    const reader = req.body?.getReader();
    if (!reader) throw new Error("缺少请求体");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > COLLECTION_MAX_BYTES) { await reader.cancel(); return NextResponse.json({ error: "采集批次过大" }, { status: 413 }); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    batch = validateCollectionBatch(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "采集数据不合法" }, { status: 400 });
  }
  try {
    const receipt = await withRequestTenant(req, auth.user.id, (db) => ingestCollection(db, batch));
    return NextResponse.json(receipt);
  } catch (error) {
    if (error instanceof CollectionError) return NextResponse.json({ error: error.message }, { status: error.status });
    // 不把 SQL、连接信息或网页原文回传到扩展。
    return NextResponse.json({ error: "服务端提交失败，可重试当前批次" }, { status: 503 });
  }
}
