import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { cleanDb, pg, seedUser, setupApiTests, teardownApiTests } from "./helpers";
import { createConsoleSession } from "@/lib/admin/consoleSessions";
import { getPendingPrivacyCount, getUsersPage } from "@/lib/admin/queries";
import { getAlertPage } from "@/lib/admin/records";
import { retryFailedOutboxBatch } from "@/lib/admin/mutations";

const state = vi.hoisted(() => ({ token: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (state.token ? { value: state.token } : undefined),
  }),
}));

import { GET as exportGet } from "@/app/admin/export/route";

(isPgAvailable() ? describe : describe.skip)("管理员控制台新增功能 PostgreSQL 集成验收", () => {
  beforeAll(setupApiTests);
  afterAll(teardownApiTests);

  beforeEach(async () => {
    await cleanDb();
    await pg().query(
      "TRUNCATE admin_console_sessions, admin_audit_events, alert_outbox, privacy_requests",
    );
    state.token = "";
  });

  it("getUsersPage 按 active / expiring(7天内) / past_due 准确筛选用户", async () => {
    const activeFar = await seedUser("far@example.com");
    const expiringSoon = await seedUser("soon@example.com");
    const pastDue = await seedUser("overdue@example.com");

    await pg().query(
      `UPDATE users SET subscription_status = 'active', plan_renews_at = now() + interval '20 days' WHERE id = $1`,
      [activeFar.userId],
    );
    await pg().query(
      `UPDATE users SET subscription_status = 'active', plan_renews_at = now() + interval '3 days' WHERE id = $1`,
      [expiringSoon.userId],
    );
    await pg().query(
      `UPDATE users SET subscription_status = 'past_due', plan_renews_at = now() - interval '2 days' WHERE id = $1`,
      [pastDue.userId],
    );

    const expiring = await getUsersPage({ status: "expiring" });
    expect(expiring.items.map((u) => u.email)).toEqual(["soon@example.com"]);

    const overdue = await getUsersPage({ status: "past_due" });
    expect(overdue.items.map((u) => u.email)).toEqual(["overdue@example.com"]);

    const active = await getUsersPage({ status: "active" });
    expect(active.items.map((u) => u.email).sort()).toEqual(["far@example.com", "soon@example.com"]);
  });

  it("getAlertPage 支持按用户邮箱、事件类型与错误信息检索且对特殊字符按字面量匹配", async () => {
    const alice = await seedUser("alice-alert@example.com");
    const bob = await seedUser("bob-alert@example.com");

    await pg().query(
      `INSERT INTO alert_outbox(id, tenant_id, event_type, recipient_email, template_key, template_vars, status, last_error)
       VALUES
         ('al-1', $1, 'quota_exceeded', 'ops@example.com', 'tpl', '{}', 'failed_permanent', 'smtp connection timeout'),
         ('al-2', $2, 'payment_failed', 'billing@example.com', 'tpl', '{}', 'failed_permanent', 'invalid recipient')`,
      [alice.userId, bob.userId],
    );

    const byEmail = await getAlertPage("failed_permanent", "", 1, "alice-alert");
    expect(byEmail.items.map((r) => r.id)).toEqual(["al-1"]);

    const byError = await getAlertPage("failed_permanent", "", 1, "invalid recipient");
    expect(byError.items.map((r) => r.id)).toEqual(["al-2"]);

    const injection = await getAlertPage("failed_permanent", "", 1, "%' OR 1=1 --");
    expect(injection.total).toBe(0);
  });

  it("retryFailedOutboxBatch 仅重置符合幂等窗口的投递失败行，跳过人为释放、已发送与超 23h 记录", async () => {
    const u = await seedUser("batch@example.com");
    await pg().query(
      `INSERT INTO alert_outbox(id, tenant_id, event_type, recipient_email, template_key, template_vars, status, last_error, first_attempt_at, sent_at)
       VALUES
         ('b-ok', $1, 'quota', 'a@example.com', 'tpl', '{}', 'failed_permanent', 'smtp 502', now() - interval '2 hours', NULL),
         ('b-released', $1, 'quota', 'a@example.com', 'tpl', '{}', 'failed_permanent', 'admin: clear-dedupe', now() - interval '1 hour', NULL),
         ('b-stale', $1, 'quota', 'a@example.com', 'tpl', '{}', 'failed_permanent', 'smtp timeout', now() - interval '25 hours', NULL),
         ('b-sent', $1, 'quota', 'a@example.com', 'tpl', '{}', 'sent', NULL, now() - interval '1 hour', now())`,
      [u.userId],
    );

    const result = await retryFailedOutboxBatch(50);
    expect(result.retried).toBe(1);

    const { rows } = await pg().query(
      `SELECT id, status, last_error FROM alert_outbox ORDER BY id ASC`,
    );
    expect(rows).toEqual([
      { id: "b-ok", status: "pending", last_error: null },
      { id: "b-released", status: "failed_permanent", last_error: "admin: clear-dedupe" },
      { id: "b-sent", status: "sent", last_error: null },
      { id: "b-stale", status: "failed_permanent", last_error: "smtp timeout" },
    ]);
  });

  it("/admin/export 校验会话与导出类型，输出 UTF-8 BOM CSV 并写入审计记录，同时统计待处理注销申请", async () => {
    const u = await seedUser("export-target@example.com");
    const u2 = await seedUser("export-canceled@example.com");
    await pg().query(
      `UPDATE users SET subscription_status = 'active', plan_renews_at = now() + interval '2 days' WHERE id = $1`,
      [u.userId],
    );
    await pg().query(
      `INSERT INTO privacy_requests(id, user_id, status) VALUES ('pr-1', $1, 'requested'), ('pr-2', $2, 'cancelled')`,
      [u.userId, u2.userId],
    );
    expect(await getPendingPrivacyCount()).toBe(1);

    // 未登录 → 401
    const unauth = await exportGet(new Request("http://localhost/admin/export?type=users"));
    expect(unauth.status).toBe(401);

    // 登录后非法 type → 400
    state.token = await createConsoleSession();
    const badType = await exportGet(new Request("http://localhost/admin/export?type=unknown"));
    expect(badType.status).toBe(400);

    // 合法导出 users&status=expiring → 200 + UTF-8 BOM + 审计落库
    const okRes = await exportGet(
      new Request("http://localhost/admin/export?type=users&status=expiring"),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Content-Type")).toContain("text/csv");
    const bytes = new Uint8Array(await okRes.arrayBuffer());
    // 校验 HTTP 原始响应字节包含真实 UTF-8 BOM (EF BB BF)，确保 Windows Excel / WPS 中文不乱码
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const body = new TextDecoder("utf-8").decode(bytes);
    expect(body).toContain("export-target@example.com");
    expect(body).not.toContain("export-canceled@example.com");

    const auditRows = await pg().query(
      `SELECT action, target, outcome FROM admin_audit_events WHERE action = 'admin.export'`,
    );
    expect(auditRows.rows.length).toBeGreaterThanOrEqual(1);
    expect(auditRows.rows[0].target).toBe("users");
  });
});
