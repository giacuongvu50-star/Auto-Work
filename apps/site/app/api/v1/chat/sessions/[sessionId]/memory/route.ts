import { withRequestTenant } from "@/lib/db/workspaceContext";
import { asc, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { applyMemoryCommand, emptyChatMemory, parseViewContext, type ChatMemory, type MemoryCommand, type ChatMemorySnapshot } from "@gravity/core";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { chatSessions, chatMessages, chatMemory } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";
type Params = { params: Promise<{ sessionId: string }> };

async function handle(req: Request, { params }: Params, write: boolean) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { sessionId } = await params;
  const body = write ? await readJson(req) : null;
  if (write && !body) return jsonError("请求体须为 JSON");
  return withRequestTenant(req, auth.user.id, async db => db.transaction(async tx => {
    // 会话行锁覆盖首次创建 memory 行的竞态；不同设备的归档/修订/删除串行化。
    const session = (await tx.select().from(chatSessions).where(eq(chatSessions.id, sessionId)).for("update"))[0];
    if (!session || session.profileId !== await activeProfileId(db)) return jsonError("会话不存在或不属于当前档案", 404);
    const saved = (await tx.select().from(chatMemory).where(eq(chatMemory.sessionId, sessionId)))[0];
    const rows = await tx.select().from(chatMessages).where(eq(chatMessages.sessionId, sessionId))
      .orderBy(asc(chatMessages.createdAt), asc(chatMessages.id));
    const snapshot: ChatMemorySnapshot = {
      sessionId, createdAt: session.createdAt, memory: saved ? JSON.parse(saved.data) as ChatMemory : emptyChatMemory(),
      messages: rows.map(m => ({ ...m, toolName: m.toolName ?? undefined, viewContext: parseViewContext(m.viewContext) })),
    };
    if (write) {
      let result;
      try {
        result = await applyMemoryCommand(snapshot, body as unknown as MemoryCommand);
      } catch (error) {
        return jsonError(error instanceof Error ? error.message : "归档校验失败", 409);
      }
      // DB 错误必须抛出，确保原文与归档在同一个事务里一起回滚。
      if (result.deleteIds.length) {
        await tx.delete(chatMessages).where(inArray(chatMessages.id, result.deleteIds));
        snapshot.messages = snapshot.messages.filter(m => !result.deleteIds.includes(m.id));
      }
      snapshot.memory = result.memory;
      await tx.insert(chatMemory).values({ sessionId, data: JSON.stringify(result.memory) })
        .onConflictDoUpdate({ target: chatMemory.sessionId, set: { data: JSON.stringify(result.memory) } });
    }
    return NextResponse.json(snapshot);
  }));
}
export const GET = (req: Request, params: Params) => handle(req, params, false);
export const POST = (req: Request, params: Params) => handle(req, params, true);
