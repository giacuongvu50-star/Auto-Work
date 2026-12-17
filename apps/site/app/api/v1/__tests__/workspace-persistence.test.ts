import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setupApiTests, teardownApiTests } from "./helpers";
import type { WorkspaceStartInput, WorkspaceStartResult } from "@gravity/core";
import { seedPlans } from "@/lib/billing/seedPlans";

const suite = isPgAvailable() ? describe : describe.skip;
suite("未完善工作空间保存与恢复", () => {
  beforeAll(async () => { await setupApiTests(); await seedPlans(); }); afterAll(teardownApiTests); beforeEach(cleanDb);
  const request = (token: string, body: unknown, scoped = true) => authedRequest("http://localhost/api/v1/profiles/workspaces", {
    method: "POST", headers: { "content-type": "application/json", ...(scoped ? { "x-gravity-workspace": "session-v1" } : {}) }, body: JSON.stringify(body),
  }, token);
  async function create(token: string, input: WorkspaceStartInput) {
    const { POST } = await import("../profiles/workspaces/route");
    const response = await POST(request(token, input));
    expect(response.status).toBe(200);
    return await response.json() as WorkspaceStartResult;
  }
  async function grant(userId: string) { await pg().query("UPDATE public.users SET plan='pro' WHERE id=$1", [userId]); }
  async function switchTo(token: string, profileId: string) {
    const { POST } = await import("../profiles/switch/route");
    const response = await POST(authedRequest("http://localhost/api/v1/profiles/switch", {
      method: "POST", headers: { "content-type": "application/json", "x-gravity-workspace": "session-v1" }, body: JSON.stringify({ profileId }),
    }, token));
    expect(response.status).toBe(200);
  }
  async function activeSession(token: string) {
    const { GET } = await import("../workbench/kv/route");
    return (await (await GET(authedRequest("http://localhost/api/v1/workbench/kv?key=active_session_id", { headers: { "x-gravity-workspace": "session-v1" } }, token))).json()).value;
  }

  it("未完善空间立即可见，重复及并发重试只保存一份", async () => {
    const { token, userId } = await seedUser("workspace@example.com"); await grant(userId);
    const input = { line: "personal" as const, requestId: "workspace-request-a" };
    const results = await Promise.all([create(token, input), create(token, input)]);
    expect(results[0].profile.setupStatus).toBe("pending");
    expect(results[0].session.profileId).toBe(results[0].profile.id);
    expect(results[1].profile.id).toBe(results[0].profile.id);
    const { GET } = await import("../profiles/all/route");
    expect((await (await GET(authedRequest("http://localhost/api/v1/profiles/all", {}, token))).json()).profiles.map((p: { id: string }) => p.id)).toContain(results[0].profile.id);
    const counts = await pg().query(`SELECT (SELECT count(*) FROM "tenant_${userId}".profiles WHERE id=$1)::int profiles, (SELECT count(*) FROM "tenant_${userId}".chat_sessions WHERE profile_id=$1)::int sessions, (SELECT count(*) FROM "tenant_${userId}".chat_messages WHERE session_id=$2)::int messages`, [results[0].profile.id, results[0].session.id]);
    expect(counts.rows[0]).toEqual({ profiles: 1, sessions: 1, messages: 1 });
  });

  it("切换恢复最后选择的会话，并保持两个空间隔离", async () => {
    const { token, userId } = await seedUser("switch@example.com"); await grant(userId);
    const first = await create(token, { line: "personal", requestId: "workspace-first" });
    const { POST: sessionPost } = await import("../chat/sessions/route");
    await sessionPost(authedRequest("http://localhost/api/v1/chat/sessions", { method: "POST", headers: { "content-type": "application/json", "x-gravity-workspace": "session-v1" }, body: JSON.stringify({ session: { id: "newer-session", title: "新会话", createdAt: Date.now() + 10 } }) }, token));
    const { POST: select } = await import("../chat/sessions/[sessionId]/switch/route");
    await select(authedRequest("http://localhost/switch", { method: "POST", headers: { "x-gravity-workspace": "session-v1" } }, token), { params: Promise.resolve({ sessionId: first.session.id }) });
    const second = await create(token, { line: "product", requestId: "workspace-second" });
    await switchTo(token, first.profile.id); expect(await activeSession(token)).toBe(first.session.id);
    await switchTo(token, second.profile.id); expect(await activeSession(token)).toBe(second.session.id);
    const { GET } = await import("../chat/sessions/route");
    const body = await (await GET(authedRequest("http://localhost/api/v1/chat/sessions", { headers: { "x-gravity-workspace": "session-v1" } }, token))).json();
    expect(body.sessions.map((s: { id: string }) => s.id)).toEqual([second.session.id]);
  });

  it("旧记录可发现并单独恢复，保留原文时间，完善资料不吸收其他孤儿会话", async () => {
    const { token, userId } = await seedUser("recover@example.com"); await grant(userId);
    await pg().query(`INSERT INTO "tenant_${userId}".chat_sessions(id,profile_id,title,created_at) VALUES('orphan',null,'从零起一个号',100),('other',null,'推广我的产品',101),('greeting-only',null,'从零起一个号',102)`);
    await pg().query(`INSERT INTO "tenant_${userId}".chat_messages(id,session_id,role,content,created_at) VALUES('old-message','orphan','user','旧的咨询想法',123),('other-message','other','user','另一件事',124),('greeting','greeting-only','assistant','你好',125)`);
    const { GET } = await import("../profiles/workspaces/route");
    const list = await (await GET(authedRequest("http://localhost/api/v1/profiles/workspaces", {}, token))).json();
    expect(list.sessions.map((s: { sessionId: string }) => s.sessionId)).toEqual(["orphan", "other"]);
    const restored = await create(token, { line: "personal", requestId: "recovery-request", recoverySessionId: "orphan" });
    expect(restored.session.id).toBe("orphan"); expect(restored.session.createdAt).toBe(100);
    const { POST } = await import("../profiles/route");
    const { setupStatus, ...profile } = restored.profile;
    await POST(authedRequest("http://localhost/api/v1/profiles", { method: "POST", headers: { "content-type": "application/json", "x-gravity-workspace": "session-v1" }, body: JSON.stringify({ profile: { ...profile, name: "咨询号" } }) }, token));
    expect((await pg().query(`SELECT id,content,created_at FROM "tenant_${userId}".chat_messages WHERE session_id='orphan'`)).rows).toEqual([{ id: "old-message", content: "旧的咨询想法", created_at: "123" }]);
    expect((await pg().query(`SELECT profile_id FROM "tenant_${userId}".chat_sessions WHERE id='other'`)).rows[0].profile_id).toBeNull();
    expect((await pg().query(`SELECT data->>'setupStatus' status FROM "tenant_${userId}".profiles WHERE id=$1`, [restored.profile.id])).rows[0].status).toBeNull();
  });

  it("写入中途失败全部回滚，原空间不受影响", async () => {
    const { token, userId } = await seedUser("rollback@example.com"); await grant(userId);
    const first = await create(token, { line: "product", requestId: "workspace-before" });
    await pg().query(`CREATE FUNCTION "tenant_${userId}".reject_greeting() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END $$`);
    await pg().query(`CREATE TRIGGER reject_greeting BEFORE INSERT ON "tenant_${userId}".chat_messages FOR EACH ROW EXECUTE FUNCTION "tenant_${userId}".reject_greeting()`);
    const { POST } = await import("../profiles/workspaces/route");
    await expect(POST(request(token, { line: "personal", requestId: "workspace-failed" }))).rejects.toThrow();
    expect((await pg().query(`SELECT id FROM "tenant_${userId}".profiles WHERE id='prof_workspace-failed'`)).rows).toHaveLength(0);
    expect(await activeSession(token)).toBe(first.session.id);
  });

  it("恢复不能跨账号，错误参数不会改变现有空间", async () => {
    const a = await seedUser("owner-a@example.com"), b = await seedUser("owner-b@example.com"); await grant(a.userId); await grant(b.userId);
    await pg().query(`INSERT INTO "tenant_${a.userId}".chat_sessions(id,title,created_at) VALUES('only-owner-a','从零起一个号',1)`);
    await pg().query(`INSERT INTO "tenant_${a.userId}".chat_messages(id,session_id,role,content,created_at) VALUES('private-message','only-owner-a','user','A 的消息',1)`);
    const { POST } = await import("../profiles/workspaces/route");
    expect((await POST(request(b.token, { line: "personal", requestId: "attempt-recovery", recoverySessionId: "only-owner-a" }))).status).toBe(409);
    expect((await POST(request(a.token, { line: "invalid", requestId: "bad-request" }))).status).toBe(400);
    expect((await POST(new Request("http://localhost/api/v1/profiles/workspaces", { method: "POST" }))).status).toBe(401);
  });

  it("配额不足不清空原空间，同一请求不可改作另一个类型", async () => {
    const { token, userId } = await seedUser("quota@example.com");
    const first = await create(token, { line: "personal", requestId: "workspace-free" });
    const { POST } = await import("../profiles/workspaces/route");
    expect((await POST(request(token, { line: "product", requestId: "workspace-denied" }))).status).toBe(403);
    expect((await POST(request(token, { line: "product", requestId: "workspace-free" }))).status).toBe(409);
    expect(await activeSession(token)).toBe(first.session.id);
    expect((await pg().query(`SELECT id FROM "tenant_${userId}".profiles WHERE id='prof_workspace-denied'`)).rows).toHaveLength(0);
  });
});
