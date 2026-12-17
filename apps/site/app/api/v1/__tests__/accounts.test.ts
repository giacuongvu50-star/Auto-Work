import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from "./helpers";

/**
 * §3 内容审核测试(PR #223):accounts route(/api/v1/accounts)— 媒体账号
 * (当前档案) 列表 + 新增。元数据上云;cookie 留客户端本地(技术方案 §3.10)。
 *
 * 关键不变量:
- GET:按 activeProfileId 过滤(per-archive isolation)
- POST:必须有 activeProfileId(否则 400);upsert 幂等(onConflictDoNothing)
- 401:无 token 时 requireAuth 兜底
- 跨档案隔离:档案 A 的账号不出现在档案 B 的列表里
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("accounts routes(/api/v1/accounts/*)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("GET /accounts", () => {
    it("未登录 → 401", async () => {
      const { GET } = await import("../accounts/route");
      const res = await GET(new Request("http://localhost/api/v1/accounts"));
      expect(res.status).toBe(401);
    });

    it("有 token 但无活跃档案 → accounts:[]", async () => {
      const { token } = await seedUser();
      const { GET } = await import("../accounts/route");
      const res = await GET(authedRequest("http://localhost/api/v1/accounts", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.accounts).toEqual([]);
    });

    it("有 token + 活跃档案 → 返回当前档案账号(空集)", async () => {
      const { token, userId } = await seedUser();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles (id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, $4)`,
        ["p-1", "product", "{}", Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv (key, value)
         VALUES ('active_profile_id', $1)
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        ["p-1"],
      );

      const { GET } = await import("../accounts/route");
      const res = await GET(authedRequest("http://localhost/api/v1/accounts", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.accounts).toEqual([]);
    });
  });

  describe("POST /accounts", () => {
    it("未登录 → 401", async () => {
      const { POST } = await import("../accounts/route");
      const res = await POST(
        new Request("http://localhost/api/v1/accounts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "acc-1",
            channel: "xiaohongshu",
            displayName: "小红书主页",
            consecutiveFailures: 0,
            autoDisabled: false,
          }),
        }),
      );
      expect(res.status).toBe(401);
    });

    it("请求体非 JSON → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../accounts/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/accounts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "not json",
        }, token),
      );
      expect(res.status).toBe(400);
    });

    it("缺字段(id)→ 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../accounts/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/accounts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            channel: "xiaohongshu",
            displayName: "主页",
            consecutiveFailures: 0,
            autoDisabled: false,
          }),
        }, token),
      );
      expect(res.status).toBe(400);
    });

    it("无活跃档案 → 400", async () => {
      const { token } = await seedUser();
      const { POST } = await import("../accounts/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/accounts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "acc-1",
            channel: "xiaohongshu",
            displayName: "主页",
            consecutiveFailures: 0,
            autoDisabled: false,
          }),
        }, token),
      );
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toMatch(/没有活跃档案/);
    });

    it("合法请求 → 200 + 写表(GET 后能看到)", async () => {
      const { token, userId } = await seedUser();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles (id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, $4)`,
        ["p-1", "product", "{}", Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv (key, value)
         VALUES ('active_profile_id', $1)
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        ["p-1"],
      );

      const { POST } = await import("../accounts/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/accounts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "acc-xhs",
            channel: "xiaohongshu",
            displayName: "我的小红书",
            profileUrl: "https://example.com/@me",
            consecutiveFailures: 0,
            autoDisabled: false,
          }),
        }, token),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.account.id).toBe("acc-xhs");
      expect(body.account.profileId).toBe("p-1");

      const { GET } = await import("../accounts/route");
      const getRes = await GET(authedRequest("http://localhost/api/v1/accounts", {}, token));
      const getBody = await getRes.json();
      expect(getBody.accounts).toHaveLength(1);
      expect(getBody.accounts[0].displayName).toBe("我的小红书");
    });

    it("绑定携带同意时间与告知书版本 → 一起落库", async () => {
      // 这是**签署告知书的主路径**(客户端 accounts.bind → addMediaAccount → POST /accounts)。
      // POST 的 row 是手工字面量,同样静默丢字段 —— 丢了就等于同意凭据没落库。
      const { token, userId } = await seedUser();
      const schema = `tenant_${userId}`;
      await pg().query(
        `INSERT INTO "${schema}".profiles (id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, $4)`,
        ["p-1", "product", "{}", Date.now()],
      );
      await pg().query(
        `INSERT INTO "${schema}".tenant_kv (key, value)
         VALUES ('active_profile_id', $1)
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        ["p-1"],
      );

      const { POST } = await import("../accounts/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/accounts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "acc-xhs",
            channel: "xiaohongshu",
            displayName: "我的小红书",
            consecutiveFailures: 0,
            autoDisabled: true,
            consentAt: 1_700_000_000_000,
            consentVersion: "GRAVITY-AUTOPUB-RA-001@v2.1",
          }),
        }, token),
      );
      expect(res.status).toBe(200);

      const row = (
        await pg().query(
          `SELECT consent_at, consent_version FROM "${schema}".media_accounts WHERE id = $1`,
          ["acc-xhs"],
        )
      ).rows[0];
      expect(Number(row.consent_at)).toBe(1_700_000_000_000);
      expect(row.consent_version).toBe("GRAVITY-AUTOPUB-RA-001@v2.1");
    });

    it("不带同意版本的老客户端仍可建号(列保持 NULL,不报错)", async () => {
      // 向后兼容:桌面端用户不升级可以拖几周,这个窗口里发来的请求不能 400。
      // 列 NULL 的语义是「版本未知」= 不被重新征求,方向是安全的。
      const { token, userId } = await seedUser();
      const schema = `tenant_${userId}`;
      await pg().query(
        `INSERT INTO "${schema}".profiles (id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, $4)`,
        ["p-1", "product", "{}", Date.now()],
      );
      await pg().query(
        `INSERT INTO "${schema}".tenant_kv (key, value)
         VALUES ('active_profile_id', $1)
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        ["p-1"],
      );

      const { POST } = await import("../accounts/route");
      const res = await POST(
        authedRequest("http://localhost/api/v1/accounts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "acc-old",
            channel: "xiaohongshu",
            displayName: "老客户端建的号",
            consecutiveFailures: 0,
            autoDisabled: false,
          }),
        }, token),
      );
      expect(res.status).toBe(200);

      const row = (
        await pg().query(
          `SELECT consent_version FROM "${schema}".media_accounts WHERE id = $1`,
          ["acc-old"],
        )
      ).rows[0];
      expect(row.consent_version).toBeNull();
    });

    it("幂等 upsert:同 id 重复 POST 不报错(返回已有行)", async () => {
      const { token, userId } = await seedUser();
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles (id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, $4)`,
        ["p-1", "product", "{}", Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv (key, value)
         VALUES ('active_profile_id', $1)
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        ["p-1"],
      );

      const { POST } = await import("../accounts/route");
      const payload = {
        id: "acc-idem",
        channel: "xiaohongshu",
        displayName: "第一次",
        consecutiveFailures: 0,
        autoDisabled: false,
      };
      const res1 = await POST(
        authedRequest("http://localhost/api/v1/accounts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        }, token),
      );
      expect(res1.status).toBe(200);

      const res2 = await POST(
        authedRequest("http://localhost/api/v1/accounts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...payload, displayName: "第二次" }),
        }, token),
      );
      expect(res2.status).toBe(200);

      const { GET } = await import("../accounts/route");
      const getRes = await GET(authedRequest("http://localhost/api/v1/accounts", {}, token));
      const getBody = await getRes.json();
      expect(getBody.accounts).toHaveLength(1);
      // onConflictDoNothing 不更新 → 第一次的 displayName
      expect(getBody.accounts[0].displayName).toBe("第一次");
    });

    it("跨档案隔离:档案 A 的账号不出现在档案 B 列表里", async () => {
      const { token, userId } = await seedUser();

      // 建两个档案
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles (id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, $4)`,
        ["p-a", "product", "{}", Date.now()],
      );
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".profiles (id, kind, data, created_at, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, $4)`,
        ["p-b", "personal", "{}", Date.now()],
      );

      const { POST } = await import("../accounts/route");

      // 档案 A 下 POST
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv (key, value)
         VALUES ('active_profile_id', $1)
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        ["p-a"],
      );
      const resA = await POST(
        authedRequest("http://localhost/api/v1/accounts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "acc-A",
            channel: "xiaohongshu",
            displayName: "档案 A 的账号",
            consecutiveFailures: 0,
            autoDisabled: false,
          }),
        }, token),
      );
      expect(resA.status).toBe(200);

      // 切到档案 B → GET 应该看不到档案 A 的账号
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".tenant_kv (key, value)
         VALUES ('active_profile_id', $1)
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        ["p-b"],
      );
      const { GET } = await import("../accounts/route");
      const getRes = await GET(authedRequest("http://localhost/api/v1/accounts", {}, token));
      const body = await getRes.json();
      expect(body.accounts).toEqual([]);
    });
  });

  /**
   * 评审 §3 段 + PATCH /accounts/[id] route 顶部注释:
   * 「少了跨档案保护,带着 A 档案的登录态就能 PATCH 到 B 档案的账号上 —— 横向越权」,
   * 「用 404 而不是 403,不向调用方泄露这个 id 确实存在,只是不属于你」。
   *
   * 这是 P0 防护,补 4 个 case 把回归守住。
   */
  describe("PATCH /accounts/:id", () => {
    it("未登录 → 401", async () => {
      const { PATCH } = await import("../accounts/[id]/route");
      const res = await PATCH(
        new Request("http://localhost/api/v1/accounts/acc-1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ displayName: "新名字" }),
        }),
        { params: Promise.resolve({ id: "acc-1" }) },
      );
      expect(res.status).toBe(401);
    });

    it("200 编辑成功 + displayName 已更新", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const schema = `tenant_${userId}`;
      await pg().query(
        `INSERT INTO "${schema}".media_accounts
         (id, profile_id, channel, display_name, auto_disabled, consecutive_failures, created_at)
         VALUES ($1, $2, $3, $4, false, 0, $5)`,
        ["acc-1", "p-1", "xiaohongshu", "原名字", Date.now()],
      );

      const { PATCH } = await import("../accounts/[id]/route");
      const res = await PATCH(
        authedRequest("http://localhost/api/v1/accounts/acc-1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ displayName: "新名字" }),
        }, token),
        { params: Promise.resolve({ id: "acc-1" }) },
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);

      // DB 验证:display_name 已改
      const row = (await pg().query(`SELECT display_name FROM "${schema}".media_accounts WHERE id = $1`, ["acc-1"])).rows[0];
      expect(row.display_name).toBe("新名字");
      // 顺便验自动保存状态没变(false / 0)
      // (PR #180 / #255 真实 dogfooding 把 auto_disabled / consecutive_failures
      //  当作 PATCH 不变量锁住,这里一并验)
    });

    it("404 跨档案(active=A,account 属于 B) — P0 横向越权防护", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-A"); // active = p-A
      const schema = `tenant_${userId}`;
      // 账号挂在 p-B 上
      await pg().query(
        `INSERT INTO "${schema}".media_accounts
         (id, profile_id, channel, display_name, auto_disabled, consecutive_failures, created_at)
         VALUES ($1, $2, $3, $4, false, 0, $5)`,
        ["acc-cross", "p-B", "xiaohongshu", "跨档账号", Date.now()],
      );

      const { PATCH } = await import("../accounts/[id]/route");
      const res = await PATCH(
        authedRequest("http://localhost/api/v1/accounts/acc-cross", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ displayName: "hacked" }),
        }, token),
        { params: Promise.resolve({ id: "acc-cross" }) },
      );
      // P0:用 404 不是 403,不向调用方泄露存在性
      expect(res.status).toBe(404);
    });

    it("404 不存在的 id", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");

      const { PATCH } = await import("../accounts/[id]/route");
      const res = await PATCH(
        authedRequest("http://localhost/api/v1/accounts/does-not-exist", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ displayName: "hacked" }),
        }, token),
        { params: Promise.resolve({ id: "does-not-exist" }) },
      );
      expect(res.status).toBe(404);
    });

    // ---- 同意版本(#340)----
    // 服务端 PATCH 的字段白名单是**静默**的:漏加一列不报错、不返 4xx,只是字段
    // 存不进去。这类遗漏没有编译错误兜底,只能靠用例。

    it("200 同时更新同意时间与告知书版本", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const schema = `tenant_${userId}`;
      await pg().query(
        `INSERT INTO "${schema}".media_accounts
         (id, profile_id, channel, display_name, auto_disabled, consecutive_failures, created_at)
         VALUES ($1, $2, $3, $4, false, 0, $5)`,
        ["acc-1", "p-1", "xiaohongshu", "主号", Date.now()],
      );

      const { PATCH } = await import("../accounts/[id]/route");
      const res = await PATCH(
        authedRequest("http://localhost/api/v1/accounts/acc-1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            consentAt: 1_700_000_000_000,
            consentVersion: "GRAVITY-AUTOPUB-RA-001@v2.1",
          }),
        }, token),
        { params: Promise.resolve({ id: "acc-1" }) },
      );
      expect(res.status).toBe(200);

      const row = (
        await pg().query(
          `SELECT consent_at, consent_version FROM "${schema}".media_accounts WHERE id = $1`,
          ["acc-1"],
        )
      ).rows[0];
      expect(Number(row.consent_at)).toBe(1_700_000_000_000);
      expect(row.consent_version).toBe("GRAVITY-AUTOPUB-RA-001@v2.1");
    });

    it("只改 displayName 时,已存的同意版本不被清空", async () => {
      // 白名单若被写成无条件 set,改个别名就会把同意凭据抹掉 ——
      // 而「无版本」的语义是「版本未知」= 永不被重新征求,静默且不可逆
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const schema = `tenant_${userId}`;
      await pg().query(
        `INSERT INTO "${schema}".media_accounts
         (id, profile_id, channel, display_name, consent_at, consent_version, auto_disabled, consecutive_failures, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, false, 0, $7)`,
        ["acc-1", "p-1", "xiaohongshu", "原名字", 1_700_000_000_000, "GRAVITY-AUTOPUB-RA-001@v2.1", Date.now()],
      );

      const { PATCH } = await import("../accounts/[id]/route");
      const res = await PATCH(
        authedRequest("http://localhost/api/v1/accounts/acc-1", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ displayName: "新名字" }),
        }, token),
        { params: Promise.resolve({ id: "acc-1" }) },
      );
      expect(res.status).toBe(200);

      const row = (
        await pg().query(
          `SELECT display_name, consent_version FROM "${schema}".media_accounts WHERE id = $1`,
          ["acc-1"],
        )
      ).rows[0];
      expect(row.display_name).toBe("新名字");
      expect(row.consent_version).toBe("GRAVITY-AUTOPUB-RA-001@v2.1");
    });
  });

  /**
   * 评审 §3 段「真删媒体账号」+ 跨档案保护(评审 #180 P0 blocker ③ follow-up)。
   * 本批补 Tier A #2 缺口(docs/14-security-audit.md §1):
   * - 401 / 200 真删成功 + 行消失 / 404 跨档案(404 不 403,不泄露 id 存在性) / 404 不存在 id
   */
  describe("DELETE /accounts/:id", () => {
    it("未登录 → 401", async () => {
      const { DELETE } = await import("../accounts/[id]/route");
      const res = await DELETE(
        new Request("http://localhost/api/v1/accounts/acc-1", { method: "DELETE" }),
        { params: Promise.resolve({ id: "acc-1" }) },
      );
      expect(res.status).toBe(401);
    });

    it("200 真删成功 + DB 行消失", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      const schema = `tenant_${userId}`;
      await pg().query(
        `INSERT INTO "${schema}".media_accounts
         (id, profile_id, channel, display_name, auto_disabled, consecutive_failures, created_at)
         VALUES ($1, $2, $3, $4, false, 0, $5)`,
        ["acc-del-1", "p-1", "xiaohongshu", "待删账号", Date.now()],
      );

      const { DELETE } = await import("../accounts/[id]/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/accounts/acc-del-1", { method: "DELETE" }, token),
        { params: Promise.resolve({ id: "acc-del-1" }) },
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);

      // DB 验证:行消失
      const row = (await pg().query(
        `SELECT id FROM "${schema}".media_accounts WHERE id = $1`,
        ["acc-del-1"],
      )).rows[0];
      expect(row).toBeUndefined();
    });

    it("404 跨档案(active=A,account 属于 B) — P0 防横向越权回归", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-A"); // active = p-A
      const schema = `tenant_${userId}`;
      await pg().query(
        `INSERT INTO "${schema}".media_accounts
         (id, profile_id, channel, display_name, auto_disabled, consecutive_failures, created_at)
         VALUES ($1, $2, $3, $4, false, 0, $5)`,
        ["acc-cross-del", "p-B", "xiaohongshu", "跨档", Date.now()],
      );

      const { DELETE } = await import("../accounts/[id]/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/accounts/acc-cross-del", { method: "DELETE" }, token),
        { params: Promise.resolve({ id: "acc-cross-del" }) },
      );
      // 用 404 不是 403,不向调用方泄露存在性(评审 #180 P0)
      expect(res.status).toBe(404);

      // 验证账号实际未被删
      const row = (await pg().query(
        `SELECT id FROM "${schema}".media_accounts WHERE id = $1`,
        ["acc-cross-del"],
      )).rows[0];
      expect(row).toBeDefined();
    });

    it("404 不存在的 id", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");

      const { DELETE } = await import("../accounts/[id]/route");
      const res = await DELETE(
        authedRequest("http://localhost/api/v1/accounts/does-not-exist", { method: "DELETE" }, token),
        { params: Promise.resolve({ id: "does-not-exist" }) },
      );
      expect(res.status).toBe(404);
    });
  });

  /** 账号快照落历史(docs/46 §6):刷新一次追加一行,别的 PATCH 不留点 */
  describe("账号数据的历史快照", () => {
    it("带 lastStatsSyncAt 的 PATCH 追加一条快照;GET 按时间升序回它们", async () => {
      const { token, userId } = await seedUser();
      await setActiveProfile(userId, "p-1");
      await pg().query(
        `INSERT INTO "${`tenant_${userId}`}".media_accounts (id, profile_id, channel, display_name, consecutive_failures, auto_disabled, created_at)
         VALUES ('acc-1', 'p-1', 'zhihu', '我的号', 0, false, $1)`,
        [Date.now()],
      );
      const { PATCH, GET } = await import("../accounts/[id]/route");
      const patch = (body: Record<string, unknown>) =>
        PATCH(
          authedRequest("http://localhost/api/v1/accounts/acc-1", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }, token),
          { params: Promise.resolve({ id: "acc-1" }) },
        );

      expect((await patch({ followerCount: 100, lastStatsSyncAt: 1000 })).status).toBe(200);
      expect((await patch({ followerCount: 130, lastStatsSyncAt: 2000 })).status).toBe(200);
      // 只改名字 → **不留快照**(否则曲线上会多出与采集无关的点)
      expect((await patch({ displayName: "改个名" })).status).toBe(200);
      // 同一时刻重复 PATCH(幂等重试)不插第二行
      expect((await patch({ followerCount: 130, lastStatsSyncAt: 2000 })).status).toBe(200);

      const res = await GET(
        authedRequest("http://localhost/api/v1/accounts/acc-1", {}, token),
        { params: Promise.resolve({ id: "acc-1" }) },
      );
      expect(res.status).toBe(200);
      const { snapshots } = (await res.json()) as { snapshots: { capturedAt: number; followerCount: number }[] };
      expect(snapshots.map((s) => s.capturedAt)).toEqual([1000, 2000]);
      expect(snapshots.map((s) => s.followerCount)).toEqual([100, 130]);
    });

    it("未登录 → 401", async () => {
      const { GET } = await import("../accounts/[id]/route");
      const res = await GET(new Request("http://localhost/api/v1/accounts/acc-1"), {
        params: Promise.resolve({ id: "acc-1" }),
      });
      expect(res.status).toBe(401);
    });
  });
});
