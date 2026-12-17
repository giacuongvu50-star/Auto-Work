import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

/**
 * §3 内容审核测试(PR #226 续):assets route(/api/v1/assets)—— 素材列表 +
 * 新增元数据。元数据上云(技术方案 §3.9);文件本体留客户端本地(§3.10)。
 *
 * 关键不变量:
- GET:按活跃档案隔离 + 含共享素材(profile_id=null)
- POST:body.shared=true 允许无档案写共享素材;否则必须有 activeProfileId
- 401:无 token 兜底
 */
const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("assets routes(/api/v1/assets)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("GET /assets", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../assets/route");
      const res = await GET(new Request("http://localhost/api/v1/assets"));
      expect(res.status).toBe(401);
    });

    it("有 token + 档案 → assets 列表(可空)", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const { GET } = await import("../assets/route");
      const res = await GET(authedRequest("http://localhost/api/v1/assets", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.assets).toEqual([]);
    });

    it("有 token 但无活跃档案 → assets:[]", async () => {
      const { token } = await seedUser();
      const { GET } = await import("../assets/route");
      const res = await GET(authedRequest("http://localhost/api/v1/assets", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.assets).toEqual([]);
    });
  });

  describe("POST /assets", () => {
    it("未登录 → 401", async () => {
      const { POST } = await import("../assets/route");
      const res = await POST(
        new Request("http://localhost/api/v1/assets", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ asset: { id: "a-1", title: "标题" } }),
        }),
      );
      expect(res.status).toBe(401);
    });

    it("缺 id/title → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../assets/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/assets", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ asset: { title: "没 id" } }),
        }, token),
      );
      expect(res.status).toBe(400);
    });
  });
  it("拒绝异常标签与来源，旧标签读回为安全数组",async()=>{
    const {token,userId}=await seedUser();await setActiveProfile(userId,"p-a");
    const {POST,GET}=await import("../assets/route");
    const send=(asset:unknown)=>POST(authedRequest("http://localhost/api/v1/assets",{method:"POST",body:JSON.stringify({asset})},token));
    for(const patch of [{tags:{}},{tags:[1]},{kind:"oops"},{type:"oops"},{body:{}},{source:"oops"},{source:"reference",sourceMeta:{}}]) {
      expect((await send({id:"bad",title:"坏数据",...patch})).status).toBe(400);
    }
    expect((await send({id:"legacy",title:"旧记录"})).status).toBe(200);
    await pg().query(`UPDATE "tenant_${userId}".assets SET tags = $1 WHERE id='legacy'`,[JSON.stringify({bad:true})]);
    for(const suffix of ["","?limit=60"]) {
      const data=await(await GET(authedRequest("http://localhost/api/v1/assets"+suffix,{},token))).json();
      expect(data.assets[0].tags).toEqual([]);
    }
  });
  it("来源字段完整保存；重复、跨空间冲突与回收站有明确结果",async()=>{
    const {token,userId}=await seedUser();await setActiveProfile(userId,"p-a");
    const {POST,GET}=await import("../assets/route");
    const meta={platformNoteId:"a".repeat(24),platformUrl:"https://www.xiaohongshu.com/explore/"+"a".repeat(24),authorName:"作者",collectedAt:123,thumbnailUrl:"https://example.com/cover.jpg",stats:{likes:5}};
    const send=(id:string)=>POST(authedRequest("http://localhost/api/v1/assets",{method:"POST",body:JSON.stringify({asset:{id,title:"参考",kind:"real",type:"video",source:"reference",sourceMeta:meta}})},token));
    expect(await(await send("ref-a")).json()).toMatchObject({ok:true,inserted:true});
    expect(await(await send("ref-a")).json()).toMatchObject({ok:true,inserted:false});
    const data=await(await GET(authedRequest("http://localhost/api/v1/assets",{},token))).json();
    expect(data.assets[0]).toMatchObject({source:"reference",sourceMeta:meta,profileId:"p-a",filePath:null});
    await setActiveProfile(userId,"p-b");expect((await send("ref-a")).status).toBe(409);
    expect(await(await send("ref-b")).json()).toMatchObject({inserted:true});
    await pg().query(`UPDATE "tenant_${userId}".assets SET deleted_at=123 WHERE id='ref-b'`);
    expect((await send("ref-b")).status).toBe(409);
  });
  it("并发重复请求仅一次新增",async()=>{
    const {token,userId}=await seedUser();await setActiveProfile(userId,"p-a");
    const {POST}=await import("../assets/route");
    const responses=await Promise.all([1,2].map(()=>POST(authedRequest("http://localhost/api/v1/assets",{method:"POST",body:JSON.stringify({asset:{id:"same",title:"并发"}})},token))));
    const values=await Promise.all(responses.map(r=>r.json()));
    expect(values.filter(v=>v.inserted)).toHaveLength(1);
  });

});
