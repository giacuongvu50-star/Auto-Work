import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import {
  authedRequest,
  cleanDb,
  parseJson,
  pg,
  seedUser,
  setupApiTests,
  teardownApiTests,
} from "./helpers";

/**
 * Tier 6 Round 1:auth/* routes
 * - register:创建 user + 第一次 session
 * - login:校验密码签发 session
 * - session:读当前 session(返回 user 信息)
 * - logout:销毁 session
 *
 * 不变量:
 * - 密码登录失败恒定延时(防时序爆破)
 * - 邮箱 trim + toLowerCase + EMAIL_RE 校验
 * - session 30 天有效期,logout 后 resolveSession 返 null
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("auth routes(/api/v1/auth/*)", () => {
  beforeAll(async () => {
    await setupApiTests();
  });

  afterAll(async () => {
    await teardownApiTests();
  });

  beforeEach(async () => {
    await cleanDb();
  });

  describe("POST /auth/register", () => {
    it("合法 email + password → 201 + token", async () => {
      const { POST } = await import("../auth/register/route");
      const res = await POST(
        new Request("http://localhost/api/v1/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "new@example.com", password: "Fixture-Only-42!" }),
        }),
      );
      expect(res.status).toBe(201); // 创建账号使用 201
      const body = await res.json();
      expect(body.token).toMatch(/^gt_/);
      expect(body.user).toEqual({ id: expect.any(String), email: "new@example.com" });
    });

    it("非法 email(无 @)→ 400", async () => {
      const { POST } = await import("../auth/register/route");
      const res = await POST(
        new Request("http://localhost/api/v1/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "not-an-email", password: "x" }),
        }),
      );
      expect(res.status).toBe(400);
    });

    it("重复 email → 409(用户已存在)", async () => {
      // 先插一个 user
      await pg().query(
        `INSERT INTO users (id, email, password_hash, created_at) VALUES ($1, $2, $3, now())`,
        ["u1", "dup@example.com", "h"],
      );

      const { POST } = await import("../auth/register/route");
      const res = await POST(
        new Request("http://localhost/api/v1/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "dup@example.com", password: "Validpassword123" }),
        }),
      );
      expect(res.status).toBe(409);
    });
  });

  describe("POST /auth/login", () => {
    it("正确密码 → token", async () => {
      // 直接 SQL 注册一个 user(避免走 hashPassword 的 scrypt 慢路径 — 用一个能被 verifyPassword 通过的 hash)
      const { hashPassword } = await import("@/lib/auth/password");
      const hash = await hashPassword("correct-password");
      await pg().query(
        `INSERT INTO users (id, email, password_hash, created_at) VALUES ($1, $2, $3, now())`,
        ["u-login", "login@example.com", hash],
      );

      const { POST } = await import("../auth/login/route");
      const res = await POST(
        new Request("http://localhost/api/v1/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "login@example.com", password: "correct-password" }),
        }),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.token).toMatch(/^gt_/);
      expect(body.user.email).toBe("login@example.com");
    });

    it("错误密码 → 401 + 恒定延时", async () => {
      const { hashPassword } = await import("@/lib/auth/password");
      const hash = await hashPassword("right");
      await pg().query(
        `INSERT INTO users (id, email, password_hash, created_at) VALUES ($1, $2, $3, now())`,
        ["u-login", "u@example.com", hash],
      );

      const { POST } = await import("../auth/login/route");
      const start = Date.now();
      const res = await POST(
        new Request("http://localhost/api/v1/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "u@example.com", password: "wrong" }),
        }),
      );
      const elapsed = Date.now() - start;
      expect(res.status).toBe(401);
      // 防御时序爆破,登录失败应 ≥300ms(实际代码里固定延时 300ms)
      expect(elapsed).toBeGreaterThanOrEqual(250);
    });

    it("不存在的用户 → 401(也走 hash 防时序泄漏)", async () => {
      const { POST } = await import("../auth/login/route");
      const start = Date.now();
      const res = await POST(
        new Request("http://localhost/api/v1/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "ghost@example.com", password: "x" }),
        }),
      );
      const elapsed = Date.now() - start;
      expect(res.status).toBe(401);
      expect(elapsed).toBeGreaterThanOrEqual(250); // 同样 ≥300ms
    });

    it("请求体非 JSON → 400", async () => {
      const { POST } = await import("../auth/login/route");
      const res = await POST(
        new Request("http://localhost/api/v1/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "not json",
        }),
      );
      expect(res.status).toBe(400);
    });
  });

  describe("GET /auth/session", () => {
    it("合法 token → 200 + user info", async () => {
      const { token } = await seedUser("session@example.com");

      const { GET } = await import("../auth/session/route");
      const res = await GET(authedRequest("http://localhost/api/v1/auth/session", {}, token));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.user.email).toBe("session@example.com");
    });

    it("无 token 登出仍幂等成功", async () => {
      const { GET } = await import("../auth/session/route");
      const res = await GET(new Request("http://localhost/api/v1/auth/session"));
      expect(res.status).toBe(401);
    });

    it("伪造 token → 401", async () => {
      const { GET } = await import("../auth/session/route");
      const res = await GET(authedRequest("http://localhost/api/v1/auth/session", {}, "gt_fake"));
      expect(res.status).toBe(401);
    });

    it("过期 token → 401", async () => {
      // 插一个过期会话
      const { createHash, randomBytes } = await import("node:crypto");
      const token = `gt_${randomBytes(32).toString("base64url")}`;
      const tokenHash = createHash("sha256").update(token).digest("hex");
      await pg().query(
        `INSERT INTO users (id, email, password_hash, created_at) VALUES ($1, $2, $3, now())`,
        ["u-exp", "exp@example.com", "h"],
      );
      await pg().query(
        `INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES ($1, $2, now(), $3)`,
        [tokenHash, "u-exp", new Date(Date.now() - 1000)], // 1 秒前过期
      );

      const { GET } = await import("../auth/session/route");
      const res = await GET(authedRequest("http://localhost/api/v1/auth/session", {}, token));
      expect(res.status).toBe(401);
    });
  });

  describe("POST /auth/logout", () => {
    it("合法 token → 200 + session 删除", async () => {
      const { token } = await seedUser("logout@example.com");

      const { POST } = await import("../auth/logout/route");
      const res = await POST(authedRequest("http://localhost/api/v1/auth/logout", { method: "POST" }, token));
      expect(res.status).toBe(200);

      // 验证 session 已删:GET /auth/session 应该 401
      const { GET } = await import("../auth/session/route");
      const after = await GET(authedRequest("http://localhost/api/v1/auth/session", {}, token));
      expect(after.status).toBe(401);
    });

    it("无 token 登出仍幂等成功", async () => {
      const { POST } = await import("../auth/logout/route");
      const res = await POST(
        new Request("http://localhost/api/v1/auth/logout", { method: "POST" }),
      );
      expect(res.status).toBe(200);
    });
  });
});