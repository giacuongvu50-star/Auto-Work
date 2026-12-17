import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";
import { POST } from "../publishes/route";
import { POST as confirmDeletion } from "../publishes/[id]/deletion/route";

(isPgAvailable() ? describe : describe.skip)("从浏览器关联已发布作品", () => {
  let user: Awaited<ReturnType<typeof seedUser>>;
  const uid = "a".repeat(24), url = `https://www.xiaohongshu.com/explore/${"b".repeat(24)}`;
  const capture = { taskId: "t", accountId: "a", variantId: "v", profileId: "p", evidence: { requestId: "req", loggedAccountId: uid, sourceAccountId: uid, title: "标题", url } };
  const call = (data: typeof capture & { jobId?: string; replacesRecordId?: string; replacementConfirmed?: boolean; titleConfirmed?: boolean } = capture) => POST(authedRequest("http://localhost/api/v1/publishes", { method: "POST", body: JSON.stringify({ capture: data }) }, user.token));
  beforeAll(setupApiTests); afterAll(teardownApiTests);
  beforeEach(async () => {
    await cleanDb(); user = await seedUser(); await setActiveProfile(user.userId, "p");
    const schema = `tenant_${user.userId}`;
    await pg().query(`INSERT INTO "${schema}".media_accounts (id,profile_id,channel,display_name,profile_url,created_at) VALUES ('a','p','xiaohongshu','账号',$1,1)`, [`https://www.xiaohongshu.com/user/profile/${uid}`]);
    await pg().query(`INSERT INTO "${schema}".plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status,content_id) VALUES ('t','plan','p','2026-09-11','xiaohongshu','image_text','标题','测试','ready','c')`);
    await pg().query(`INSERT INTO "${schema}".contents (id,task_id,profile_id,channel,format,variants,used_asset_ids,created_at) VALUES ('c','t','p','xiaohongshu','image_text',$1::jsonb,'[]',1)`, [JSON.stringify([{ id: "v", title: "标题", body: "正文", hashtags: [] }])]);
  });
  it("并发读取幂等保存一条记录，同时更新任务状态", async () => {
    expect((await Promise.all([call(), call()])).map(r => r.status)).toEqual([200, 200]);
    const records = await pg().query(`SELECT * FROM "tenant_${user.userId}".publish_records`);
    expect(records.rows).toHaveLength(1); expect(records.rows[0].url).toBe(url);
    expect((await pg().query(`SELECT status FROM "tenant_${user.userId}".plan_tasks WHERE id='t'`)).rows[0].status).toBe("published");
  });
  it("手动重发由插件核对新作品后归入原任务，保留旧链接与历史指标", async () => {
    expect((await call()).status).toBe(200);
    const schema = `tenant_${user.userId}`;
    const [old] = (await pg().query(`SELECT id FROM "${schema}".publish_records`)).rows;
    await pg().query(`INSERT INTO "${schema}".metric_entries(id,publish_record_id,profile_id,captured_at,data) VALUES ('m', $1, 'p', 1, '{"views":10}')`, [old.id]);
    const deletionUrl = `http://localhost/api/v1/publishes/${old.id}/deletion`;
    expect((await confirmDeletion(authedRequest(deletionUrl, { method: "POST", body: JSON.stringify({ confirmed: true }) }, user.token), { params: Promise.resolve({ id: old.id }) })).status).toBe(200);
    expect((await call()).status).toBe(409);
    const nextUrl = `https://www.xiaohongshu.com/explore/${"c".repeat(24)}`;
    expect((await call({ ...capture, replacesRecordId: old.id, evidence: { ...capture.evidence, url: nextUrl } })).status).toBe(200);
    const records = (await pg().query(`SELECT id,url,deleted_at,replaces_record_id FROM "${schema}".publish_records`)).rows;
    expect(records).toHaveLength(2);
    expect(records.find(r => r.url === nextUrl)?.replaces_record_id).toBe(old.id);
    expect(records.find(r => r.id === old.id)?.deleted_at).not.toBeNull();
    expect((await pg().query(`SELECT count(*)::int AS n FROM "${schema}".metric_entries WHERE publish_record_id=$1`, [old.id])).rows[0].n).toBe(1);
    expect((await pg().query(`SELECT status FROM "${schema}".plan_tasks WHERE id='t'`)).rows[0].status).toBe("published");
  });
  it("手动补救结束对应插件任务，保留自动提交时间为空", async () => {
    const { POST: publish } = await import("../extension-publish/route");
    const invoke = (body: unknown) => publish(authedRequest("http://localhost/api/v1/extension-publish", { method: "POST", body: JSON.stringify(body) }, user.token));
    const { job } = await (await invoke({ action: "create", taskId: "t", accountId: "a", payload: { variantId: "v", title: "标题", body: "正文", hashtags: [], coverPaths: ["/image.png"] } })).json();
    expect((await call({ ...capture, jobId: job.id })).status).toBe(409);
    await invoke({ action: "event", jobId: job.id, executionId: job.payload.extension.executionId, phase: "needs_action" });
    expect((await call({ ...capture, jobId: job.id })).status).toBe(200);
    const saved = (await pg().query(`SELECT * FROM "tenant_${user.userId}".publish_jobs WHERE id=$1`, [job.id])).rows[0];
    expect(saved.status).toBe("published"); expect(saved.payload.extension.noteUrl).toBe(url);
    expect(saved.payload.extension.submittedAt).toBeUndefined();
    expect(saved.payload.extension.manualRecoveredAt).toBeGreaterThan(0);
  });
  // 真机上撞到的那条:一个任务一次生成 2~3 个方案,用户发的是别的那一版,回来时界面停在
  // 默认的第 1 版。原先按「当前选中的 variantId」取标题去卡,必然 400。核对**已有记录**
  // 时身份改由作品 ID 认定,标题不再参与。
  it("文案改版后,界面停在别的版本上也能核对已登记的作品", async () => {
    await pg().query(`UPDATE "tenant_${user.userId}".contents SET variants=$1::jsonb WHERE id='c'`,
      [JSON.stringify([{ id: "v", title: "标题", body: "正文", hashtags: [] }, { id: "v2", title: "改过的标题", body: "改过的正文", hashtags: [] }])]);
    expect((await call()).status).toBe(200);
    expect((await call({ ...capture, variantId: "v2" })).status).toBe(200);
    // 幂等:还是那一条,没有新增
    expect((await pg().query(`SELECT * FROM "tenant_${user.userId}".publish_records`)).rows).toHaveLength(1);
  });
  it("登记的是**新**作品时,标题仍然要严格对上", async () => {
    await pg().query(`UPDATE "tenant_${user.userId}".contents SET variants=$1::jsonb WHERE id='c'`,
      [JSON.stringify([{ id: "v", title: "标题", body: "正文", hashtags: [] }, { id: "v2", title: "改过的标题", body: "改过的正文", hashtags: [] }])]);
    // 还没有任何已登记作品 → sameNote 不存在 → 走严格比对
    const other = `https://www.xiaohongshu.com/explore/${"c".repeat(24)}`;
    expect((await call({ ...capture, variantId: "v2", evidence: { ...capture.evidence, url: other } })).status).toBe(400);
  });
  it("登记时把当初发的是哪一版文案存下来", async () => {
    expect((await call()).status).toBe(200);
    expect((await pg().query(`SELECT variant_id FROM "tenant_${user.userId}".publish_records`)).rows[0].variant_id).toBe("v");
  });
  it("读取现场确认替换：确认齐全才落库，标记旧记录为已删除并保留指标", async () => {
    expect((await call()).status).toBe(200);
    const schema = `tenant_${user.userId}`;
    const [live] = (await pg().query(`SELECT id FROM "${schema}".publish_records`)).rows;
    await pg().query(`INSERT INTO "${schema}".metric_entries(id,publish_record_id,profile_id,captured_at,data) VALUES ('m',$1,'p',1,'{"views":10}')`, [live.id]);
    const nextUrl = `https://www.xiaohongshu.com/explore/${"c".repeat(24)}`;
    const next = { ...capture, evidence: { ...capture.evidence, url: nextUrl } };
    // 只说「替换」但没确认 → 拒绝
    expect((await call(next)).status).toBe(409);
    // 确认指向的不是当前有效那条 → 拒绝（乐观并发：只许改用户看到的那条）
    expect((await call({ ...next, replacesRecordId: "someone-else", replacementConfirmed: true })).status).toBe(409);
    // 指对了但没带确认 → 拒绝
    expect((await call({ ...next, replacesRecordId: live.id })).status).toBe(409);
    expect((await call({ ...next, replacesRecordId: live.id, replacementConfirmed: true })).status).toBe(200);
    const records = (await pg().query(`SELECT id,url,deleted_at,deletion_confirmed_by,replaces_record_id FROM "${schema}".publish_records`)).rows;
    expect(records).toHaveLength(2);
    expect(records.find(r => r.id === live.id)?.deleted_at).not.toBeNull();
    expect(records.find(r => r.id === live.id)?.deletion_confirmed_by).toBe("user");
    expect(records.find(r => r.url === nextUrl)?.replaces_record_id).toBe(live.id);
    // 旧记录的指标不能被删掉（#339 的保留语义）
    expect((await pg().query(`SELECT count(*)::int AS n FROM "${schema}".metric_entries WHERE publish_record_id=$1`, [live.id])).rows[0].n).toBe(1);
  });

  it("自动发布过、用户删掉原作品后手动重发：读取新作品确认替换即可登记，旧 job 不被冒认", async () => {
    const { POST: publish } = await import("../extension-publish/route");
    const invoke = (body: unknown) => publish(authedRequest("http://localhost/api/v1/extension-publish", { method: "POST", body: JSON.stringify(body) }, user.token));
    const { job } = await (await invoke({ action: "create", taskId: "t", accountId: "a", payload: { variantId: "v", title: "标题", body: "正文", hashtags: [], coverPaths: ["/image.png"] } })).json();
    const exec = job.payload.extension.executionId;
    await invoke({ action: "event", jobId: job.id, executionId: exec, phase: "uploading" });
    await invoke({ action: "event", jobId: job.id, executionId: exec, phase: "submitting" });
    await invoke({ action: "event", jobId: job.id, executionId: exec, phase: "published", noteUrl: url });
    const schema = `tenant_${user.userId}`;
    const [live] = (await pg().query(`SELECT id FROM "${schema}".publish_records`)).rows;
    expect(live.id).toBe(`pub_${job.id}`);

    // 用户在平台删掉它、手动重发了 B，然后在发布助手读取 B。此时那条记录在 Gravity 里
    // 还没被标已删，面板会把旧 job 一起带过来 —— 这正是此前报「发布任务与作品不一致」的形状。
    const nextUrl = `https://www.xiaohongshu.com/explore/${"c".repeat(24)}`;
    const next = { ...capture, jobId: job.id, evidence: { ...capture.evidence, url: nextUrl } };
    expect((await call(next)).status).toBe(409);
    expect((await call({ ...next, replacesRecordId: live.id, replacementConfirmed: true })).status).toBe(200);

    const records = (await pg().query(`SELECT id,url,deleted_at FROM "${schema}".publish_records`)).rows;
    expect(records).toHaveLength(2);
    expect(records.find(r => r.id === live.id)?.deleted_at).not.toBeNull();
    expect(records.find(r => r.url === nextUrl)).toBeTruthy();
    // 旧 job 属于上一轮：不被冒认，仍指向原来那条记录
    expect((await pg().query(`SELECT publish_record_id FROM "${schema}".publish_jobs WHERE id=$1`, [job.id])).rows[0].publish_record_id).toBe(live.id);
  });

  it("标题被手动改过：默认拒绝，用户确认后允许关联", async () => {
    const changed = { ...capture, evidence: { ...capture.evidence, title: "改过的标题" } };
    expect((await call(changed)).status).toBe(400);
    expect((await call({ ...changed, titleConfirmed: true })).status).toBe(200);
    expect((await pg().query(`SELECT url FROM "tenant_${user.userId}".publish_records`)).rows[0].url).toBe(url);
  });

  it("作者或标题不一致拒绝保存", async () => {
    expect((await call({ ...capture, evidence: { ...capture.evidence, sourceAccountId: "c".repeat(24) } })).status).toBe(400);
    expect((await call({ ...capture, evidence: { ...capture.evidence, title: "另一标题" } })).status).toBe(400);
    expect((await pg().query(`SELECT * FROM "tenant_${user.userId}".publish_records`)).rows).toHaveLength(0);
  });
  it("读取期间切换档案或撤销审核，拒绝写入", async () => {
    await setActiveProfile(user.userId, "other");
    expect((await call()).status).toBe(409);
    await setActiveProfile(user.userId, "p");
    await pg().query(`UPDATE "tenant_${user.userId}".plan_tasks SET status='review' WHERE id='t'`);
    expect((await call()).status).toBe(409);
  });
});
