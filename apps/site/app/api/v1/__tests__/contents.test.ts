import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

/**
 * §3 内容审核测试:contents route(/api/v1/contents)—— 生成内容列表 +
 * 保存。per-archive 隔离(taskId 可选过滤)。
 */
const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("contents routes(/api/v1/contents)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("GET /contents", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../contents/route");
      const res = await GET(new Request("http://localhost/api/v1/contents"));
      expect(res.status).toBe(401);
    });

    it("有 token + 档案 → contents 列表", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const { GET } = await import("../contents/route");
      const res = await GET(authedRequest("http://localhost/api/v1/contents", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.contents).toEqual([]);
    });
  });

  describe("POST /contents", () => {
    it("无活跃档案 → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../contents/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/contents", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            content: { id: "c-1", channel: "xiaohongshu", format: "note", variants: [] },
          }),
        }, token),
      );
      expect(res.status).toBe(400);
    });

    it("合法 → 200 + 写表", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const { POST } = await import("../contents/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/contents", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            content: { id: "c-1", channel: "xiaohongshu", format: "note", variants: [] },
          }),
        }, token),
      );
      expect(res.status).toBe(200);
      const rows = await pg().query<{ id: string; profile_id: string }>(
        `SELECT id, profile_id FROM "${`tenant_${userId}`}".contents WHERE id = 'c-1'`,
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].profile_id).toBe("p-1");
    });
  });
  it("创建逐项校验方案，拒绝异常载荷且不落库", async () => {
    const { token, userId } = await seedUser(); await setActiveProfile(userId, "p-1");
    const { POST, GET } = await import("../contents/route");
    const variant = { id:"v", title:"标题", body:"正文", hashtags:[] };
    for (const variants of [[{}], [null], [{...variant,hashtags:[1]}], [{...variant,body:"x".repeat(20001)}], null]) {
      const res = await POST(authedRequest("http://localhost/api/v1/contents", {method:"POST",body:JSON.stringify({content:{id:"bad",variants}})},token));
      expect(res.status).toBe(400);
    }
    const res = await GET(authedRequest("http://localhost/api/v1/contents?limit=60",{},token));
    expect((await res.json()).contents).toEqual([]);
  });
  it("创建保留合法媒体字段；列表与详情兼容旧数据且版本保持一致", async () => {
    const { token, userId } = await seedUser(); await setActiveProfile(userId,"p-1");
    const { POST, GET } = await import("../contents/route");
    const detail = await import("../contents/[contentId]/route");
    const variants = [{id:"v",title:"标题",body:"正文",hashtags:["话题"],mediaKind:"images",materialImages:{body:"正文",assetIds:["a"]},unknown:"丢弃"}];
    const res = await POST(authedRequest("http://localhost/api/v1/contents",{method:"POST",body:JSON.stringify({content:{id:"c",variants}})},token));
    expect(res.status).toBe(200);
    const listed = await (await GET(authedRequest("http://localhost/api/v1/contents",{},token))).json();
    expect(listed.contents[0].variants[0]).toMatchObject({materialImages:{body:"正文",assetIds:["a"]}});
    expect(listed.contents[0].variants[0]).not.toHaveProperty("unknown");
    await pg().query(`UPDATE "tenant_${userId}".contents SET variants = $1 WHERE id = 'c'`, [JSON.stringify([{},null,{title:"旧标题",body:"旧正文",hashtags:null}])]);
    const page = await (await GET(authedRequest("http://localhost/api/v1/contents?limit=60",{},token))).json();
    const single = await (await detail.GET(authedRequest("http://localhost/api/v1/contents/c",{},token),{params:Promise.resolve({contentId:"c"})})).json();
    expect(single.content.revision).toBe(page.contents[0].revision);
    expect(single.content.variants[2]).toMatchObject({title:"旧标题",body:"旧正文",hashtags:[]});
    const saved = await detail.PATCH(authedRequest("http://localhost/api/v1/contents/c",{method:"PATCH",body:JSON.stringify({expectedRevision:single.content.revision,variants})},token),{params:Promise.resolve({contentId:"c"})});
    expect(saved.status).toBe(200);
  });

  it("拒绝异常合规报告；旧报告读回为未检查",async()=>{
    const {token,userId}=await seedUser();await setActiveProfile(userId,"p-a");
    const {POST,GET}=await import("../contents/route");
    for(const compliance of [{},{passed:true,issues:{}},{passed:true,issues:[{kind:"banned_word",detail:{}}]}]) {
      const res=await POST(authedRequest("http://localhost/api/v1/contents",{method:"POST",body:JSON.stringify({content:{id:"bad",variants:[],compliance}})},token));expect(res.status).toBe(400);
    }
    const report={passed:false,issues:[{kind:"banned_word",detail:"检查说明",term:"词",suggestion:"建议"}]};
    expect((await POST(authedRequest("http://localhost/api/v1/contents",{method:"POST",body:JSON.stringify({content:{id:"c",variants:[],compliance:report}})},token))).status).toBe(200);
    const result=await(await GET(authedRequest("http://localhost/api/v1/contents",{},token))).json();expect(result.contents[0].compliance).toEqual(report);
    await pg().query(`UPDATE "tenant_${userId}".contents SET compliance = '{}'::jsonb WHERE id='c'`);
    const detail=await import("../contents/[contentId]/route");
    const single=await(await detail.GET(authedRequest("http://localhost/api/v1/contents/c",{},token),{params:Promise.resolve({contentId:"c"})})).json();expect(single.content.compliance).toBeNull();
    const page=await(await GET(authedRequest("http://localhost/api/v1/contents?limit=60",{},token))).json();expect(page.contents[0].compliance).toBeNull();
  });

});
