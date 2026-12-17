import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

describe.skipIf(!isPgAvailable())("设备工作空间隔离", () => {
  beforeAll(setupApiTests); afterAll(teardownApiTests); beforeEach(cleanDb);
  it("新建档案只更新当前会话指针，不改旧客户端指针", async () => {
    const { token } = await seedUser();
    const { POST, GET } = await import("../profiles/route");
    const request = (body?: unknown, scoped=true) => authedRequest("http://localhost/api/v1/profiles", { headers: scoped ? {"x-gravity-workspace":"session-v1"} : {}, ...(body ? {method:"POST",body:JSON.stringify(body)} : {}) }, token);
    expect((await POST(request({profile:{id:"new-profile",kind:"product",name:"新产品"}}))).status).toBe(200);
    expect((await (await GET(request())).json()).profile.id).toBe("new-profile");
    expect((await (await GET(request(undefined,false))).json()).profile).toBeNull();
  });
  it("新建重置只清当前会话的四个指针，其他设备和原档案保持不变", async () => {
    const { token, userId } = await seedUser(); await setActiveProfile(userId, "p-old");
    const scope = `session:${createHash("sha256").update(token).digest("hex")}`;
    const keys = ["active_profile_id", "active_session_id", "active_line", "last_page_text"];
    for (const key of keys) await pg().query(`INSERT INTO "tenant_${userId}".tenant_kv(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, [key, key === 'active_profile_id' ? 'p-old' : 'legacy']);
    const request = () => authedRequest("http://localhost/api/v1/workbench/reset", { method: "POST", headers: {"x-gravity-workspace":"session-v1"} }, token);
    const { POST } = await import("../workbench/reset/route");
    expect((await POST(request())).status).toBe(200);
    const { GET } = await import("../profiles/route");
    expect((await (await GET(request())).json()).profile).toBeNull();
    const rows = (await pg().query(`SELECT key,value FROM "tenant_${userId}".tenant_kv`)).rows;
    for (const key of keys) {
      expect(rows.some(r=>r.key===`${scope}:${key}`)).toBe(false);
      expect(rows.some(r=>r.key===key)).toBe(true);
    }
    expect((await pg().query(`SELECT id FROM "tenant_${userId}".profiles WHERE id='p-old'`)).rowCount).toBe(1);
  });
  it("空字符串指针建档后，对话、当前档案和工作台一致；兼容空归属旧会话", async () => {
    const {token,userId}=await seedUser();
    const req=(body?:unknown)=>authedRequest('http://localhost/api/v1/profiles',{method:body?'POST':'GET',headers:{'x-gravity-workspace':'session-v1'},...(body?{body:JSON.stringify(body)}:{})},token);
    const {POST:kv}=await import('../workbench/kv/route');
    await kv(req({key:'active_profile_id',value:''}));
    const {POST:session}=await import('../chat/sessions/route');
    expect((await (await session(req({session:{id:'new-chat',createdAt:100,title:'新建档案'}}))).json()).profileId).toBeNull();
    // 兼容修复前已经写成空字符串的建档对话。
    await pg().query(`UPDATE "tenant_${userId}".chat_sessions SET profile_id='' WHERE id='new-chat'`);
    const {POST:save,GET:profile}=await import('../profiles/route');
    expect((await save(req({profile:{id:'new-profile',kind:'product',name:'新产品',createdAt:100,updatedAt:100}}))).status).toBe(200);
    expect((await (await profile(req())).json()).profile.id).toBe('new-profile');
    const {GET:state}=await import('../workbench/state/route');
    expect((await (await state(req())).json()).profile.id).toBe('new-profile');
    const rows=(await pg().query(`SELECT profile_id FROM "tenant_${userId}".chat_sessions WHERE id='new-chat'`)).rows;
    expect(rows[0].profile_id).toBe('new-profile');
  });
  it("万条素材分页响应有界，同时间戳分页不重不漏，搜索覆盖未加载内容", async () => {
    const { token, userId } = await seedUser(); await setActiveProfile(userId, "p-a");
    await pg().query(`INSERT INTO "tenant_${userId}".assets(id,profile_id,kind,type,title,body,tags,created_at)
      SELECT 'a-'||lpad(n::text,5,'0'),'p-a','real','image','素材'||n,repeat('正文',100),'[]'::jsonb,100 FROM generate_series(1,10000) AS n`);
    const { GET } = await import("../assets/route");
    const read = (query: string) => GET(authedRequest(`http://localhost/api/v1/assets?${query}`, {}, token));
    const full = await (await read("")).text();
    const firstText = await (await read("limit=60")).text(); const first = JSON.parse(firstText);
    expect(first.assets).toHaveLength(60); expect(first.total).toBe(10000);
    const second = await (await read(`limit=60&cursor=${first.nextCursor}`)).json();
    expect(new Set([...first.assets, ...second.assets].map(a => a.id)).size).toBe(120);
    expect(firstText.length).toBeLessThan(full.length / 100);
    expect((await (await read("limit=60&query=素材1")).json()).total).toBeGreaterThan(1);
    expect((await read("limit=201")).status).toBe(400);
    expect((await read("limit=60&cursor=bad")).status).toBe(400);
    console.info("素材分页样本", { rows: 10000, fullBytes: Buffer.byteLength(full), pageBytes: Buffer.byteLength(firstText) });
    await pg().query(`INSERT INTO "tenant_${userId}".contents(id,profile_id,channel,format,variants,used_asset_ids,created_at)
      SELECT 'c-'||n,'p-a','xiaohongshu','note',jsonb_build_array(jsonb_build_object('id','v','title','文案'||n,'body','正文','hashtags','[]'::jsonb)),'[]'::jsonb,100 FROM generate_series(1,3) AS n`);
    const { GET: contentPage } = await import("../contents/route");
    const readContents = (query: string) => contentPage(authedRequest(`http://localhost/api/v1/contents?${query}`, {}, token));
    const c1 = await (await readContents("limit=2")).json();
    const c2 = await (await readContents(`limit=2&cursor=${c1.nextCursor}`)).json();
    expect(c1.total).toBe(3); expect(c1.contents).toHaveLength(2); expect(c2.contents).toHaveLength(1);
    expect(c1.contents[0].revision).toHaveLength(64);
    expect((await (await readContents("limit=2&query=文案1")).json()).contents[0].id).toBe("c-1");
  });
  it("并发保存只有一个成功，缺少版本及跨档案读写被拒绝", async () => {
    const { token, userId } = await seedUser(); await setActiveProfile(userId, "p-a");
    const req = (body?: unknown) => authedRequest("http://localhost/api/v1/contents/c", { headers: { "x-gravity-workspace": "session-v1", "content-type": "application/json" }, ...(body ? { method: "PATCH", body: JSON.stringify(body) } : {}) }, token);
    const variants = [{ id: "v", title: "初稿", body: "正文", hashtags: [] }];
    const { POST } = await import("../contents/route");
    expect((await POST(req({ content: { id: "c", variants } }))).status).toBe(200);
    const { GET, PATCH } = await import("../contents/[contentId]/route");
    const params = { params: Promise.resolve({ contentId: "c" }) };
    const { content } = await (await GET(req(), params)).json();
    const patch = (title: string) => ({ expectedRevision: content.revision, variants: [{ ...variants[0], title }] });
    const results = await Promise.all([PATCH(req(patch("甲")), params), PATCH(req(patch("乙")), params)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await PATCH(req({ variants }), params)).status).toBe(428);
    await pg().query(`INSERT INTO "tenant_${userId}".profiles(id,kind,data,created_at,updated_at) VALUES('p-b','product','{}',1,1)`);
    const { POST: switchProfile } = await import("../profiles/switch/route");
    await switchProfile(req({ profileId: "p-b" }));
    expect((await (await GET(req(), params)).json()).content).toBeNull();
    expect((await PATCH(req(patch("丙")), params)).status).toBe(404);
  });
  it("同账号两个会话交错切换、写素材和读取工作台不会串档案，旧客户端保持兼容", async () => {
    const { token, userId } = await seedUser();
    const other = "workspace-other-token";
    await pg().query("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES($1,$2,now(),now()+interval '1 day')", [createHash("sha256").update(other).digest("hex"), userId]);
    for (const id of ["p-a", "p-b"]) await pg().query(`INSERT INTO "tenant_${userId}".profiles(id,kind,data,created_at,updated_at) VALUES($1,'product','{}',1,1)`, [id]);
    await pg().query(`INSERT INTO "tenant_${userId}".tenant_kv(key,value) VALUES('active_profile_id','p-a')`);
    const request = (path: string, session: string, body?: unknown) => authedRequest(`http://localhost/api/v1/${path}`, { headers: { "x-gravity-workspace": "session-v1", "content-type": "application/json" }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) }, session);
    const { POST: switchProfile } = await import("../profiles/switch/route");
    const { GET: profile } = await import("../profiles/route");
    const { GET: state } = await import("../workbench/state/route");
    const { POST: asset, GET: assets } = await import("../assets/route");
    // 并发初始化，随后只修改 B 会话。
    await Promise.all([profile(request("profiles", token)), profile(request("profiles", other))]);
    expect((await switchProfile(request("profiles/switch", other, { profileId: "p-b" }))).status).toBe(200);
    expect((await (await state(request("workbench/state", token))).json()).profile.id).toBe("p-a");
    expect((await (await state(request("workbench/state", other))).json()).profile.id).toBe("p-b");
    expect((await asset(request("assets", token, { asset: { id: "a-1", title: "A" } }))).status).toBe(200);
    expect((await (await assets(request("assets", other))).json()).assets).toHaveLength(0);
    expect((await (await assets(request("assets", token))).json()).assets).toHaveLength(1);
    expect((await (await profile(authedRequest("http://localhost/api/v1/profiles", {}, token))).json()).profile.id).toBe("p-a");
    expect((await switchProfile(request("profiles/switch", token, { profileId: "foreign" }))).status).toBe(400);
  });
});
