import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
import { archiveCandidates, messageFingerprint, type ChatMemorySnapshot, type MemoryCommand } from "@gravity/core";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";
import { GET, POST } from "../chat/sessions/[sessionId]/memory/route";

const url = "http://localhost/api/v1/chat/sessions/s/memory";
const params = { params: Promise.resolve({ sessionId: "s" }) };
function request(token: string, command?: MemoryCommand) {
  return authedRequest(url, command ? { method: "POST", body: JSON.stringify(command), headers: { "content-type": "application/json" } } : {}, token);
}
async function seed() {
  const { token, userId } = await seedUser();
  const { POST: create } = await import("../chat/sessions/route");
  await create(authedRequest(url, { method: "POST", body: JSON.stringify({ session: { id: "s", title: "雾天创作" } }), headers: { "content-type": "application/json" } }, token));
  for (let i = 0; i < 8; i++) {
    await pg().query(`INSERT INTO "tenant_${userId}".chat_messages (id,session_id,role,content,created_at) VALUES ($1,'s',$2,$3,$4)`,
      [`m${i}`, i % 2 ? "assistant" : "user", i % 2 ? "建议继续观察" : "《雾天》反响不错", i + 1]);
  }
  return { token, userId };
}
async function commandFor(token: string) {
  const snapshot = await (await GET(request(token), params)).json() as ChatMemorySnapshot;
  const source = archiveCandidates(snapshot);
  return { kind: "archive" as const, revision: snapshot.memory.revision, messageIds: source.map(m => m.id), fingerprint: await messageFingerprint(source) };
}
(isPgAvailable() ? describe : describe.skip)("聊天归档 API（真实 PostgreSQL）", () => {
  beforeAll(setupApiTests);
  afterAll(teardownApiTests);
  beforeEach(cleanDb);
  it("未登录及跨账号不能读取原文或操作归档", async () => {
    const { token } = await seed();
    expect((await GET(new Request(url), params)).status).toBe(401);
    const other = await seedUser("other@example.com");
    expect((await GET(request(other.token), params)).status).toBe(404);
    expect((await POST(request(other.token, await commandFor(token)), params)).status).toBe(404);
  });
  it("跨档案拒绝；原会话恢复可访问", async () => {
    const { token, userId } = await seed();
    await setActiveProfile(userId, "other-profile");
    expect((await GET(request(token), params)).status).toBe(404);
    await pg().query(`DELETE FROM "tenant_${userId}".tenant_kv WHERE key='active_profile_id'`);
    expect((await GET(request(token), params)).status).toBe(200);
  });
  it("双客户端同时提交同一范围只产生一份归档，原文不减", async () => {
    const { token, userId } = await seed();
    const command = await commandFor(token);
    const responses = await Promise.all([POST(request(token, command), params), POST(request(token, command), params)]);
    expect(responses.map(r => r.status)).toEqual([200, 200]);
    const snapshot = await (await GET(request(token), params)).json() as ChatMemorySnapshot;
    expect(snapshot.memory.archives).toHaveLength(1);
    expect(snapshot.memory.revision).toBe(1);
    expect(snapshot.messages).toHaveLength(8);
    expect((await pg().query(`SELECT count(*) FROM "tenant_${userId}".plans`)).rows[0].count).toBe("0");
  });
  it("冻结后原文变化校验失败，旧记录完整且没有残留归档", async () => {
    const { token, userId } = await seed();
    const command = await commandFor(token);
    await pg().query(`UPDATE "tenant_${userId}".chat_messages SET content='用户修正原文' WHERE id='m0'`);
    expect((await POST(request(token, command), params)).status).toBe(409);
    const snapshot = await (await GET(request(token), params)).json() as ChatMemorySnapshot;
    expect(snapshot.memory.archives).toEqual([]);
    expect(snapshot.messages).toHaveLength(8);
  });
  it("修正保留版本，旧版本写入被拒绝；删除清原文、索引和所有修正", async () => {
    const { token, userId } = await seed();
    const archived = await (await POST(request(token, await commandFor(token)), params)).json() as ChatMemorySnapshot;
    const id = archived.memory.archives[0].id;
    const correction: MemoryCommand = { kind: "correct", revision: 1, archiveId: id, text: "仅保留创作偏好，不代表受众已经验证" };
    expect((await POST(request(token, correction), params)).status).toBe(200);
    expect((await POST(request(token, correction), params)).status).toBe(409);
    const deleted = await (await POST(request(token, { kind: "delete", revision: 2, archiveId: id }), params)).json() as ChatMemorySnapshot;
    expect(deleted.memory.archives).toEqual([]);
    expect(deleted.messages.map(m => m.id)).toEqual(["m4", "m5", "m6", "m7"]);
    const raw = await pg().query(`SELECT data FROM "tenant_${userId}".chat_memory WHERE session_id='s'`);
    expect(raw.rows[0].data).not.toContain(correction.text);
  });
  it("删除会话级联删除归档，不能留下可检索的摘要", async () => {
    const { token, userId } = await seed();
    await POST(request(token, await commandFor(token)), params);
    await pg().query(`DELETE FROM "tenant_${userId}".chat_sessions WHERE id='s'`);
    expect((await pg().query(`SELECT count(*) FROM "tenant_${userId}".chat_memory`)).rows[0].count).toBe("0");
    expect((await GET(request(token), params)).status).toBe(404);
  });
  it("写入摘要失败会回滚同一事务中的原文删除", async () => {
    const { token, userId } = await seed();
    const snapshot = await (await POST(request(token, await commandFor(token)), params)).json() as ChatMemorySnapshot;
    await pg().query(`ALTER TABLE "tenant_${userId}".chat_memory ADD CONSTRAINT simulate_disk_failure CHECK ((data::jsonb->>'revision')::int < 2)`);
    await expect(POST(request(token, { kind: "delete", revision: 1, archiveId: snapshot.memory.archives[0].id }), params)).rejects.toThrow();
    const remaining = await (await GET(request(token), params)).json() as ChatMemorySnapshot;
    expect(remaining.messages).toHaveLength(8);
    expect(remaining.memory.archives).toHaveLength(1);
    expect(remaining.memory.revision).toBe(1);
  });
});
