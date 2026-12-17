import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

/**
 * §3 测试:publish-jobs route(/api/v1/publish-jobs)—— 发布任务队列。
 */
const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("publish-jobs routes(/api/v1/publish-jobs)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("GET /publish-jobs", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../publish-jobs/route");
      const res = await GET(new Request("http://localhost/api/v1/publish-jobs"));
      expect(res.status).toBe(401);
    });

    it("有 token + 档案 → jobs 列表(可空)", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const { GET } = await import("../publish-jobs/route");
      const res = await GET(authedRequest("http://localhost/api/v1/publish-jobs", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.jobs).toEqual([]);
    });

    /**
     * 2026-09-24:job 自己只有 `publishRecordId`,拿作品链接得再查一次记录 —— 渲染层原先
     * 只能靠**本次会话**收到的事件临时拼,刷新即丢(历史成功行没有「查看作品」)。
     * 台账要靠这个 join 出来的 `record` 显示链接、以及判断这条记录还在不在。
     */
    it("带发布记录的 job 返回记录摘要(含已删除标记)", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const schema = `tenant_${userId}`;
      const url = "https://zhuanlan.zhihu.com/p/2086108662800578313";
      await pg().query(
        `INSERT INTO "${schema}".publish_records (id,task_id,profile_id,channel,url,published_at) VALUES ('rec-1','t-1','p-1','zhihu','${url}',1)`,
      );
      await pg().query(
        `INSERT INTO "${schema}".publish_jobs (id,task_id,profile_id,account_id,channel,status,scheduled_at,publish_record_id,payload,created_at) VALUES ('job-1','t-1','p-1','a-1','zhihu','published',1,'rec-1','{}'::jsonb,1)`,
      );
      const { GET } = await import("../publish-jobs/route");
      const body = await (await GET(authedRequest("http://localhost/api/v1/publish-jobs", {}, token))).json();
      expect(body.jobs).toHaveLength(1);
      expect(body.jobs[0]).toMatchObject({ id: "job-1", record: { url, deletedAt: null } });
    });

    it("还没发出去的 job 不带 record —— 别把空值编成一条假记录", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const schema = `tenant_${userId}`;
      await pg().query(
        `INSERT INTO "${schema}".publish_jobs (id,task_id,profile_id,account_id,channel,status,scheduled_at,payload,created_at) VALUES ('job-2','t-1','p-1','a-1','zhihu','queued',1,'{}'::jsonb,1)`,
      );
      const { GET } = await import("../publish-jobs/route");
      const body = await (await GET(authedRequest("http://localhost/api/v1/publish-jobs", {}, token))).json();
      expect(body.jobs[0].record).toBeUndefined();
    });
  });

  describe('修改和取消排期',()=>{
    async function fixture(){
      const user=await seedUser();await setActiveProfile(user.userId,'p-1');
      const schema=`tenant_${user.userId}`;
      await pg().query(`INSERT INTO "${schema}".publish_jobs (id,task_id,profile_id,account_id,channel,status,scheduled_at,payload,created_at) VALUES ('scheduled','t','p-1','a','zhihu','queued',1,'{}'::jsonb,1)`);
      const {PATCH}=await import('../publish-jobs/[id]/route');
      const change=(at:number|null)=>PATCH(authedRequest('http://localhost/api/v1/publish-jobs/scheduled',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({schedule:{at}})},user.token),{params:Promise.resolve({id:'scheduled'})});
      return {schema,change};
    }
    it('持久化未来时间，取消只移除队列记录',async()=>{
      const {schema,change}=await fixture();const at=Date.now()+3600000;
      const result=await change(at);expect(result.status).toBe(200);expect(await result.json()).toMatchObject({scheduleUpdated:true});
      expect(Number((await pg().query(`SELECT scheduled_at FROM "${schema}".publish_jobs WHERE id='scheduled'`)).rows[0].scheduled_at)).toBe(at);
      expect((await change(null)).status).toBe(200);
      expect((await pg().query(`SELECT id FROM "${schema}".publish_jobs WHERE id='scheduled'`)).rows).toHaveLength(0);
    });
    it('拒绝过去时间和已开始的任务',async()=>{
      const {schema,change}=await fixture();expect((await change(1)).status).toBe(409);
      await pg().query(`UPDATE "${schema}".publish_jobs SET status='uploading',started_at=1 WHERE id='scheduled'`);
      expect((await change(Date.now()+3600000)).status).toBe(409);expect((await change(null)).status).toBe(409);
    });
  });

  describe("POST /publish-jobs", () => {
    it('插件排期在入队时拒绝超长标题，合法内容仍可排期',async()=>{
      const {token,userId}=await seedUser();await setActiveProfile(userId,'p-1');const schema=`tenant_${userId}`;
      await pg().query(`INSERT INTO "${schema}".plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('t','plan','p-1','2026-10-19','xiaohongshu','note','作品','推广','review')`);
      await pg().query(`INSERT INTO "${schema}".media_accounts (id,profile_id,channel,display_name,created_at) VALUES ('a','p-1','xiaohongshu','账号',1)`);
      const {POST}=await import('../publish-jobs/route');
      const send=(title:string)=>POST(authedRequest('http://localhost/api/v1/publish-jobs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({taskId:'t',accountId:'a',scheduledAt:Date.now()+3600000,payload:{dispatch:'extension',variantId:'v',title,body:'正文',hashtags:[],coverPaths:['/image.png']}})},token));
      const bad=await send('字'.repeat(21));expect(bad.status).toBe(400);expect(JSON.stringify(await bad.json())).toContain('标题共21字');
      expect((await pg().query(`SELECT id FROM "${schema}".publish_jobs`)).rows).toHaveLength(0);
      expect((await send('计划书生成方案和PPT')).status).toBe(200);
    });

    it("无活跃档案 → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../publish-jobs/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/publish-jobs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            job: { id: "j-1", taskId: "t-1", accountId: "acc-1", channel: "xiaohongshu", scheduledAt: 0 },
          }),
        }, token),
      );
      expect(res.status).toBe(400);
    });
  });

  describe('适配器人工核对',()=>{
    const url='https://www.xiaohongshu.com/explore/675000000000000000000001';
    async function fixture(){
      const user=await seedUser();await setActiveProfile(user.userId,'p-1');const schema=`tenant_${user.userId}`;
      await pg().query(`INSERT INTO "${schema}".plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('t','plan','p-1','2026-10-14','xiaohongshu','note','作品','推广','review')`);
      await pg().query(`INSERT INTO "${schema}".publish_jobs (id,task_id,profile_id,account_id,channel,status,scheduled_at,payload,created_at) VALUES ('j','t','p-1','a','xiaohongshu','waiting_user_action',1,'{"title":"作品","variantId":"v","body":"正文","hashtags":[],"coverPaths":[]}'::jsonb,1)`);
      const {PATCH}=await import('../publish-jobs/[id]/route');
      return {...user,schema,patch:(body:unknown)=>PATCH(authedRequest('http://localhost/api/v1/publish-jobs/j',{method:'PATCH',body:JSON.stringify(body)},user.token),{params:Promise.resolve({id:'j'})})};
    }
    it('通用状态更新不能绕过核对，缺少确认不重新排队',async()=>{
      const {patch}=await fixture();
      expect((await patch({status:'queued'})).status).toBe(409);
      expect((await patch({status:'failed_retry'})).status).toBe(409);
      expect((await patch({recovery:{outcome:'not_published'}})).status).toBe(409);
      expect((await patch({recovery:{outcome:'not_published',confirmed:true}})).status).toBe(200);
    });
    it('已发布补录原子更新计划和任务，并发重试只保留一条记录',async()=>{
      const {patch,schema}=await fixture();const body={recovery:{outcome:'published',confirmed:true,url}};
      const results=await Promise.all([patch(body),patch(body)]);expect(results.map(r=>r.status)).toEqual([200,200]);
      const records=await pg().query(`SELECT * FROM "${schema}".publish_records`);expect(records.rows).toHaveLength(1);expect(records.rows[0].account_id).toBe('a');
      expect((await pg().query(`SELECT status FROM "${schema}".plan_tasks WHERE id='t'`)).rows[0].status).toBe('published');
      const row=(await pg().query(`SELECT * FROM "${schema}".publish_jobs WHERE id='j'`)).rows[0];expect(row.status).toBe('published');expect(row.publish_record_id).toBe(records.rows[0].id);
      expect((await patch({recovery:{outcome:'published',confirmed:true,url:url+'?xsec_token=new'}})).status).toBe(200);
      expect((await patch({recovery:{outcome:'not_published',confirmed:true}})).status).toBe(409);
    });
    it('错误渠道链接与跨工作空间恢复被拒绝',async()=>{
      const {patch,userId}=await fixture();
      expect((await patch({recovery:{outcome:'published',confirmed:true,url:'https://example.com/post'}})).status).toBe(409);
      await setActiveProfile(userId,'other');expect((await patch({recovery:{outcome:'not_published',confirmed:true}})).status).toBe(404);
    });
    it('台账已存在时不能声明未发布，补录复用已保存记录',async()=>{
      const {patch,schema}=await fixture();
      await pg().query(`INSERT INTO "${schema}".publish_records (id,task_id,profile_id,account_id,channel,url,published_at) VALUES ('saved','t','p-1','a','xiaohongshu',$1,1)`,[url]);
      expect((await patch({recovery:{outcome:'not_published',confirmed:true}})).status).toBe(409);
      expect((await patch({recovery:{outcome:'published',confirmed:true,url}})).status).toBe(200);
      expect((await pg().query(`SELECT publish_record_id FROM "${schema}".publish_jobs WHERE id='j'`)).rows[0].publish_record_id).toBe('saved');
    });
  });
});
