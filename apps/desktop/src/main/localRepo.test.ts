import { planTaskRevision } from '@gravity/core';
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "@gravity/core/db";
import type {
  Asset,
  Channel,
  ChatMessage,
  ChatSession,
  MetricEntry,
  PlanTask,
  ProductStrategy,
  Strategy,
  Profile,
} from "@gravity/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock ./storage 在 localRepo 之前被求值(vi.mock hoist)
vi.mock("./storage", () => ({
  getDb: vi.fn(),
  getSetting: vi.fn(),
  setSetting: vi.fn(),
  deleteSetting: vi.fn(),
  initStorage: vi.fn(),
}));

// Mock electron:deleteProfile 用 app.getPath("userData");其他函数不依赖
vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => "/tmp/gravity-test-userdata") },
}));

import * as storage from "./storage";
import { MIGRATIONS } from "./migrations";
import * as repo from "./localRepo";
import { hasRealProfile } from "@gravity/core";

// ---- 测试 fixture ----

let sqlite: Database.Database;
let db: BetterSQLite3Database<typeof schema>;

describe("未完善工作空间持久化", () => {
  it("未完善即可切走回来，并恢复最后选中的旧会话", () => {
    const a = repo.createWorkspace({ line: "personal", requestId: "workspace-a" });
    repo.addChatMessage(a.session.id, "user", "还没聊完");
    const newer = repo.createSession("另一个会话");
    repo.switchSession(a.session.id);
    const b = repo.createWorkspace({ line: "product", requestId: "workspace-b" });
    expect(repo.listProfiles().map(profile => profile.id)).toContain(a.profile.id);
    expect(hasRealProfile(a.profile)).toBe(false);
    repo.switchProfile(a.profile.id);
    expect(repo.getActiveSessionId()).toBe(a.session.id);
    expect(repo.listMessages(a.session.id).at(-1)?.content).toBe("还没聊完");
    repo.switchProfile(b.profile.id);
    expect(repo.getActiveSessionId()).toBe(b.session.id);
    expect(repo.listMessages(newer.id)).toEqual([]);
  });
  it("重复创建返回原空间，补全资料复用原 ID", () => {
    const input = { line: "personal" as const, requestId: "workspace-a" };
    const first = repo.createWorkspace(input);
    expect(repo.createWorkspace(input).session.id).toBe(first.session.id);
    const { setupStatus, ...complete } = first.profile;
    repo.saveProfile({ ...complete, name: "咨询号", updatedAt: 200 });
    expect(hasRealProfile(repo.getActiveProfile())).toBe(true);
    expect(repo.listProfiles().filter(profile => profile.id === first.profile.id)).toHaveLength(1);
    expect(repo.listMessages(first.session.id)).toHaveLength(1);
  });
  it("恢复只关联指定历史会话，原文与时间不变", () => {
    repo.clearActiveProfile();
    const first = repo.createSession("从零起一个号"), other = repo.createSession("从零起一个号");
    const message = repo.addChatMessage(first.id, "user", "之前未完成的咨询方向");
    expect(repo.recoverableWorkspaces().map(session => session.sessionId)).toEqual([first.id]);
    const recovered = repo.createWorkspace({ line: "personal", requestId: "restore-old", recoverySessionId: first.id });
    expect(recovered.session.id).toBe(first.id);
    expect(repo.listMessages(first.id)).toEqual([message]);
    expect(sqlite.prepare('SELECT profile_id FROM chat_sessions WHERE id=?').get(other.id)).toEqual({ profile_id: null });
    expect(repo.recoverableWorkspaces()).toEqual([]);
  });
  it("首条消息写入失败时，空间和指针全部回滚", () => {
    const original = repo.createWorkspace({ line: "personal", requestId: "workspace-old" });
    sqlite.exec("CREATE TRIGGER reject_workspace_greeting BEFORE INSERT ON chat_messages BEGIN SELECT RAISE(ABORT, 'test failure'); END");
    expect(() => repo.createWorkspace({ line: "product", requestId: "workspace-bad" })).toThrow();
    expect(repo.getActiveProfileId()).toBe(original.profile.id);
    expect(repo.getActiveSessionId()).toBe(original.session.id);
    expect(repo.listProfiles().some(profile => profile.id === "prof_workspace-bad")).toBe(false);
  });
});

function freshDb() {
  sqlite = new Database(":memory:");
  sqlite.pragma("journal_mode = WAL");
  // 直接走 MIGRATIONS 数组跑迁移(避免依赖未在 main 上的便利函数封装)
  const current = sqlite.pragma("user_version", { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    const m = MIGRATIONS[v];
    if (typeof m === "string") sqlite.exec(m);
    else m(sqlite);
  }
  sqlite.pragma(`user_version = ${MIGRATIONS.length}`);
  db = drizzle(sqlite, { schema });

  vi.mocked(storage.getDb).mockReturnValue(db as unknown as ReturnType<typeof storage.getDb>);
  vi.mocked(storage.getSetting).mockImplementation((key: string) => {
    const row = sqlite
      .prepare(`SELECT value FROM settings WHERE key = ?`)
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  });
  vi.mocked(storage.setSetting).mockImplementation((key: string, value: string) => {
    sqlite
      .prepare(`INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(key, value);
  });
  vi.mocked(storage.deleteSetting).mockImplementation((key: string) => {
    sqlite.prepare(`DELETE FROM settings WHERE key = ?`).run(key);
  });
}

/** 清掉迁移插的 default 档案 + active_profile_id 指针。
 * 用于"建档前/无活跃档案"路径的测试(否则 v2 迁移会留 default 让 getActiveProfileId() 非空)。
 * 注意:default 档案是 v2 兜底,正常生产流程不会清;这里是测试便利。 */
function clearDefaults() {
  sqlite.prepare(`DELETE FROM profiles WHERE id = ?`).run("default");
  sqlite.prepare(`DELETE FROM settings WHERE key = ?`).run("active_profile_id");
}

function mkProfile(overrides: Partial<Profile> = {}): Profile {
  const now = Date.now();
  return {
    kind: "product",
    id: "p-1",
    name: "测试产品",
    url: "https://example.com",
    problem: "测试问题",
    targetUsers: "测试用户",
    scenarios: "测试场景",
    differentiation: "差异化",
    pricing: "免费",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as unknown as Profile;
}

/** B 线档案(personal)工厂:kind 联合类型不会被 mkProfile 正确推导,单独写 */
function mkPersonalProfile(overrides: Partial<Profile> = {}): Profile {
  const now = Date.now();
  return {
    kind: "personal",
    id: "p-1",
    name: "测试个人",
    background: "背景",
    strengths: "优势",
    interests: "兴趣",
    timeBudgetHoursPerWeek: 10,
    resources: "资源",
    monetizationGoal: "涨粉",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as unknown as Profile;
}

function mkStrategy(profileId: string, overrides: Partial<ProductStrategy> = {}): ProductStrategy {
  return {
    kind: "product",
    id: "s-1",
    profileId,
    positioning: "占位",
    personas: [],
    sellingPoints: [],
    channelPriority: ["xiaohongshu"],
    goals30d: [{ metric: "曝光", target: "+20%" }],
    topicDirections: [],
    cadence: [{ channel: "xiaohongshu", perWeek: 3 }],
    createdAt: Date.now(),
    ...overrides,
  } as ProductStrategy;
}

beforeEach(() => {
  freshDb();
});

afterEach(() => {
  sqlite.close();
});

// ---- 1. 档案 + 指针 ----

describe("档案(saveProfile / listProfiles / switchProfile / deleteProfile)", () => {
  it("saveProfile 新建:写入 + 设 ACTIVE_PROFILE + 过滤 ghost default", () => {
    const p = mkProfile({ id: "p-1" });
    repo.saveProfile(p);

    expect(repo.getActiveProfileId()).toBe("p-1");
    // 迁移插的 ghost default (id='default', data='{}') 应被 listProfiles 滤掉
    expect(repo.listProfiles()).toEqual([p]);
  });
  it("saveProfile 二次保存:更新分支 + ACTIVE_PROFILE 不变", () => {
    const t0 = 1000;
    const p1 = mkProfile({ id: "p-1", name: "v1", createdAt: t0, updatedAt: t0 });
    const p2 = mkProfile({ id: "p-1", name: "v2", createdAt: t0, updatedAt: t0 + 100 });
    repo.saveProfile(p1);
    repo.saveProfile(p2);

    const rows = repo.listProfiles();
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("v2");
    expect(rows[0].updatedAt).toBe(t0 + 100);
    expect(repo.getActiveProfileId()).toBe("p-1");
  });
  it("saveProfile 新建时收养 ACTIVE_SESSION 但仅当会话未归属其他档案(防越权,PR #113 🔴)", () => {
    clearDefaults();
    // 1. 建会话 S1(无活跃档案 → profile_id = null)
    const s1 = repo.createSession("对话");
    expect(s1.id).toBeTruthy();

    // 2. 建档案 A1 → 应收养 S1
    repo.saveProfile(mkProfile({ id: "A1" }));
    let s1Row = sqlite
      .prepare(`SELECT profile_id FROM chat_sessions WHERE id = ?`)
      .get(s1.id) as { profile_id: string | null };
    expect(s1Row.profile_id).toBe("A1");

    // 3. 切到 A2,session 仍归 A1
    expect(() => repo.switchProfile("A2")).toThrow("档案不存在");
    repo.saveProfile(mkPersonalProfile({ id: "A2" }));
    repo.switchProfile("A2");
    s1Row = sqlite
      .prepare(`SELECT profile_id FROM chat_sessions WHERE id = ?`)
      .get(s1.id) as { profile_id: string | null };
    expect(s1Row.profile_id).toBe("A1"); // 没被夺走
  });
  it("switchProfile 切换:选新档案的最新会话 + 清 LAST_PAGE_TEXT", () => {
    clearDefaults();
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.createSession("p1 旧会话");
    repo.setLastPageText("hello");

    // 给 p-2 插一条更晚的会话
    const t0 = Date.now();
    sqlite
      .prepare(`INSERT INTO chat_sessions(id, profile_id, title, created_at) VALUES (?, ?, ?, ?)`)
      .run("s-p2-new", "p-2", "p2 新对话", t0 + 5000);

    repo.saveProfile(mkPersonalProfile({ id: "p-2" }));
    repo.switchProfile("p-2");

    expect(repo.getActiveProfileId()).toBe("p-2");
    expect(repo.getActiveSessionId()).toBe("s-p2-new");
    expect(repo.getLastPageText()).toBeNull();
  });
  it("switchProfile 不存在的档案抛错", () => {
    clearDefaults();
    expect(() => repo.switchProfile("ghost")).toThrow("档案不存在");
  });
  it("deleteProfile 清理所有档案级表 + 文件 + 活跃指针(若是当前活跃)", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    const sess = repo.createSession("对话");
    repo.addChatMessage(sess.id, "user", "hi");
    repo.saveDiagnosis({
      id: "d-1",
      profileId: "p-1",
      line: "product",
      readiness: "ready",
      summary: "ok",
      issues: [],
      createdAt: Date.now(),
    });

    repo.deleteProfile("p-1");

    // 业务表清空
    expect(
      sqlite.prepare(`SELECT COUNT(*) as n FROM profiles WHERE id = ?`).get("p-1") as { n: number },
    ).toEqual({ n: 0 });
    expect(
      sqlite.prepare(`SELECT COUNT(*) as n FROM diagnoses WHERE profile_id = ?`).get("p-1") as {
        n: number;
      },
    ).toEqual({ n: 0 });
    expect(
      sqlite.prepare(`SELECT COUNT(*) as n FROM chat_sessions WHERE profile_id = ?`).get("p-1") as {
        n: number;
      },
    ).toEqual({ n: 0 });
    expect(
      sqlite.prepare(`SELECT COUNT(*) as n FROM chat_messages WHERE session_id = ?`).get(sess.id) as {
        n: number;
      },
    ).toEqual({ n: 0 });

    // 删的是当前活跃档案 → 清所有指针
    expect(repo.getActiveProfileId()).toBeNull();
    expect(repo.getActiveSessionId()).toBeNull();
    expect(vi.mocked(storage.getSetting)("active_line")).toBeNull();
  });
  it("deleteProfile 非当前活跃档案:不清指针", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveProfile(mkPersonalProfile({ id: "p-2" }));
    // 当前活跃是 p-2(后建的)
    repo.deleteProfile("p-1");

    expect(repo.getActiveProfileId()).toBe("p-2");
    expect(
      sqlite.prepare(`SELECT COUNT(*) as n FROM profiles WHERE id = ?`).get("p-1") as { n: number },
    ).toEqual({ n: 0 });
  });
});

// ---- 2. 诊断 / 策略 / 确认 ----

describe("诊断 + 策略 + 确认", () => {
  it("策略编辑拒绝更换标识、档案和类型，读取以索引列为准", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    const original = mkStrategy("p-1", { createdAt: 1000 });
    repo.saveStrategy(original);
    for (const change of [{ id: "other" }, { profileId: "other" }, { kind: "personal" }]) {
      expect(() => repo.updateStrategy(original.id, { ...original, ...change } as Strategy)).toThrow("不能更改");
    }
    repo.updateStrategy(original.id, { ...original, createdAt: 9999 });
    expect(repo.getLatestStrategy("p-1")?.createdAt).toBe(1000);
    sqlite.prepare("UPDATE strategies SET data = ? WHERE id = ?").run(JSON.stringify({ ...original, id: "wrong", profileId: "wrong", kind: "personal", createdAt: 9999 }), original.id);
    expect(repo.getLatestStrategy("p-1")).toMatchObject({ id: original.id, profileId: "p-1", kind: "product", createdAt: 1000 });
  });

  it("saveDiagnosis + getLatestDiagnosis:取 createdAt 最新的", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveDiagnosis({
      id: "d-1",
      profileId: "p-1",
      line: "product",
      readiness: "ready",
      summary: "first",
      issues: [],
      createdAt: 1000,
    });
    repo.saveDiagnosis({
      id: "d-2",
      profileId: "p-1",
      line: "product",
      readiness: "risky",
      summary: "second",
      issues: [{ area: "pricing", severity: "high", detail: "贵", suggestion: "降价" }],
      trackRecommendations: undefined,
      createdAt: 2000,
    });

    const latest = repo.getLatestDiagnosis("p-1");
    expect(latest?.id).toBe("d-2");
    expect(latest?.summary).toBe("second");
    expect(latest?.issues[0].area).toBe("pricing");
  });
  it("saveStrategy + getLatestStrategy:正确序列化 channelPriority/goals/cadence JSON", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveStrategy(mkStrategy("p-1", {
      channelPriority: ["xiaohongshu", "zhihu"],
      goals30d: [{ metric: "曝光", target: "+20%" }, { metric: "转化", target: "+5%" }],
      cadence: [
        { channel: "xiaohongshu", perWeek: 3 },
        { channel: "zhihu", perWeek: 1 },
      ],
    }));

    const got = repo.getLatestStrategy("p-1");
    expect(got?.channelPriority).toEqual(["xiaohongshu", "zhihu"]);
    expect(got?.goals30d).toHaveLength(2);
    expect(got?.cadence).toHaveLength(2);
    expect(got?.confirmedAt).toBeUndefined();
  });
  it("confirmStrategy:写 confirmed_at;getLatestStrategy 反映", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveStrategy(mkStrategy("p-1"));
    expect(repo.getLatestStrategy("p-1")?.confirmedAt).toBeUndefined();

    repo.confirmStrategy("s-1");
    expect(repo.getLatestStrategy("p-1")?.confirmedAt).toBeTypeOf("number");
  });
  it("discardUnconfirmedStrategy:只删 confirmed_at IS NULL 的", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveStrategy(mkStrategy("p-1", { id: "s-A", createdAt: 1000 }));
    repo.saveStrategy(mkStrategy("p-1", { id: "s-B", createdAt: 2000 }));
    repo.confirmStrategy("s-A");

    repo.discardUnconfirmedStrategy("p-1");

    // s-A 留下(s-B 应被删)
    const remaining = sqlite
      .prepare(`SELECT id FROM strategies ORDER BY id`)
      .all() as Array<{ id: string }>;
    expect(remaining.map((r) => r.id)).toEqual(["s-A"]);
  });
});

// ---- 3. 会话 / 消息 ----

describe("会话 + 消息", () => {
  it("createSession:写入 + 设 ACTIVE_SESSION;profileId 取自活跃档案", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    const sess = repo.createSession("新对话");
    expect(sess.title).toBe("新对话");
    expect(repo.getActiveSessionId()).toBe(sess.id);

    const row = sqlite
      .prepare(`SELECT profile_id FROM chat_sessions WHERE id = ?`)
      .get(sess.id) as { profile_id: string | null };
    expect(row.profile_id).toBe("p-1");
  });
  it("createSession 在没活跃档案时:session.profile_id = null(建档期)", () => {
    // 直接调,绕过默认档案
    vi.mocked(storage.getSetting).mockImplementationOnce(() => null).mockImplementation(() => null);
    const sess = repo.createSession("孤独");
    const row = sqlite
      .prepare(`SELECT profile_id FROM chat_sessions WHERE id = ?`)
      .get(sess.id) as { profile_id: string | null };
    expect(row.profile_id).toBeNull();
  });
  it("ensureActiveSession:已存在则复用,否则创建", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    const first = repo.ensureActiveSession();
    const second = repo.ensureActiveSession();
    expect(second).toBe(first);

    vi.mocked(storage.deleteSetting).mockClear();
    sqlite.prepare(`DELETE FROM settings WHERE key = ?`).run("active_session_id");
    const third = repo.ensureActiveSession();
    expect(third).not.toBe(first);
  });
  it("addChatMessage:toolName nullable,持久化", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    const sess = repo.createSession("s");
    const m1 = repo.addChatMessage(sess.id, "user", "hi");
    const m2 = repo.addChatMessage(sess.id, "assistant", "hello", "build_profile");

    expect(m1.toolName).toBeUndefined();
    expect(m2.toolName).toBe("build_profile");

    const list = repo.listMessages(sess.id);
    expect(list).toHaveLength(2);
    expect(list[1].toolName).toBe("build_profile");
  });

  // 评审 #177:硬删会话
  it("deleteSession:一并清 messages,不留孤儿", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    const sess = repo.createSession("待删");
    repo.addChatMessage(sess.id, "user", "hi");
    repo.addChatMessage(sess.id, "assistant", "hello");
    expect(repo.listMessages(sess.id)).toHaveLength(2);

    repo.deleteSession(sess.id);

    expect(repo.listMessages(sess.id)).toEqual([]);
    expect(repo.listSessions().find((s) => s.id === sess.id)).toBeUndefined();
  });
  it("deleteSession:删活跃 → 清 ACTIVE_SESSION 指针(让 ensureActiveSession 兜底)", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    const sess = repo.createSession("活跃会话");
    expect(repo.getActiveSessionId()).toBe(sess.id);

    repo.deleteSession(sess.id);

    expect(repo.getActiveSessionId()).toBeNull();
  });
  it("deleteSession:删非活跃 → ACTIVE_SESSION 指针保留", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    const active = repo.createSession("活跃");
    const other = repo.createSession("其他");
    // createSession 会把 other 设为活跃,手动恢复
    sqlite
      .prepare(`INSERT INTO settings(key, value) VALUES('active_session_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(active.id);

    repo.deleteSession(other.id);

    expect(repo.getActiveSessionId()).toBe(active.id);
    expect(repo.listSessions().some((s) => s.id === active.id)).toBe(true);
  });
  it("deleteSession:跨档案删除 → 抛错,不删任何东西", () => {
    repo.saveProfile(mkProfile({ id: "p-A", name: "A" }));
    const sessA = repo.createSession("A 的会话");
    // 切档到 B(createSession 自动绑 B),让 sessA 跨档案
    repo.saveProfile(mkProfile({ id: "p-B", name: "B" }));

    expect(() => repo.deleteSession(sessA.id)).toThrow();

    // 跨档案保护:sessA 仍然存在(没被误删)。
    // 直接查 sqlite(不走 listSessions —— 它默认过滤当前活跃档案,B 看不到 A 的 session)
    const row = sqlite
      .prepare(`SELECT id FROM chat_sessions WHERE id = ?`)
      .get(sessA.id) as { id: string } | undefined;
    expect(row).toBeDefined();
  });
  it("deleteSession:不存在的 sessionId → 抛错", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    expect(() => repo.deleteSession("non-existent")).toThrow();
  });
});

// ---- 4. 计划 + 任务 ----

describe("计划 + 任务 + getActivePlanBundle", () => {
  it("savePlan:没活跃档案 throw", () => {
    clearDefaults();
    expect(() =>
      repo.savePlan(
        { id: "plan-1", strategyId: "s-1", startDate: "2026-01-01", days: 30, createdAt: Date.now() },
        [],
      ),
    ).toThrow("没有活跃档案");
  });
  it("savePlan + listPlanTasks + getLatestPlan:取最新 + 按 date 排序", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveStrategy(mkStrategy("p-1", { id: "s-1" }));

    const tasks: PlanTask[] = [
      {
        id: "t-3",
        planId: "plan-1",
        date: "2026-01-03",
        channel: "xiaohongshu",
        format: "note",
        topic: "topic3",
        goal: "曝光",
        status: "todo",
      },
      {
        id: "t-1",
        planId: "plan-1",
        date: "2026-01-01",
        channel: "xiaohongshu",
        format: "note",
        topic: "topic1",
        goal: "曝光",
        status: "todo",
      },
      {
        id: "t-2",
        planId: "plan-1",
        date: "2026-01-02",
        channel: "zhihu",
        format: "answer",
        topic: "topic2",
        goal: "信任",
        status: "todo",
      },
    ];
    repo.savePlan(
      { id: "plan-1", strategyId: "s-1", startDate: "2026-01-01", days: 30, createdAt: Date.now() },
      tasks,
    );

    const ordered = repo.listPlanTasks("plan-1");
    expect(ordered.map((t) => t.id)).toEqual(["t-1", "t-2", "t-3"]);

    expect(repo.getLatestPlan("s-1")?.id).toBe("plan-1");
  });
  it("setTaskStatus:状态机迁移 + contentId 可选", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveStrategy(mkStrategy("p-1", { id: "s-1" }));
    repo.savePlan(
      { id: "plan-1", strategyId: "s-1", startDate: "2026-01-01", days: 30, createdAt: Date.now() },
      [
        {
          id: "t-1",
          planId: "plan-1",
          date: "2026-01-01",
          channel: "xiaohongshu",
          format: "note",
          topic: "t",
          goal: "g",
          status: "todo",
        },
      ],
    );

    repo.setTaskStatus("t-1", "generating");
    expect(repo.getPlanTask("t-1")?.status).toBe("generating");

    repo.saveContent({ id: "content-1", taskId: "t-1", channel: "xiaohongshu", format: "note", variants: [], usedAssetIds: [], createdAt: 1 });
    repo.setTaskStatus("t-1", "ready", "content-1");
    const got = repo.getPlanTask("t-1");
    expect(got?.status).toBe("ready");
    expect(got?.contentId).toBe("content-1");
  });
  it("getActivePlanBundle:profile → strategy → plan → tasks 全链路", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveStrategy(mkStrategy("p-1", { id: "s-1" }));
    repo.savePlan(
      { id: "plan-1", strategyId: "s-1", startDate: "2026-01-01", days: 30, createdAt: Date.now() },
      [
        {
          id: "t-1",
          planId: "plan-1",
          date: "2026-01-01",
          channel: "xiaohongshu",
          format: "note",
          topic: "t",
          goal: "g",
          status: "todo",
        },
      ],
    );

    const bundle = repo.getActivePlanBundle();
    expect(bundle?.plan.id).toBe("plan-1");
    expect(bundle?.tasks).toHaveLength(1);
  });
  it("getActivePlanBundle 缺 strategy 时返回 null", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    expect(repo.getActivePlanBundle()).toBeNull();
  });
});

// ---- 5. 内容 ----

describe("内容(saveContent / updateContent / getContent)", () => {
  it("saveContent:没活跃档案 throw", () => {
    clearDefaults();
    expect(() =>
      repo.saveContent({
        id: "c-1",
        channel: "xiaohongshu",
        format: "note",
        variants: [{ id: "v-1", title: "t", body: "b", hashtags: [] }],
        usedAssetIds: [],
        createdAt: Date.now(),
      }),
    ).toThrow("没有活跃档案");
  });
  it("saveContent + updateContent:真改写 + 0 行 throw(#125 与 API 404 对齐)", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveContent({
      id: "c-1",
      channel: "xiaohongshu",
      format: "note",
      variants: [{ id: "v-1", title: "old", body: "old body", hashtags: [] }],
      usedAssetIds: [],
      createdAt: Date.now(),
    });

    // 不存在的 id → 0 行 → throw(issue #59)
    expect(() =>
      repo.updateContent("ghost", {
        variants: [{ id: "v-1", title: "noop", body: "noop", hashtags: [] }],
      }),
    ).toThrow("内容不存在或已被新一轮生成取代");

    // 真改写
    repo.updateContent("c-1", {
      variants: [{ id: "v-1", title: "new", body: "new body", hashtags: ["#x"] }],
      usedAssetIds: ["a-1"],
    });
    const got = repo.getContent("c-1");
    expect(got?.variants[0].title).toBe("new");
    expect(got?.usedAssetIds).toEqual(["a-1"]);
  });
  it("listContents:按活跃档案过滤 + createdAt desc", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveContent({
      id: "c-1",
      channel: "xiaohongshu",
      format: "note",
      variants: [{ id: "v", title: "t", body: "b", hashtags: [] }],
      usedAssetIds: [],
      createdAt: 1000,
    });
    repo.saveContent({
      id: "c-2",
      channel: "xiaohongshu",
      format: "note",
      variants: [{ id: "v", title: "t", body: "b", hashtags: [] }],
      usedAssetIds: [],
      createdAt: 2000,
    });
    // 切到另一个档案 → 看不到
    repo.saveProfile(mkPersonalProfile({ id: "p-2" }));
    expect(repo.listContents()).toHaveLength(0);

    // 切回
    repo.switchProfile("p-1");
    const list = repo.listContents();
    expect(list.map((c) => c.id)).toEqual(["c-2", "c-1"]);
  });
});

// ---- 6. 素材 ----

describe("素材(addAsset / listAssets / 软删 / 回收站 / purgeExpiredAssets)", () => {
  it("重复保存报告已存在，回收站与其他工作空间冲突拒绝",()=>{
    repo.saveProfile(mkProfile());
    const asset:Asset={id:"duplicate",kind:"real",type:"text",title:"标题",tags:[],createdAt:1};
    expect(repo.addAsset(asset)).toEqual({inserted:true});
    expect(repo.addAsset(asset)).toEqual({inserted:false});
    repo.deleteAsset(asset.id);
    expect(()=>repo.addAsset(asset)).toThrow("回收站");
    repo.saveProfile(mkProfile({id:"p-2"}));
    expect(()=>repo.addAsset(asset)).toThrow("编号冲突");
  });

  it("addAsset 没活跃档案且未传 shared=true throw", () => {
    clearDefaults();
    expect(() =>
      repo.addAsset({
        id: "a-1",
        kind: "real",
        type: "text",
        title: "t",
        tags: [],
        createdAt: Date.now(),
      }),
    ).toThrow("没有活跃档案;请先建档或显式 shared=true");
  });
  it("addAsset shared=true 允许 null profileId", () => {
    const a: Asset = {
      id: "a-shared",
      kind: "real",
      type: "text",
      title: "shared",
      tags: [],
      createdAt: Date.now(),
    };
    repo.addAsset(a, { shared: true });
    const row = sqlite
      .prepare(`SELECT profile_id FROM assets WHERE id = ?`)
      .get("a-shared") as { profile_id: string | null };
    expect(row.profile_id).toBeNull();
  });
  it("listAssets:活跃档案过滤 + shared 跨档案可见 + trash 过滤", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.addAsset({
      id: "a-mine",
      kind: "real",
      type: "text",
      title: "mine",
      tags: [],
      createdAt: Date.now(),
    });
    repo.addAsset(
      {
        id: "a-shared",
        kind: "real",
        type: "text",
        title: "shared",
        tags: [],
        createdAt: Date.now(),
      },
      { shared: true },
    );
    repo.addAsset({
      id: "a-trash",
      kind: "real",
      type: "text",
      title: "trash",
      tags: [],
      createdAt: Date.now(),
    });
    repo.deleteAsset("a-trash");

    expect(repo.listAssets().map((a) => a.id).sort()).toEqual(["a-mine", "a-shared"]);
    expect(repo.listAssets(undefined, { trash: true }).map((a) => a.id)).toEqual(["a-trash"]);

    repo.saveProfile(mkPersonalProfile({ id: "p-2" }));
    // p-2 应能看到 shared,看不到 mine / trash(已软删也不在 trash 视图)
    const p2view = repo.listAssets().map((a) => a.id);
    expect(p2view).toEqual(["a-shared"]);
  });
  it("deleteAsset / restoreAsset:软删 + 还原", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.addAsset({
      id: "a-1",
      kind: "real",
      type: "text",
      title: "t",
      tags: [],
      createdAt: Date.now(),
    });
    repo.deleteAsset("a-1");
    expect(repo.listAssets().find((a) => a.id === "a-1")).toBeUndefined();
    expect(repo.listAssets(undefined, { trash: true })).toHaveLength(1);

    repo.restoreAsset("a-1");
    expect(repo.listAssets()).toHaveLength(1);
    expect(repo.listAssets(undefined, { trash: true })).toHaveLength(0);
  });
  it("listAssets 按 kind 过滤", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.addAsset({
      id: "a-r",
      kind: "real",
      type: "text",
      title: "real",
      tags: [],
      createdAt: Date.now(),
    });
    repo.addAsset({
      id: "a-g",
      kind: "generated",
      type: "image",
      title: "gen",
      tags: [],
      createdAt: Date.now(),
    });
    expect(repo.listAssets("real").map((a) => a.id)).toEqual(["a-r"]);
    expect(repo.listAssets("generated").map((a) => a.id)).toEqual(["a-g"]);
  });
  it("purgeExpiredAssets:仅清 > ASSET_TRASH_DAYS(15 天) 的;最近的留", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    const now = Date.now();
    const day = 86_400_000;

    repo.addAsset({
      id: "a-old",
      kind: "real",
      type: "text",
      title: "old",
      tags: [],
      createdAt: now - 30 * day,
    });
    repo.addAsset({
      id: "a-fresh",
      kind: "real",
      type: "text",
      title: "fresh",
      tags: [],
      createdAt: now - 5 * day,
    });

    repo.deleteAsset("a-old");
    repo.deleteAsset("a-fresh");

    // 把 a-old 的 deleted_at 手动调到 30 天前(模拟回收站久置)
    sqlite.prepare(`UPDATE assets SET deleted_at = ? WHERE id = ?`).run(now - 30 * day, "a-old");
    sqlite.prepare(`UPDATE assets SET deleted_at = ? WHERE id = ?`).run(now - 5 * day, "a-fresh");

    const purged = repo.purgeExpiredAssets();
    expect(purged).toBe(1);

    // a-old 物理删,a-fresh 仍在 trash
    expect(
      sqlite.prepare(`SELECT id FROM assets`).all() as Array<{ id: string }>,
    ).toEqual([{ id: "a-fresh" }]);
  });
});

// ---- 7. 发布 / 数据 ----

describe("发布 + 数据 + listPublishOverview", () => {
  function seedTask() {
    sqlite.prepare("INSERT INTO plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('t-1','plan','p-1','2026-10-14','xiaohongshu','note','作品','推广','ready')").run();
  }
  it("addPublishRecord 没活跃档案 throw;listPublishRecordsForTask 按 publishedAt desc", () => {
    clearDefaults();
    expect(() =>
      repo.addPublishRecord({
        id: "pr-1",
        taskId: "t-1",
        channel: "xiaohongshu",
        url: "https://xhs.cn/p/1",
        publishedAt: Date.now(),
      }),
    ).toThrow("没有活跃档案");

    repo.saveProfile(mkProfile({ id: "p-1" }));
    seedTask();
    repo.addPublishRecord({
      id: "pr-1",
      taskId: "t-1",
      channel: "xiaohongshu",
      url: "u1",
      publishedAt: 1000,
    });
    repo.addPublishRecord({
      id: "pr-2",
      taskId: "t-1",
      channel: "xiaohongshu",
      url: "u2",
      publishedAt: 2000,
    });
    expect(repo.listPublishRecordsForTask("t-1").map((r) => r.id)).toEqual(["pr-2", "pr-1"]);
  });
  it("addMetricEntry 没活跃档案 throw;latestMetric 取 capturedAt 最新", () => {
    clearDefaults();
    expect(() =>
      repo.addMetricEntry({
        id: "m-1",
        publishRecordId: "pr-1",
        capturedAt: Date.now(),
        views: 100,
        likes: 5,
      } as MetricEntry),
    ).toThrow("没有活跃档案");

    repo.saveProfile(mkProfile({ id: "p-1" }));
    seedTask();
    repo.addPublishRecord({
      id: "pr-1",
      taskId: "t-1",
      channel: "xiaohongshu",
      url: "u",
      publishedAt: Date.now(),
    });
    repo.addMetricEntry({
      id: "m-1",
      publishRecordId: "pr-1",
      capturedAt: 1000,
      views: 50,
      likes: 1,
    } as MetricEntry);
    repo.addMetricEntry({
      id: "m-2",
      publishRecordId: "pr-1",
      capturedAt: 2000,
      views: 200,
      likes: 10,
    } as MetricEntry);

    const overview = repo.listPublishOverview();
    expect(overview).toHaveLength(1);
    expect(overview[0].latestMetric?.id).toBe("m-2");
    expect(overview[0].latestMetric?.views).toBe(200);
  });
  it("listPublishOverview:join plan_tasks(task 字段),task 不存在给 null", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveStrategy(mkStrategy("p-1", { id: "s-1" }));
    repo.savePlan(
      { id: "plan-1", strategyId: "s-1", startDate: "2026-01-01", days: 30, createdAt: Date.now() },
      [
        {
          id: "t-1",
          planId: "plan-1",
          date: "2026-01-01",
          channel: "xiaohongshu",
          format: "note",
          topic: "topic",
          goal: "g",
          status: "published",
        },
      ],
    );
    repo.addPublishRecord({
      id: "pr-1",
      taskId: "t-1",
      channel: "xiaohongshu",
      url: "u",
      publishedAt: Date.now(),
    });
    // 存量孤立台账仍可读，但新补录必须验证任务归属。
    sqlite.prepare("INSERT INTO publish_records (id,task_id,profile_id,channel,url,published_at) VALUES ('pr-2','ghost-task','p-1','zhihu','u2',?)").run(Date.now() + 1);

    const overview = repo.listPublishOverview();
    expect(overview).toHaveLength(2);
    expect(overview[0].record.id).toBe("pr-2");
    expect(overview[0].task).toBeNull();
    expect(overview[1].record.id).toBe("pr-1");
    expect(overview[1].task?.id).toBe("t-1");
  });
});

// ---- 8. 周复盘 ----

describe("周复盘", () => {
  it("saveWeeklyReview 没活跃档案 throw;listWeeklyReviews 过滤活跃档案 + 按 createdAt desc", () => {
    clearDefaults();
    expect(() =>
      repo.saveWeeklyReview({
        id: "w-1",
        weekStart: "2026-01-01",
        summary: "x",
        findings: [],
        decisions: [],
        nextWeekFocus: "x",
        createdAt: Date.now(),
      }),
    ).toThrow("没有活跃档案");

    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveWeeklyReview({
      id: "w-1",
      weekStart: "2026-01-01",
      summary: "ok",
      findings: [],
      decisions: [],
      nextWeekFocus: "x",
      createdAt: 1000,
    });
    repo.saveWeeklyReview({
      id: "w-2",
      weekStart: "2026-01-01",
      summary: "ok",
      findings: [],
      decisions: [],
      nextWeekFocus: "x",
      createdAt: 2000,
    });

    expect(repo.listWeeklyReviews().map((w) => w.id)).toEqual(["w-2", "w-1"]);
  });
});

// ---- 9. 工作台 ----

describe("resetWorkbench", () => {
  it("清四个设备态指针(不删业务表)", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.createSession("s");
    repo.setLastPageText("hello");
    repo.setActiveLine("product");

    repo.resetWorkbench();

    expect(repo.getActiveProfileId()).toBeNull();
    expect(repo.getActiveSessionId()).toBeNull();
    expect(repo.getLastPageText()).toBeNull();
    expect(vi.mocked(storage.getSetting)("active_line")).toBeNull();

    // 业务表没被删
    expect(
      sqlite.prepare(`SELECT COUNT(*) as n FROM profiles`).get() as { n: number },
    ).toEqual({ n: 2 }); // default + p-1
    expect(
      sqlite.prepare(`SELECT COUNT(*) as n FROM chat_sessions`).get() as { n: number },
    ).toEqual({ n: 1 });
  });
});

// ---- 10. 镜像(API 模式兜底) ----

describe("mirrorActiveProfile / mirrorInsertSession / mirrorInsertMessage", () => {
  it("mirrorActiveProfile(id): 写 setting", () => {
    repo.mirrorActiveProfile("p-x");
    expect(repo.getActiveProfileId()).toBe("p-x");
  });
  it("mirrorActiveProfile(null): 删 setting", () => {
    repo.mirrorActiveProfile("p-x");
    repo.mirrorActiveProfile(null);
    expect(repo.getActiveProfileId()).toBeNull();
  });
  it("mirrorInsertSession / mirrorInsertMessage 写入 chat_sessions / chat_messages", () => {
    const sess: ChatSession = {
      id: "ms-1",
      profileId: "p-x",
      title: "mirror",
      createdAt: Date.now(),
    };
    repo.mirrorInsertSession(sess);
    const row = sqlite
      .prepare(`SELECT title FROM chat_sessions WHERE id = ?`)
      .get("ms-1") as { title: string };
    expect(row.title).toBe("mirror");

    const msg: ChatMessage = {
      id: "mm-1",
      sessionId: "ms-1",
      role: "assistant",
      content: "ok",
      createdAt: Date.now(),
    };
    repo.mirrorInsertMessage(msg);
    const mrow = sqlite
      .prepare(`SELECT role, content FROM chat_messages WHERE id = ?`)
      .get("mm-1") as { role: string; content: string };
    expect(mrow.role).toBe("assistant");
    expect(mrow.content).toBe("ok");
  });
});

// ---- 11. getActiveLine 边界 ----

describe("getActiveLine", () => {
  it("活跃档案 kind=product/personal:直接返回", () => {
    repo.saveProfile(mkPersonalProfile({ id: "p-1" }));
    expect(repo.getActiveLine()).toBe("personal");
  });
  it("无活跃档案:null", () => {
    expect(repo.getActiveLine()).toBeNull();
  });
  it("active_line KV 是其他值:null(防御)", () => {
    sqlite.prepare(`INSERT INTO settings(key, value) VALUES(?, ?)`).run("active_line", "bogus");
    expect(repo.getActiveLine()).toBeNull();
  });
});

// ---- 12. listProfiles / listAllProfiles 差异 ----

describe("listProfiles vs listAllProfiles", () => {
  it("listProfiles 过滤 ghost default;listAllProfiles 不过滤", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));

    expect(repo.listProfiles()).toHaveLength(1);
    // ghost default 仍被列出(用于数据搬迁)
    expect(repo.listAllProfiles()).toHaveLength(2);
  });
});

// ---- 13. getLocalPointerKv ----

describe("getLocalPointerKv", () => {
  it("只返回有值的 4 个指针(搬迁场景)", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.setLastPageText("text");

    const kv = repo.getLocalPointerKv();
    expect(kv).toEqual({
      active_line: undefined, // 未设 → undefined (删键)
      active_profile_id: "p-1",
      last_page_text: "text",
    });
    // 重新读:undefined 键其实不在返回对象里
    expect("active_line" in kv).toBe(false);
  });
});

// ---- 14. 设备态指针 + profile 读取 ----

describe("getActiveProfile / setActiveLine / setLastPageText / clearActiveProfile", () => {
  it("getActiveProfile:取 data JSON 完整还原 Profile 对象", () => {
    repo.saveProfile(mkProfile({ id: "p-1", name: "测试产品", problem: "X" }));
    const got = repo.getActiveProfile();
    expect(got?.id).toBe("p-1");
    expect(got?.name).toBe("测试产品");
    expect((got as Profile & { problem?: string }).problem).toBe("X");
  });
  it("getActiveProfile:无活跃档案或档案不存在 → null", () => {
    clearDefaults();
    expect(repo.getActiveProfile()).toBeNull();
    repo.saveProfile(mkProfile({ id: "p-1" }));
    // 删档案后再读
    repo.deleteProfile("p-1");
    expect(repo.getActiveProfile()).toBeNull();
  });
  it("setActiveLine:写 active_line KV;getActiveLine 读到", () => {
    repo.setActiveLine("personal");
    expect(repo.getActiveLine()).toBe("personal");
  });
  it("setLastPageText:保留多页资料，截断到 24000 字符", () => {
    repo.setLastPageText("x".repeat(30_000));
    expect(repo.getLastPageText()?.length).toBe(24000);
  });
  it("clearActiveProfile:清 ACTIVE_PROFILE + LAST_PAGE_TEXT,但保留 ACTIVE_SESSION", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.setLastPageText("text");
    repo.createSession("对话");

    repo.clearActiveProfile();

    expect(repo.getActiveProfileId()).toBeNull();
    expect(repo.getLastPageText()).toBeNull();
    // ACTIVE_SESSION 没清 —— 用户可能想继续对话
    expect(repo.getActiveSessionId()).not.toBeNull();
  });
});

// ---- 15. listAll* 全量读取(数据搬迁用) ----

describe("listAll* 全量读取(过渡期迁移用,迁移稳定后会删)", () => {
  it("listAllProfiles / listAllDiagnoses / listAllStrategies:跨档案全量读", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveProfile(mkPersonalProfile({ id: "p-2" }));
    repo.saveDiagnosis({
      id: "d-1",
      profileId: "p-1",
      line: "product",
      readiness: "ready",
      summary: "x",
      issues: [],
      createdAt: 1000,
    });
    repo.saveStrategy(mkStrategy("p-1", { id: "s-1" }));
    repo.saveStrategy(mkStrategy("p-2", { id: "s-2" }));

    // ghost default profile id 在 data JSON 里(undefined),用 contains 风格断言
    const allProfileIds = repo.listAllProfiles().map((p) => p.id);
    expect(allProfileIds).toContain("p-1");
    expect(allProfileIds).toContain("p-2");
    expect(allProfileIds).toContain(undefined);
    expect(repo.listAllDiagnoses()).toHaveLength(1);
    expect(repo.listAllStrategies().map((s) => s.id).sort()).toEqual(["s-1", "s-2"]);
  });
  it("listAllPlans / listAllPlanTasks:跨档案 + plan 不带 profileId 过滤", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveStrategy(mkStrategy("p-1", { id: "s-1" }));
    repo.savePlan(
      { id: "plan-1", strategyId: "s-1", startDate: "2026-01-01", days: 30, createdAt: Date.now() },
      [
        {
          id: "t-1",
          planId: "plan-1",
          date: "2026-01-01",
          channel: "xiaohongshu",
          format: "note",
          topic: "t",
          goal: "g",
          status: "todo",
        },
        {
          id: "t-2",
          planId: "plan-1",
          date: "2026-01-02",
          channel: "zhihu",
          format: "answer",
          topic: "t2",
          goal: "g",
          status: "todo",
        },
      ],
    );

    expect(repo.listAllPlans()).toHaveLength(1);
    expect(repo.listAllPlanTasks()).toHaveLength(2);
  });
  it("listAllContents / listAllAssets / listAllPublishes / listAllMetrics / listAllReviews", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    sqlite.prepare("INSERT INTO plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('t-1','plan','p-1','2026-10-14','xiaohongshu','note','作品','推广','ready')").run();
    repo.saveContent({
      id: "c-1",
      channel: "xiaohongshu",
      format: "note",
      variants: [{ id: "v", title: "t", body: "b", hashtags: [] }],
      usedAssetIds: [],
      createdAt: Date.now(),
    });
    repo.addAsset({
      id: "a-1",
      kind: "real",
      type: "text",
      title: "asset",
      tags: [],
      createdAt: Date.now(),
    });
    repo.addPublishRecord({
      id: "pr-1",
      taskId: "t-1",
      channel: "xiaohongshu",
      url: "u",
      publishedAt: Date.now(),
    });
    repo.addMetricEntry({
      id: "m-1",
      publishRecordId: "pr-1",
      capturedAt: Date.now(),
      views: 100,
      likes: 5,
    } as MetricEntry);
    repo.saveWeeklyReview({
      id: "w-1",
      weekStart: "2026-01-01",
      summary: "x",
      findings: [],
      decisions: [],
      nextWeekFocus: "y",
      createdAt: Date.now(),
    });

    expect(repo.listAllContents()).toHaveLength(1);
    expect(repo.listAllAssets()).toHaveLength(1);
    expect(repo.listAllPublishes()).toHaveLength(1);
    expect(repo.listAllMetrics()).toHaveLength(1);
    expect(repo.listAllReviews()).toHaveLength(1);
  });
  it("listAllChatSessions / listAllChatMessages:跨档案全量(本地镜像用)", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.saveProfile(mkPersonalProfile({ id: "p-2" }));
    const s1 = repo.createSession("p-1 会话");
    const s2 = repo.createSession("p-2 会话");
    repo.addChatMessage(s1.id, "user", "hi");
    repo.addChatMessage(s2.id, "user", "hello");

    expect(repo.listAllChatSessions().map((s) => s.id).sort()).toEqual([s1.id, s2.id].sort());
    expect(repo.listAllChatMessages()).toHaveLength(2);
  });
});

// ---- 16. purgeExpiredAssets 边缘 case ----

describe("purgeExpiredAssets 边缘", () => {
  it("0 条过期:返回 0,DB 无变化", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    repo.addAsset({
      id: "a-fresh",
      kind: "real",
      type: "text",
      title: "fresh",
      tags: [],
      createdAt: Date.now(),
    });
    repo.deleteAsset("a-fresh");
    expect(repo.purgeExpiredAssets()).toBe(0);
    expect(
      sqlite.prepare(`SELECT COUNT(*) as n FROM assets`).get() as { n: number },
    ).toEqual({ n: 1 });
  });
  it("filePath 不存在(文件被外部删了):不抛错,DB 行仍物理删", () => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    const now = Date.now();
    const day = 86_400_000;
    repo.addAsset({
      id: "a-orphan",
      kind: "real",
      type: "image",
      title: "missing file",
      tags: [],
      filePath: "/tmp/this-file-does-not-exist-xyz.png",
      createdAt: now - 30 * day,
    });
    repo.deleteAsset("a-orphan");
    sqlite.prepare(`UPDATE assets SET deleted_at = ? WHERE id = ?`).run(now - 30 * day, "a-orphan");

    // 不抛错,DB 行物理删
    expect(() => repo.purgeExpiredAssets()).not.toThrow();
    expect(
      sqlite.prepare(`SELECT COUNT(*) as n FROM assets`).get() as { n: number },
    ).toEqual({ n: 0 });
  });
});

// ---- 17. PR-F:listPendingCommentFollowups + applyCommentFollowup(事务 + 幂等) ----

/**
 * 评审 PR-F 数据完整性:「应用一条跟进草稿」必须把 note_comments.ai_reply 与
 * comment_followups.applied_at 一起更新,任一失败 → 整笔回滚;
 * 重复应用必须幂等返 inserted=false,不再覆盖 ai_reply。
 */
describe("PR-F:listPendingCommentFollowups + applyCommentFollowup", () => {
  /** 直接插一行 followup(绕过 addCommentFollowup 同日 unique 的限制) */
  function insertFollowupDirect(row: {
    id: string;
    profileId: string;
    recordId: string;
    commentId: string;
    channel: Channel;
    draft: string;
    disclaimer: string;
    draftedAt: number;
    draftedAtDate: number;
    appliedAt: number | null;
  }): void {
    sqlite
      .prepare(
        `INSERT INTO comment_followups(id, profile_id, record_id, comment_id, channel, draft, disclaimer, drafted_at, drafted_at_date, applied_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.profileId,
        row.recordId,
        row.commentId,
        row.channel,
        row.draft,
        row.disclaimer,
        row.draftedAt,
        row.draftedAtDate,
        row.appliedAt,
        Date.now(),
      );
  }

  beforeEach(() => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
  });

  it("listPendingCommentFollowups: 只返 applied_at IS NULL,按 draftedAt desc", () => {
    insertFollowupDirect({
      id: "f-1",
      profileId: "p-1",
      recordId: "r-1",
      commentId: "c-1",
      channel: "xiaohongshu",
      draft: "旧草稿",
      disclaimer: "",
      draftedAt: 1_000,
      draftedAtDate: 0,
      appliedAt: null,
    });
    insertFollowupDirect({
      id: "f-2",
      profileId: "p-1",
      recordId: "r-1",
      commentId: "c-2",
      channel: "xiaohongshu",
      draft: "新草稿",
      disclaimer: "",
      draftedAt: 3_000,
      draftedAtDate: 1,
      appliedAt: null,
    });
    insertFollowupDirect({
      id: "f-3",
      profileId: "p-1",
      recordId: "r-1",
      commentId: "c-3",
      channel: "xiaohongshu",
      draft: "已应用",
      disclaimer: "",
      draftedAt: 2_000,
      draftedAtDate: 1,
      appliedAt: 2_500, // 已应用 → 过滤掉
    });
    const pending = repo.listPendingCommentFollowups();
    expect(pending.map((f) => f.id)).toEqual(["f-2", "f-1"]); // draftedAt desc,已应用不进
  });

  it("applyCommentFollowup happy path: 写回 note_comments.ai_reply + 标记 followup.applied_at,事务原子", () => {
    repo.addComment({
      recordId: "r-1",
      authorId: "u-1",
      authorName: "路人甲",
      content: "求链接",
      publishedAt: Date.now(),
      likes: 0,
      source: "manual",
      isHighIntent: true,
    });
    const cmt = sqlite.prepare(`SELECT id FROM note_comments LIMIT 1`).get() as { id: string };
    insertFollowupDirect({
      id: "f-1",
      profileId: "p-1",
      recordId: "r-1",
      commentId: cmt.id,
      channel: "xiaohongshu",
      draft: "AI 回复正文",
      disclaimer: "请人工复核",
      draftedAt: Date.now(),
      draftedAtDate: Math.floor(Date.now() / 86_400_000),
      appliedAt: null,
    });

    const r = repo.applyCommentFollowup("f-1");
    expect(r.inserted).toBe(true);
    expect(r.followup?.appliedAt).not.toBeNull();

    // 两张表都被更新
    const cmtRow = sqlite.prepare(`SELECT ai_reply FROM note_comments WHERE id = ?`).get(cmt.id) as {
      ai_reply: string | null;
    };
    expect(cmtRow.ai_reply).toBe("AI 回复正文");
    const fupRow = sqlite
      .prepare(`SELECT applied_at FROM comment_followups WHERE id = ?`)
      .get("f-1") as { applied_at: number | null };
    expect(fupRow.applied_at).not.toBeNull();
  });

  it("applyCommentFollowup 重复应用: inserted=false,ai_reply 不被覆盖(幂等)", () => {
    repo.addComment({
      recordId: "r-1",
      authorId: "u-1",
      authorName: "路人甲",
      content: "求链接",
      publishedAt: Date.now(),
      likes: 0,
      source: "manual",
      isHighIntent: true,
    });
    const cmt = sqlite.prepare(`SELECT id FROM note_comments LIMIT 1`).get() as { id: string };
    insertFollowupDirect({
      id: "f-1",
      profileId: "p-1",
      recordId: "r-1",
      commentId: cmt.id,
      channel: "xiaohongshu",
      draft: "v1 草稿",
      disclaimer: "",
      draftedAt: Date.now(),
      draftedAtDate: Math.floor(Date.now() / 86_400_000),
      appliedAt: null,
    });

    // 第一次应用
    expect(repo.applyCommentFollowup("f-1").inserted).toBe(true);
    const firstApplied = (
      sqlite.prepare(`SELECT applied_at FROM comment_followups WHERE id = ?`).get("f-1") as {
        applied_at: number;
      }
    ).applied_at;

    // 用户在 UI 改草稿(模拟),再点「应用」
    sqlite.prepare(`UPDATE note_comments SET ai_reply = ? WHERE id = ?`).run("用户手动改的", cmt.id);

    // 第二次应用(applied_at 已非 null)
    const r2 = repo.applyCommentFollowup("f-1");
    expect(r2.inserted).toBe(false);
    expect(r2.followup?.appliedAt).toBe(firstApplied); // applied_at 没变

    // ai_reply 不被 v1 草稿覆盖
    const cmtRow = sqlite.prepare(`SELECT ai_reply FROM note_comments WHERE id = ?`).get(cmt.id) as {
      ai_reply: string | null;
    };
    expect(cmtRow.ai_reply).toBe("用户手动改的");
  });

  it("applyCommentFollowup 不存在 id: inserted=false, followup=null,无副作用", () => {
    const r = repo.applyCommentFollowup("f-nonexistent");
    expect(r.inserted).toBe(false);
    expect(r.followup).toBeNull();
    // comment_followups 表无任何新行
    expect(
      sqlite.prepare(`SELECT COUNT(*) as n FROM comment_followups`).get() as { n: number },
    ).toEqual({ n: 0 });
  });
});

describe("媒体账号的同意版本(#340)", () => {
  // 为什么要这组往返测试:`listMediaAccounts` 是**逐字段重建**对象(.map() 手写字段表),
  // 而服务端 GET 是整行返回 —— 前者漏字段是**静默**的(类型上 consentVersion 是选填,
  // 不会有编译错误),表现是「云端模式有版本、本地模式没有」。而这套判定又依赖版本
  // (无版本 = 版本未知 = 不重新征求同意),漏了会静默退化成「永不重签」。
  beforeEach(() => {
    repo.saveProfile(mkProfile({ id: "p-1" }));
  });

  const base = {
    profileId: "p-1",
    channel: "xiaohongshu" as Channel,
    displayName: "主号",
    profileUrl: null,
    lastHealthCheckAt: null,
    consecutiveFailures: 0,
    autoDisabled: false,
  };

  it("addMediaAccount 写入的版本能原样读回", () => {
    repo.addMediaAccount({
      ...base,
      consentAt: 1_700_000_000_000,
      consentVersion: "GRAVITY-AUTOPUB-RA-001@v2.1",
    });
    const [a] = repo.listMediaAccounts();
    expect(a.consentVersion).toBe("GRAVITY-AUTOPUB-RA-001@v2.1");
    expect(a.consentAt).toBe(1_700_000_000_000);
  });

  it("不带版本建号 → 读回严格 null(不是 undefined)", () => {
    // 渲染层判的 `=== null` 与本地返回 undefined 会漏判;这条把返回值口径钉死
    repo.addMediaAccount({ ...base, consentAt: 1 });
    const [a] = repo.listMediaAccounts();
    expect(a.consentVersion).toBeNull();
  });

  it("updateMediaAccount 能重签:时间戳与版本在同一次更新里落库", () => {
    // ReviewCenter 的重签路径全靠它。两个字段必须一次写完 —— 只写时间戳会留下
    // 「有戳无版本」= 版本未知 = 永不过期,用户以为重签成功其实没有。
    repo.addMediaAccount({ ...base, consentAt: 1, consentVersion: "GRAVITY-AUTOPUB-RA-001@v1.0" });
    const [before] = repo.listMediaAccounts();
    expect(before.consentVersion).toBe("GRAVITY-AUTOPUB-RA-001@v1.0");

    repo.updateMediaAccount(before.id, {
      consentAt: 2,
      consentVersion: "GRAVITY-AUTOPUB-RA-001@v2.1",
    });

    const [after] = repo.listMediaAccounts();
    expect(after.consentAt).toBe(2);
    expect(after.consentVersion).toBe("GRAVITY-AUTOPUB-RA-001@v2.1");
  });

  it("updateMediaAccount 不传版本时,不清空已存的版本", () => {
    // 白名单若被写成无条件 set,别的更新(改别名、刷粉丝数)会把同意凭据抹掉
    repo.addMediaAccount({
      ...base,
      consentAt: 1,
      consentVersion: "GRAVITY-AUTOPUB-RA-001@v2.1",
    });
    const [before] = repo.listMediaAccounts();

    repo.updateMediaAccount(before.id, { displayName: "改了别名" });

    const [after] = repo.listMediaAccounts();
    expect(after.displayName).toBe("改了别名");
    expect(after.consentVersion).toBe("GRAVITY-AUTOPUB-RA-001@v2.1");
  });
});

 describe('平台删除确认', () => {
   function seed(deletedAt: number | null = null) {
     repo.saveProfile(mkProfile());
     sqlite.prepare("INSERT INTO plan_tasks (id, plan_id, profile_id, date, channel, format, topic, goal, status) VALUES ('delete-task', 'plan', 'p-1', '2026-10-08', 'zhihu', 'article', '试', '测试', 'published')").run();
     sqlite.prepare("INSERT INTO publish_records (id, task_id, profile_id, channel, url, published_at, deleted_at) VALUES ('delete-record', 'delete-task', 'p-1', 'zhihu', 'https://zhuanlan.zhihu.com/p/2091505476714369252', 1, ?)").run(deletedAt);
   }
   it('知乎确认删除后任务退回 ready，并保留历史记录', () => {
     seed(); repo.confirmPublishDeleted('delete-record');
     expect(sqlite.prepare("SELECT status FROM plan_tasks WHERE id='delete-task'").get()).toEqual({ status: 'ready' });
     expect(sqlite.prepare("SELECT deleted_at, deletion_confirmed_by FROM publish_records WHERE id='delete-record'").get()).toEqual({ deleted_at: expect.any(Number), deletion_confirmed_by: 'user' });
   });
   it('已标删除但任务仍已发布时，重复确认修复任务状态且保留原删除时间', () => {
     seed(123); repo.confirmPublishDeleted('delete-record');
     expect(sqlite.prepare("SELECT status FROM plan_tasks WHERE id='delete-task'").get()).toEqual({ status: 'ready' });
     expect(sqlite.prepare("SELECT deleted_at FROM publish_records WHERE id='delete-record'").get()).toEqual({ deleted_at: 123 });
   });
   it('任务另有有效作品时不退回待发布', () => {
     seed();
     sqlite.prepare("INSERT INTO publish_records (id, task_id, profile_id, channel, url, published_at) VALUES ('other-record', 'delete-task', 'p-1', 'zhihu', 'https://zhuanlan.zhihu.com/p/2', 2)").run();
     repo.confirmPublishDeleted('delete-record');
     expect(sqlite.prepare("SELECT status FROM plan_tasks WHERE id='delete-task'").get()).toEqual({ status: 'published' });
   });
 });

describe('发布与指标的本地工作空间隔离', () => {
 function seedBoundary() {
  repo.saveProfile(mkProfile());
  sqlite.prepare("INSERT INTO plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('foreign-task','plan','other','2026-10-14','zhihu','article','其他空间选题','推广','ready')").run();
  sqlite.prepare("INSERT INTO publish_records (id,task_id,profile_id,channel,url,published_at) VALUES ('foreign-record','foreign-task','other','zhihu','https://zhuanlan.zhihu.com/p/123',1)").run();
  sqlite.prepare("INSERT INTO metric_entries (id,publish_record_id,profile_id,captured_at,data) VALUES ('foreign-metric','foreign-record','other',1,'{\"views\":999}')").run();
 }
 it('其他空间任务与历史不可读或改写，补录不能关联其他空间任务', () => {
  seedBoundary();
  expect(repo.listPublishRecordsForTask('foreign-task')).toEqual([]);
  expect(repo.getPlanTask('foreign-task')).toBeNull();
  repo.setTaskStatus('foreign-task', 'published');
  expect(sqlite.prepare("SELECT status FROM plan_tasks WHERE id='foreign-task'").get()).toEqual({status:'ready'});
  expect(() => repo.addPublishRecord({id:'bad',taskId:'foreign-task',channel:'zhihu',url:'https://zhuanlan.zhihu.com/p/456',publishedAt:2})).toThrow('任务');
 });
 it('其他空间指标不可读取或写入，删除不会影响其他空间台账', () => {
  seedBoundary();
  expect(repo.listMetricEntries('foreign-record')).toEqual([]);
  expect(() => repo.addMetricEntry({id:'bad-metric',publishRecordId:'foreign-record',capturedAt:2,views:1})).toThrow('作品');
  repo.deletePublishRecord('foreign-record');
  expect(sqlite.prepare("SELECT id FROM publish_records WHERE id='foreign-record'").get()).toBeDefined();
  expect(sqlite.prepare("SELECT id FROM metric_entries WHERE id='foreign-metric'").get()).toBeDefined();
 });
 it('旧异常关联的总览不暴露其他空间任务与指标', () => {
  seedBoundary();
  sqlite.prepare("INSERT INTO publish_records (id,task_id,profile_id,channel,url,published_at) VALUES ('legacy','foreign-task','p-1','zhihu','https://zhuanlan.zhihu.com/p/456',2)").run();
  sqlite.prepare("INSERT INTO metric_entries (id,publish_record_id,profile_id,captured_at,data) VALUES ('leaked','legacy','other',2,'{\"views\":999}')").run();
  const overview = repo.listPublishOverview();
  expect(overview).toHaveLength(1); expect(overview[0].task).toBeNull(); expect(overview[0].latestMetric).toBeNull();
 });
 it('当前空间外部作品正常保存，指标可读，删除原子清理指标与队列关联', () => {
  seedBoundary();
  const account = repo.addMediaAccount({profileId:'p-1',channel:'zhihu',displayName:'当前账号',profileUrl:'https://www.zhihu.com/people/test',lastHealthCheckAt:null,consentAt:null,consecutiveFailures:0,autoDisabled:false});
  const record = {id:'own-record',taskId:`external:${account.id}:123`,accountId:account.id,channel:'zhihu' as const,source:'external' as const,platformNoteId:'123',url:'https://zhuanlan.zhihu.com/p/123',publishedAt:2};
  repo.addPublishRecord(record);
  repo.addMetricEntry({id:'own-metric',publishRecordId:record.id,capturedAt:3,views:1});
  expect(repo.listMetricEntries(record.id).map(e=>e.id)).toEqual(['own-metric']);
  expect(repo.listPublishOverview()[0].record.source).toBe('external');
  sqlite.prepare("INSERT INTO publish_jobs (id,task_id,profile_id,account_id,channel,status,scheduled_at,payload,created_at,publish_record_id) VALUES ('own-job','external','p-1',?,'zhihu','published',1,'{}',1,'own-record')").run(account.id);
  repo.deletePublishRecord(record.id);
  expect(repo.listMetricEntries(record.id)).toEqual([]);
  expect(sqlite.prepare("SELECT publish_record_id FROM publish_jobs WHERE id='own-job'").get()).toEqual({publish_record_id:null});
  expect(sqlite.prepare("SELECT id FROM publish_records WHERE id='foreign-record'").get()).toBeDefined();
 });
 it('入队核对任务和账号归属，状态更新不能跨空间关联作品', () => {
  seedBoundary();
  const account = repo.addMediaAccount({profileId:'p-1',channel:'zhihu',displayName:'当前账号',profileUrl:null,lastHealthCheckAt:null,consentAt:null,consecutiveFailures:0,autoDisabled:false});
  const input = {taskId:'foreign-task',accountId:account.id,payload:{title:'作品',body:'正文',hashtags:[],coverPaths:[],variantId:'v'}};
  expect(()=>repo.addPublishJob(input)).toThrow('任务');
  sqlite.prepare("INSERT INTO plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('own-task','plan','p-1','2026-10-14','zhihu','article','作品','推广','ready')").run();
  sqlite.prepare("INSERT INTO media_accounts (id,profile_id,channel,display_name,created_at) VALUES ('foreign-account','other','zhihu','其他账号',1)").run();
  expect(()=>repo.addPublishJob({...input,taskId:'own-task',accountId:'foreign-account'})).toThrow('账号');
  const job = repo.addPublishJob({...input,taskId:'own-task'});
  expect(()=>repo.updatePublishJobStatus(job.id,{publishRecordId:'foreign-record'})).toThrow('作品');
  const later=Date.now()+3600000;
  repo.changePublishSchedule(job.id,later);
  expect(repo.listPublishJobs().find(j=>j.id===job.id)?.scheduledAt).toBe(later);
  expect(()=>repo.updatePublishJobStatus(job.id,{status:'uploading'})).toThrow('排期');
  expect(()=>repo.changePublishSchedule(job.id,0)).toThrow('未来');
  repo.changePublishSchedule(job.id,null);
  expect(repo.listPublishJobs().some(j=>j.id===job.id)).toBe(false);

  repo.setTaskStatus('own-task','skipped');
  expect(()=>repo.addPublishJob({...input,taskId:'own-task'})).toThrow('跳过');
 });
});

describe('适配器人工核对的本地事务',()=>{
 const url='https://www.xiaohongshu.com/explore/675000000000000000000001';
 function pendingJob(){
  repo.saveProfile(mkProfile());
  sqlite.prepare("INSERT INTO plan_tasks (id,plan_id,profile_id,date,channel,format,topic,goal,status) VALUES ('recover-task','plan','p-1','2026-10-14','xiaohongshu','note','作品','推广','review')").run();
  sqlite.prepare("INSERT INTO publish_jobs (id,task_id,profile_id,account_id,channel,status,scheduled_at,payload,created_at) VALUES ('recover-job','recover-task','p-1','a','xiaohongshu','waiting_user_action',1,?,1)").run(JSON.stringify({title:'作品',variantId:'v',body:'正文',hashtags:[],coverPaths:[]}));
 }
 it('确认补录后任务与计划都已发布，重复点击不产生第二条记录',()=>{
  pendingJob();repo.recoverAdapterPublish('recover-job',{outcome:'published',confirmed:true,url});repo.recoverAdapterPublish('recover-job',{outcome:'published',confirmed:true,url});
  expect(repo.listPublishRecordsForTask('recover-task')).toHaveLength(1);expect(repo.getPlanTask('recover-task')?.status).toBe('published');expect(repo.listPublishJobs()[0].status).toBe('published');
 });
 it('普通重试不能跳过核对，成功凭据阻止未发布恢复',()=>{
  pendingJob();expect(()=>repo.updatePublishJobStatus('recover-job',{status:'queued'})).toThrow('核对');
  storage.setSetting('publish_receipt:recover-job',url);expect(()=>repo.recoverAdapterPublish('recover-job',{outcome:'not_published',confirmed:true})).toThrow('凭据');
 });
 it('记录插入冲突时回滚任务和计划，不关联其他记录',()=>{
  pendingJob();sqlite.prepare("INSERT INTO publish_records (id,task_id,profile_id,channel,url,published_at) VALUES ('pub_recovery_recover-job','different','p-1','xiaohongshu',?,1)").run(url);
  expect(()=>repo.recoverAdapterPublish('recover-job',{outcome:'published',confirmed:true,url})).toThrow();
  expect(repo.listPublishJobs()[0].status).toBe('waiting_user_action');expect(repo.getPlanTask('recover-task')?.status).toBe('review');
 });
 it('非当前工作空间任务不能通过通用状态更新或恢复修改',()=>{
  pendingJob();repo.saveProfile(mkProfile({id:'other'}));
  expect(()=>repo.updatePublishJobStatus('recover-job',{status:'queued'})).toThrow('工作空间');
  expect(()=>repo.recoverAdapterPublish('recover-job',{outcome:'not_published',confirmed:true})).toThrow('工作空间');
 });
 it('旧越界关联不能恢复，已跳过任务不可重排，成功补录保留跳过状态',()=>{
  pendingJob();
  sqlite.prepare("UPDATE plan_tasks SET profile_id='other' WHERE id='recover-task'").run();
  expect(()=>repo.recoverAdapterPublish('recover-job',{outcome:'not_published',confirmed:true})).toThrow('任务');
  sqlite.prepare("UPDATE plan_tasks SET profile_id='p-1',status='skipped' WHERE id='recover-task'").run();
  expect(()=>repo.recoverAdapterPublish('recover-job',{outcome:'not_published',confirmed:true})).toThrow('跳过');
  repo.recoverAdapterPublish('recover-job',{outcome:'published',confirmed:true,url});
  expect(repo.getPlanTask('recover-task')?.status).toBe('skipped');
 });
});

describe('原计划任务批量修订',()=>{
 function seed(){
  repo.saveProfile(mkProfile());repo.saveStrategy(mkStrategy('p-1',{id:'s-1'}));
  const tasks:PlanTask[]=['a','b'].map(id=>({id,planId:'plan',date:'2026-10-22',channel:'zhihu',format:'answer',topic:'原选题',goal:'原目标',status:'review',contentId:'content-'+id}));
  repo.savePlan({id:'plan',strategyId:'s-1',startDate:'2026-10-01',days:30,createdAt:1},tasks);
  return tasks;
 }
 it('更新同一任务并保留文案关联及未选任务',()=>{
  const [task]=seed();repo.revisePlanTasks('plan','p-1',[{taskId:task.id,expectedRevision:planTaskRevision(task),changes:{topic:'新选题',angle:'新角度'}}]);
  expect(repo.getPlanTask('a')).toMatchObject({topic:'新选题',contentId:'content-a',status:'review',planId:'plan'});
  expect(repo.getPlanTask('b')?.topic).toBe('原选题');expect(repo.listPlanTasks('plan')).toHaveLength(2);
 });
 it('任一任务冲突整批回滚；拒绝跨档案与已发布任务',()=>{
  const tasks=seed();const updates=tasks.map(task=>({taskId:task.id,expectedRevision:planTaskRevision(task),changes:{topic:'新选题'}}));
  updates[1].expectedRevision='stale';expect(()=>repo.revisePlanTasks('plan','p-1',updates)).toThrow('已变更');
  expect(repo.getPlanTask('a')?.topic).toBe('原选题');
  expect(()=>repo.revisePlanTasks('plan','other',updates)).toThrow('切换');
  repo.setTaskStatus('a','published');expect(()=>repo.revisePlanTasks('plan','p-1',[updates[0]])).toThrow('已完成');
 });
});


describe("计划保存原子性与工作空间隔离", () => {
  const plan = { id: "atomic-plan", strategyId: "s-1", profileId: "p-1", startDate: "2026-10-21", days: 30, createdAt: 1 };
  const task: PlanTask = { id: "atomic-task", planId: plan.id, profileId: "p-1", date: "2026-10-21", channel: "xiaohongshu", format: "note", topic: "选题", goal: "曝光", status: "todo" };
  beforeEach(() => { repo.saveProfile(mkProfile()); repo.saveStrategy(mkStrategy("p-1")); });
  it("每周追加保留旧草稿、已发布任务与计划身份", () => {
    repo.savePlan(plan,[{...task,status:'review',contentId:'draft'}]);
    repo.savePlan(plan,[{...task,id:'next-week',date:'2026-11-01'}]);
    expect(repo.listPlanTasks(plan.id)).toHaveLength(2);
    expect(repo.getPlanTask(task.id)).toMatchObject({status:'review',contentId:'draft'});
    expect(repo.getActivePlanBundle()?.plan.id).toBe(plan.id);
    expect(()=>repo.savePlan(plan,[{...task,id:'failed-batch'},task])).toThrow();
    expect(repo.getPlanTask('failed-batch')).toBeNull();
  });
  it("第二条任务失败回滚整份计划和第一条任务", () => {
    expect(() => repo.savePlan(plan, [task, task])).toThrow();
    expect(repo.getLatestPlan("s-1")).toBeNull();
    expect(repo.listPlanTasks(plan.id)).toEqual([]);
    expect(() => repo.savePlan(plan, [task])).not.toThrow();
  });
  it("拒绝过时档案、其他策略和混入的其他计划任务", () => {
    expect(() => repo.savePlan({ ...plan, profileId: "other" }, [task])).toThrow("工作空间");
    expect(() => repo.savePlan(plan, [{ ...task, profileId: "other" }])).toThrow("工作空间");
    expect(() => repo.savePlan(plan, [{ ...task, planId: "other" }])).toThrow("计划");
    repo.saveProfile(mkProfile({ id: "other" }));
    expect(() => repo.savePlan({ ...plan, profileId: "other" }, [])).toThrow("策略");
  });
});


describe("计划任务工作空间与关联校验", () => {
  it("切换空间后计划、任务列表和单项不可读取或更新", () => {
    repo.saveProfile(mkProfile());
    repo.saveStrategy(mkStrategy("p-1"));
    repo.savePlan({ id: "pl", strategyId: "s-1", startDate: "2026-10-21", days: 1, createdAt: 1 }, [
      { id: "t", planId: "pl", date: "2026-10-21", channel: "xiaohongshu", format: "note", topic: "主题", goal: "目标", status: "todo" },
    ]);
    expect(repo.listPlanTasks("pl")).toHaveLength(1);
    expect(() => repo.setTaskStatus("t", "invalid" as PlanTask["status"])).toThrow("任务状态不合法");
    for (const [id, taskId] of [["missing", "t"], ["other-task", "other"]]) {
      if (id !== "missing") repo.saveContent({ id, taskId, channel: "xiaohongshu", format: "note", variants: [], usedAssetIds: [], createdAt: 1 });
      expect(() => repo.setTaskStatus("t", "ready", id)).toThrow("内容不属于该任务");
    }
    expect(repo.getPlanTask("t")?.status).toBe("todo");
    repo.saveProfile(mkProfile({ id: "p-2" }));
    repo.saveContent({ id: "foreign", taskId: "t", channel: "xiaohongshu", format: "note", variants: [], usedAssetIds: [], createdAt: 1 });
    expect(() => repo.confirmStrategy("s-1")).toThrow();
    expect(repo.getLatestStrategy("p-1")?.confirmedAt).toBeUndefined();
    expect(repo.getLatestPlan("s-1")).toBeNull();
    expect(repo.listPlanTasks("pl")).toEqual([]);
    expect(repo.getPlanTask("t")).toBeNull();
    repo.setTaskStatus("t", "published");
    repo.switchProfile("p-1");
    expect(() => repo.setTaskStatus("t", "ready", "foreign")).toThrow("内容不属于该任务");
    expect(repo.getPlanTask("t")?.status).toBe("todo");
    repo.clearActiveProfile();
    expect(() => repo.confirmStrategy("s-1")).toThrow();
    expect(repo.getLatestStrategy("p-1")?.confirmedAt).toBeUndefined();
    expect(repo.getLatestPlan("s-1")).toBeNull();
    expect(repo.listPlanTasks("pl")).toEqual([]);
  });
});

describe('单条任务删除与换题',()=>{
 function seedManaged(){
  repo.saveProfile(mkProfile());repo.saveStrategy(mkStrategy('p-1',{id:'s-1'}));
  const tasks:PlanTask[]=['managed-a','managed-b'].map(id=>({id,planId:'managed-plan',date:'2026-10-26',channel:'zhihu',format:'article',topic:'原主题',goal:'获客',status:'review'}));
  repo.savePlan({id:'managed-plan',strategyId:'s-1',startDate:'2026-10-26',days:30,createdAt:1},tasks);return tasks;
 }
 const input=(task:PlanTask)=>({taskId:task.id,profileId:'p-1',expectedRevision:planTaskRevision(task)});
 it('只删除所选任务，其他任务与素材保留',()=>{
  const [a,b]=seedManaged();repo.addAsset({id:'kept-asset',kind:'real',type:'text',title:'依据',body:'真实资料',taskId:a.id,tags:[],createdAt:1});
  repo.mutateSingleTask(input(a));expect(repo.getPlanTask(a.id)).toBeNull();expect(repo.getPlanTask(b.id)).toBeTruthy();expect(repo.listAssets().some(a=>a.id==='kept-asset')).toBe(true);
 });
 it('换题事务插入新任务，日期平台保持，内容关联不沿用',()=>{
  const [a]=seedManaged();const replacement={id:'managed-new',topic:'新主题',angle:'新角度',goal:'验证场景'};
  expect(repo.mutateSingleTask({...input(a),replacement})).toEqual({taskId:replacement.id});
  expect(repo.getPlanTask(a.id)).toBeNull();expect(repo.getPlanTask(replacement.id)).toMatchObject({date:a.date,channel:a.channel,topic:'新主题',status:'todo',contentId:undefined});expect(repo.listPlanTasks(a.planId)).toHaveLength(2);
 });
 it('新编号冲突时整笔回滚，原任务不丢',()=>{
  const [a,b]=seedManaged();expect(()=>repo.mutateSingleTask({...input(a),replacement:{id:b.id,topic:'新主题',angle:'新角度',goal:'验证'}})).toThrow();expect(repo.getPlanTask(a.id)).toBeTruthy();
 });
 it('阻止跨空间、陈旧版本和发布中任务删除',()=>{
  const [a]=seedManaged();expect(()=>repo.mutateSingleTask({...input(a),profileId:'other'})).toThrow('切换');expect(()=>repo.mutateSingleTask({...input(a),expectedRevision:'stale'})).toThrow('已变更');
  sqlite.prepare("INSERT INTO publish_jobs (id,task_id,profile_id,account_id,channel,status,scheduled_at,payload,created_at) VALUES ('managed-job',?,'p-1','a','zhihu','queued',1,'{}',1)").run(a.id);
  expect(()=>repo.mutateSingleTask(input(a))).toThrow('发布流程');expect(repo.getPlanTask(a.id)).toBeTruthy();
 });
});


describe("同一账号下的档案复用媒体连接", () => {
  function seed() {
    repo.saveProfile(mkProfile({ id: "p-1" }));
    const a = repo.addMediaAccount({ profileId: "p-1", channel: "zhihu", displayName: "已有账号", profileUrl: "https://www.zhihu.com/people/shared", lastHealthCheckAt: 123, consentAt: 1, consecutiveFailures: 0, autoDisabled: false });
    repo.updateMediaAccount(a.id, { followerCount: 42, lastStatsSyncAt: 100 });
    repo.saveProfile(mkProfile({ id: "p-2" }));
    return a;
  }
  it("新档案不自动关联；显式选择复用原 ID、状态和数据，解除不会删除连接", () => {
    const a = seed();
    expect(repo.listMediaAccounts()).toEqual([]);
    expect(repo.listMediaAccounts("all")[0]).toMatchObject({ id: a.id, linkedToProfile: false });
    repo.linkMediaAccount(a.id, "link");
    expect(repo.listMediaAccounts()[0]).toMatchObject({ id: a.id, profileId: "p-2", linkedToProfile: true, lastHealthCheckAt: 123, followerCount: 42 });
    expect(repo.listAccountStatSnapshots(a.id)).toHaveLength(1);
    repo.linkMediaAccount(a.id, "unlink");
    expect(repo.listMediaAccounts()).toEqual([]);
    expect(repo.listMediaAccounts("all")).toHaveLength(1);
    repo.switchProfile("p-1");
    expect(repo.listMediaAccounts()[0].id).toBe(a.id);
    repo.linkMediaAccount(a.id, "unlink");
    expect(repo.listMediaAccounts()).toEqual([]);
    repo.linkMediaAccount(a.id, "link");
    expect(repo.listMediaAccounts()[0].id).toBe(a.id);
  });
  it("默认账号按档案和平台独立，切换默认只改变新任务选择", () => {
    const a = seed();
    const b = repo.addMediaAccount({ ...a, profileId: "p-2", displayName: "第二个账号" });
    repo.linkMediaAccount(a.id, "default");
    expect(repo.listMediaAccounts().find(x => x.id === a.id)?.isDefault).toBe(true);
    repo.linkMediaAccount(b.id, "default");
    expect(repo.listMediaAccounts().filter(x => x.isDefault).map(x => x.id)).toEqual([b.id]);
    repo.switchProfile("p-1");
    expect(repo.listMediaAccounts()[0].isDefault).toBe(false);
  });
  it("未关联账号不能更新；未知连接不能关联；共享连接不能被原档案真删", () => {
    const a = seed();
    expect(() => repo.updateMediaAccount(a.id, { displayName: "错改" })).toThrow("账号不属于当前档案");
    expect(() => repo.linkMediaAccount("missing", "link")).toThrow("账号不存在");
    repo.linkMediaAccount(a.id, "link");
    repo.switchProfile("p-1");
    expect(() => repo.deleteMediaAccount(a.id)).toThrow("请使用解除关联");
  });
  it("待处理发布任务阻止解除；终态记录保留且其他档案的任务不阻止本档案解除", () => {
    const a = seed();
    repo.linkMediaAccount(a.id, "link");
    db.insert(schema.publishJobs).values({ id: "busy-share", taskId: "task", profileId: "p-2", accountId: a.id, channel: a.channel, status: "queued", scheduledAt: Date.now(), attemptCount: 0, payload: { variantId: "v", title: "保留原账号", body: "正文", hashtags: [], coverPaths: [] }, createdAt: Date.now() }).run();
    expect(() => repo.linkMediaAccount(a.id, "unlink")).toThrow("未完成的发布任务");
    repo.switchProfile("p-1");
    repo.linkMediaAccount(a.id, "unlink");
    expect(db.select().from(schema.publishJobs).get()?.accountId).toBe(a.id);
    repo.switchProfile("p-2");
    sqlite.prepare("UPDATE publish_jobs SET status = 'published' WHERE id = 'busy-share'").run();
    repo.linkMediaAccount(a.id, "unlink");
    expect(db.select().from(schema.publishJobs).get()?.status).toBe("published");
  });
});

describe('独立创作沿用制作数据而不建立发布计划',()=>{
 it('没有策略和计划也可保存、读回作品与状态',()=>{
  repo.saveProfile(mkProfile());repo.switchProfile('p-1');
  const task:PlanTask={id:'creation-test',profileId:'p-1',planId:'creation:p-1',date:'',topic:'自主短片',goal:'制作脚本',channel:'xiaohongshu',format:'video_script',status:'todo'};
  repo.saveIndependentCreation(task);
  expect(repo.getPlanTask(task.id)?.topic).toBe('自主短片');expect(repo.listPlanTasks(task.planId)).toHaveLength(1);expect(repo.getActivePlanBundle()).toBeNull();expect(repo.getLatestStrategy('p-1')).toBeNull();
  repo.setTaskStatus(task.id,'review');expect(repo.getPlanTask(task.id)?.status).toBe('review');
  repo.saveProfile(mkProfile({id:'p-2'}));repo.switchProfile('p-2');expect(repo.getPlanTask(task.id)).toBeNull();expect(()=>repo.saveIndependentCreation(task)).toThrow('工作空间');
 });
});
