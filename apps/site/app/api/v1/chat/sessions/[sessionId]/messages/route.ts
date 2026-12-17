import { withRequestTenant } from "@/lib/db/workspaceContext";
import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { chatMessages } from "@/lib/db/tenantSchema";
import type { ChatMessage } from "@gravity/core";
import { sanitizeViewContext, serializeViewContext } from "@gravity/core";

export const runtime = "nodejs";

type Params = { params: Promise<{ sessionId: string }> };

/** 会话消息列表(对应 listMessages) */
export async function GET(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { sessionId } = await params;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const messages = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.sessionId, sessionId))
      .orderBy(asc(chatMessages.createdAt));
    return NextResponse.json({ messages });
  });
}

/** 追加一条消息(对应 addChatMessage,幂等) */
export async function POST(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { sessionId } = await params;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const m = body.message as Partial<ChatMessage> | undefined;
  if (!m || typeof m.id !== "string" || typeof m.role !== "string") return jsonError("消息数据不合法");
  const messageRow: {
    id: string;
    sessionId: string;
    role: ChatMessage["role"];
    content: string;
    toolName: string | null;
    createdAt: number;
    viewContext: string | null;
  } = {
    id: m.id,
    sessionId,
    role: m.role as ChatMessage["role"],
    content: m.content ?? "",
    toolName: m.toolName ?? null,
    createdAt: m.createdAt ?? Date.now(),
    // 「发这句话时用户在看什么」(docs/43 §2.2)。**先过 sanitize 再落库** ——
    // 它来自客户端,而它最终会进提示词;不合法的整条丢掉,不做部分修复。
    // 库里是 JSON 字符串,读端 `parseViewContext` 负责对象化。
    viewContext: serializeViewContext(sanitizeViewContext(m.viewContext)),
  };

  return withRequestTenant(req, auth.user.id, async (db) => {
    await db.insert(chatMessages).values(messageRow).onConflictDoNothing();
    return NextResponse.json({ ok: true });
  });
}
