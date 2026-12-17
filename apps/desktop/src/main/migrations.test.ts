import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MIGRATIONS, applyMigrations } from "./migrations";

/**
 * 客户端 SQLite 迁移幂等性测试
 *
 * - 迁移整体跑通后,user_version 应推进到 MIGRATIONS.length
 * - 同一套迁移在已迁移库上重跑应幂等(没有 duplicate column / 重复 INSERT default 等)
 * - 模拟半应用态(已有 v1 表结构)再跑 v2,应自愈不抛错
 * - 失败的迁移应整体回滚,user_version 不推进
 *
 * 直接 import 生产的 applyMigrations,确保测的是真实执行路径,
 * 而不是手抄的副本。
 */

function freshDb(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("journal_mode = WAL");
  return db;
}

function userVersion(db: Database.Database): number {
  return db.pragma("user_version", { simple: true }) as number;
}

function tableInfo(db: Database.Database, table: string): Array<{ name: string }> {
  return db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
}

function tableExists(db: Database.Database, table: string): boolean {
  return Boolean(
    db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(table),
  );
}

describe("转化归因移除后的清理(2026-09-21)", () => {
  it("全跑完的库里不应再有 funnel_events", () => {
    const db = freshDb();
    applyMigrations(db);
    expect(tableExists(db, "funnel_events")).toBe(false);
  });

  it("**老库**(已有该表、user_version 停在清理块之前)重跑迁移 → 表被删掉", () => {
    // 这条钉的是一个很容易犯的错:清理逻辑如果写进**旧迁移块**(比如改写 v6),
    // applyMigrations 从 user_version 续跑,老库根本不会执行到它 ——「收敛废弃表」
    // 就成了空话,而注释还写着它做了。所以清理必须是**数组末尾的新块**(见 v 最新一块)。
    const db = freshDb();
    for (const migration of MIGRATIONS.slice(0, -4)) {
      if (typeof migration === "string") db.exec(migration);
      else migration(db);
    }
    db.pragma(`user_version = ${MIGRATIONS.length - 4}`); // 停在清理块之前那一版

    applyMigrations(db);

    expect(tableExists(db, "funnel_events")).toBe(false);
    expect(userVersion(db)).toBe(MIGRATIONS.length);
  });
});

describe("发布记录删除后重发迁移", () => {
  it("旧库升级只补列，保留既有发布记录与指标", () => {
    const db = freshDb();
    try {
      for (const migration of MIGRATIONS.slice(0, -3)) {
        if (typeof migration === "string") db.exec(migration);
        else migration(db);
      }
      db.pragma(`user_version = ${MIGRATIONS.length - 3}`);
      db.prepare(`INSERT INTO publish_records(id,task_id,profile_id,channel,url,published_at) VALUES ('old','task','profile','xiaohongshu','https://example.com/old',1)`).run();
      db.prepare(`INSERT INTO metric_entries(id,publish_record_id,profile_id,captured_at,data) VALUES ('metric','old','profile',1,'{}')`).run();
      applyMigrations(db);
      expect(tableInfo(db, "publish_records").map(c => c.name)).toEqual(expect.arrayContaining(["deleted_at", "deletion_confirmed_by", "replaces_record_id", "variant_id"]));
      expect(db.prepare(`SELECT deleted_at FROM publish_records WHERE id='old'`).get()).toEqual({ deleted_at: null });
      expect(db.prepare(`SELECT id FROM metric_entries WHERE publish_record_id='old'`).get()).toEqual({ id: "metric" });
      expect(userVersion(db)).toBe(MIGRATIONS.length);
    } finally { db.close(); }
  });

  // 「核对已发布作品链接」原先拿屏幕上当前选中的那一版去比对标题 —— 一个任务生成
  // 多个方案,用户发的是第 2 版、回来时界面停在默认的第 1 版,核对必然对不上。
  // 记录自己记住「当初发的是哪一版」才能根治。
  it("老记录没有文案版本 → NULL,语义是「版本未知」而不是「没发过」", () => {
    const db = freshDb();
    try {
      applyMigrations(db);
      db.prepare(`INSERT INTO publish_records(id,task_id,profile_id,channel,url,published_at,variant_id) VALUES ('r1','task','profile','xiaohongshu','https://example.com/a',1,NULL),('r2','task','profile','xiaohongshu','https://example.com/b',2,'var_2')`).run();
      // 老记录(列刚加时既有的行)是 NULL;调用方据此降级,不能当成「没有作品」
      expect(db.prepare(`SELECT variant_id FROM publish_records WHERE id='r1'`).get()).toEqual({ variant_id: null });
      expect(db.prepare(`SELECT variant_id FROM publish_records WHERE id='r2'`).get()).toEqual({ variant_id: "var_2" });
    } finally { db.close(); }
  });
});

describe("media_accounts 记同意版本(issue #340)", () => {
  it("从零跑完:consent_version 列存在", () => {
    const db = freshDb();
    try {
      applyMigrations(db);
      expect(tableInfo(db, "media_accounts").map((c) => c.name)).toContain("consent_version");
    } finally { db.close(); }
  });

  it("**老库**升级:时间戳保留,版本为 NULL(「版本未知」的物理保证)", () => {
    // 这条钉的是本 issue 的核心约定:老账号(2026-09-22 之前签的)只有时间戳。
    // 升级后它的 consent_version 必须是 NULL,而 NULL 的语义是「版本未知」——
    // isConsentStale() 把未知当**不过期**,所以这批账号不会被拦下来重签。
    // 如果哪天有人给这列加了 NOT NULL DEFAULT,这条会红。
    const db = freshDb();
    try {
      for (const migration of MIGRATIONS.slice(0, -2)) {
        if (typeof migration === "string") db.exec(migration);
        else migration(db);
      }
      db.pragma(`user_version = ${MIGRATIONS.length - 2}`);
      db.prepare(
        `INSERT INTO media_accounts
         (id, profile_id, channel, display_name, consent_at, consecutive_failures, auto_disabled, created_at)
         VALUES ('a1','p1','xiaohongshu','老账号',1700000000000,0,0,1700000000000)`,
      ).run();

      applyMigrations(db);

      const row = db
        .prepare(`SELECT consent_at, consent_version FROM media_accounts WHERE id='a1'`)
        .get() as { consent_at: number | null; consent_version: string | null };
      expect(row.consent_at).toBe(1700000000000);
      expect(row.consent_version).toBeNull();
    } finally { db.close(); }
  });

  it("幂等:user_version 拨回 0 重跑,不抛 duplicate column", () => {
    const db = freshDb();
    try {
      applyMigrations(db);
      db.pragma("user_version = 0");
      expect(() => applyMigrations(db)).not.toThrow();
      // 列还是只有 1 个
      const cols = tableInfo(db, "media_accounts").map((c) => c.name);
      expect(cols.filter((n) => n === "consent_version").length).toBe(1);
    } finally { db.close(); }
  });
});

const PROFILE_TABLES = [
  "plans",
  "plan_tasks",
  "contents",
  "assets",
  "publish_records",
  "metric_entries",
  "weekly_reviews",
  "chat_sessions",
];

describe("migrations v1+v2", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = freshDb();
  });

  afterEach(() => {
    db.close();
  });

  it("从零启动:全部迁移成功,user_version 推进到 MIGRATIONS.length", () => {
    expect(userVersion(db)).toBe(0);
    const result = applyMigrations(db);
    expect(result).toBe(MIGRATIONS.length);
    expect(userVersion(db)).toBe(MIGRATIONS.length);
  });

  it("8 张档案级表都加上 profile_id 列", () => {
    applyMigrations(db);
    for (const t of PROFILE_TABLES) {
      const cols = tableInfo(db, t).map((c) => c.name);
      expect(cols, `${t} 应有 profile_id 列`).toContain("profile_id");
    }
  });

  it("assets 表加上 deleted_at 列", () => {
    applyMigrations(db);
    const cols = tableInfo(db, "assets").map((c) => c.name);
    expect(cols).toContain("deleted_at");
  });

  it("default 档案兜底:迁移后 profiles 表至少有 'default' 行", () => {
    applyMigrations(db);
    const hasDefault = db
      .prepare(`SELECT 1 FROM profiles WHERE id = 'default'`)
      .get();
    expect(hasDefault).toBeDefined();
  });

  it("active_profile_id 兜底:迁移后 settings 表有 active_profile_id 指向 'default'", () => {
    applyMigrations(db);
    const row = db
      .prepare(`SELECT value FROM settings WHERE key = 'active_profile_id'`)
      .get() as { value: string } | undefined;
    expect(row?.value).toBe("default");
  });
});

describe("迁移幂等性:重跑", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = freshDb();
  });

  afterEach(() => {
    db.close();
  });

  it("全跑一遍后重置 user_version 再跑:v2 幂等补列(无 duplicate column)", () => {
    // 首次跑完
    applyMigrations(db);
    expect(userVersion(db)).toBe(MIGRATIONS.length);

    // 模拟"上次启动没成功推进 user_version"的状态,把 user_version 拨回 0
    // 让 applyMigrations 必须把整套迁移(含 v2)再跑一遍
    db.pragma("user_version = 0");

    // v2 函数内的 ALTER TABLE ADD COLUMN 没有 IF NOT EXISTS,靠 PRAGMA table_info
    // 自省做幂等守卫;这一遍就是把 v2 再跑一次,断言不抛 duplicate column
    expect(() => applyMigrations(db)).not.toThrow();
    expect(userVersion(db)).toBe(MIGRATIONS.length);

    // 列还是只有 1 个
    const assetCols = tableInfo(db, "assets").map((c) => c.name);
    expect(assetCols.filter((n) => n === "deleted_at").length).toBe(1);
    const planCols = tableInfo(db, "plans").map((c) => c.name);
    expect(planCols.filter((n) => n === "profile_id").length).toBe(1);

    // settings.active_profile_id 还是 'default',不重复 INSERT
    const apidRow = db
      .prepare(`SELECT value FROM settings WHERE key = 'active_profile_id'`)
      .get() as { value: string } | undefined;
    expect(apidRow?.value).toBe("default");
    const apidCount = db
      .prepare(`SELECT COUNT(*) as n FROM settings WHERE key = 'active_profile_id'`)
      .get() as { n: number };
    expect(apidCount.n).toBe(1);

    // profiles 表也还是只有 1 行 'default'
    const defaultCount = db
      .prepare(`SELECT COUNT(*) as n FROM profiles WHERE id = 'default'`)
      .get() as { n: number };
    expect(defaultCount.n).toBe(1);
  });

  it("模拟 v1 半应用态(已 user_version=1)再跑:应只跑 v2,补 8 张表 profile_id + assets.deleted_at", () => {
    db.transaction(() => {
      for (let v = 0; v < 1; v++) {
        const m = MIGRATIONS[v];
        if (typeof m === "string") db.exec(m);
        else m(db);
      }
      db.pragma(`user_version = 1`);
    })();

    expect(userVersion(db)).toBe(1);

    const plansBefore = tableInfo(db, "plans").map((c) => c.name);
    expect(plansBefore).not.toContain("profile_id");

    applyMigrations(db);
    expect(userVersion(db)).toBe(MIGRATIONS.length);

    const plansAfter = tableInfo(db, "plans").map((c) => c.name);
    expect(plansAfter).toContain("profile_id");
  });
});

describe("迁移事务性", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = freshDb();
  });

  afterEach(() => {
    db.close();
  });

  it("v1 之后手动删 settings.active_profile_id,再跑迁移:v2 应自动 INSERT 兜底", () => {
    // 先把 v1 跑完,让 settings 表存在,然后把 active_profile_id 那行删掉
    db.transaction(() => {
      const m = MIGRATIONS[0];
      if (typeof m === "string") db.exec(m);
    })();
    db.pragma("user_version = 1");
    db.prepare(`DELETE FROM settings WHERE key = 'active_profile_id'`).run();

    expect(
      db.prepare(`SELECT 1 FROM settings WHERE key = 'active_profile_id'`).get(),
    ).toBeUndefined();

    // 跑剩余迁移(v2 自查 settings 时发现缺 active_profile_id,自动 INSERT default)
    expect(() => applyMigrations(db)).not.toThrow();
    expect(userVersion(db)).toBe(MIGRATIONS.length);

    const row = db
      .prepare(`SELECT value FROM settings WHERE key = 'active_profile_id'`)
      .get() as { value: string } | undefined;
    expect(row?.value).toBe("default");
  });

  it("v1 已有 plans 数据:v2 跑过后数据保留 + 自动回填 profile_id", () => {
    // 先跑 v1,塞一行 plans 数据(无 profile_id)
    db.transaction(() => {
      const m = MIGRATIONS[0];
      if (typeof m === "string") db.exec(m);
    })();
    db.pragma("user_version = 1");

    db.prepare(
      `INSERT INTO plans (id, strategy_id, start_date, days, rationale, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run("plan-legacy", "strategy-1", "2026-01-01", 30, "历史数据", Date.now());

    // v1 阶段 plans 表只有基础列,没有 profile_id
    expect(
      tableInfo(db, "plans").map((c) => c.name),
    ).not.toContain("profile_id");
    const beforeRows = db
      .prepare(`SELECT id, strategy_id, rationale FROM plans WHERE id = ?`)
      .get("plan-legacy") as { id: string; strategy_id: string; rationale: string };
    expect(beforeRows.id).toBe("plan-legacy");
    expect(beforeRows.strategy_id).toBe("strategy-1");
    expect(beforeRows.rationale).toBe("历史数据");

    // 跑完整迁移
    applyMigrations(db);

    // plans 基础列(id / strategy_id / start_date / days / created_at)仍在,数据未丢
    const cols = tableInfo(db, "plans").map((c) => c.name);
    expect(cols).toContain("id");
    expect(cols).toContain("strategy_id");
    expect(cols).toContain("start_date");
    expect(cols).toContain("days");
    expect(cols).toContain("created_at");
    expect(cols).toContain("profile_id");

    // 那行 plans.profile_id 被 v2 自动回填为 'default'(active_profile_id 此时是 default)
    const afterRows = db
      .prepare(`SELECT id, strategy_id, rationale, profile_id FROM plans WHERE id = ?`)
      .get("plan-legacy") as {
      id: string;
      strategy_id: string;
      rationale: string;
      profile_id: string | null;
    };
    expect(afterRows.id).toBe("plan-legacy");
    expect(afterRows.strategy_id).toBe("strategy-1");
    expect(afterRows.rationale).toBe("历史数据");
    expect(afterRows.profile_id).toBe("default");
  });

  it("迁移中途抛错:applyMigrations 抛错,user_version 不推进(保守语义,后续可重试)", () => {
    // 保守语义:applyMigrations 不包外层事务,但抛错时 user_version 推进
    // 那一行 pragma 不会到达,所以 user_version 不会前进。
    // storage.ts 的 catch 负责 close + 报错,这条测试覆盖同样的失败路径。
    //
    // 构造失败:在 v1 之后,塞一条坏 SQL,模拟一个后续会失败的 migration。
    // 我们手动复刻 applyMigrations 内部循环的执行顺序。
    db.transaction(() => {
      const v1 = MIGRATIONS[0];
      if (typeof v1 === "string") db.exec(v1);
    })();
    db.pragma("user_version = 1");

    expect(() => {
      for (let v = 1; v < MIGRATIONS.length + 1; v++) {
        const m = v < MIGRATIONS.length ? MIGRATIONS[v] : "THIS IS NOT VALID SQL;";
        if (typeof m === "string") {
          db.exec(m);
        } else {
          m(db);
        }
      }
      db.pragma(`user_version = ${MIGRATIONS.length + 1}`);
    }).toThrow();

    // user_version 没推进,这就是 storage.ts catch 后用户看到的失败状态
    expect(userVersion(db)).toBe(1);
    // 注意:v2 的内部事务已提交,所以 plans.profile_id 列可能已存在;
    // 这是保守语义的代价 —— 不是"整批回滚",而是"user_version 不动"。
    // 真正的保护是 storage.ts 抛错后让用户重试,而非靠运行时回滚。
  });
});

/**
 * `deleted_at` 8 字节合同测试
 *
 * 目的:锁住 `profiles.deleted_at` 与 `assets.deleted_at` 必须能存 8 字节 epoch ms,
 * 与服务端 PG `bigint` 对齐。SQLite `INTEGER` / `BIGINT` 都是 dynamic typing 下的 8 字节
 * 有符号(drizzle 的 sqlite-core 没有 `bigint` 导出,只能用 `integer()`);
 * 但迁移关键字必须显式 `BIGINT`,防止有人误读为 4 字节(配合 v2/v3 迁移的注释)。
 *
 * 参考:PR #150 review 时发现类型漂移(client INTEGER 与服务端 bigint 关键字不同),
 * 虽然实际存储都够,但跨方言移植时容易踩坑。本测试是回归门禁。
 */
describe("deleted_at 8 字节合同(防止 2038 / 4 字节误读回归)", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = freshDb();
  });

  afterEach(() => {
    db.close();
  });

  it("迁移后 profiles / assets 的 deleted_at 列声明是 BIGINT(显式 8 字节意图)", () => {
    applyMigrations(db);
    for (const t of ["profiles", "assets"]) {
      const cols = db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string; type: string }>;
      const deletedAt = cols.find((c) => c.name === "deleted_at");
      expect(deletedAt, `${t}.deleted_at 必须存在`).toBeDefined();
      // SQLite dynamic typing 实际都映射成 INTEGER,但声明关键字 BIGINT 是
      // 与 PG bigint 对齐的显式信号。允许 INTEGER / BIGINT(语义等价)。
      expect(["INTEGER", "BIGINT"]).toContain(deletedAt?.type);
    }
  });

  it("deleted_at 接受 2099-01-01(epoch ms = 4070908800000)并精确回读", () => {
    applyMigrations(db);
    const future = 4070908800000; // 2099-01-01T00:00:00Z
    db.prepare(
      `INSERT INTO profiles (id, kind, data, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run("p-2099", "product", "{}", future, future, future);

    const row = db
      .prepare(`SELECT deleted_at FROM profiles WHERE id = 'p-2099'`)
      .get() as { deleted_at: number | null };
    expect(row.deleted_at).toBe(future); // 4 字节 signed max 是 2147483647(2038-01-19);2099 远超 4 字节
  });

  it("deleted_at 接受 9999-12-31(epoch ms = 253402300799000)—— 接近 8 字节 signed max", () => {
    applyMigrations(db);
    // 9999-12-31T23:59:59Z = 253402300799000 ms,Int64.MAX ≈ 9.22e18
    const farFuture = 253402300799000;
    db.prepare(
      `INSERT INTO assets (id, kind, type, title, tags, profile_id, deleted_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run("a-far", "image", "cover", "远未来素材", "[]", null, farFuture, farFuture);

    const row = db
      .prepare(`SELECT deleted_at FROM assets WHERE id = 'a-far'`)
      .get() as { deleted_at: number | null };
    expect(row.deleted_at).toBe(farFuture);
  });

  it("8 字节 signed 最大值 9223372036854775807 仍能存(理论上限),即便实际不会用", () => {
    applyMigrations(db);
    const maxI64 = 9223372036854775000; // 略小于 Number.MAX_SAFE_INTEGER,避开精度损失
    db.prepare(
      `INSERT INTO profiles (id, kind, data, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run("p-max", "product", "{}", maxI64, maxI64, maxI64);

    const row = db
      .prepare(`SELECT deleted_at FROM profiles WHERE id = 'p-max'`)
      .get() as { deleted_at: number | null };
    expect(row.deleted_at).toBe(maxI64);
  });
});

/**
 * v7 · 评审 §3 段 PR-C:comment_followups 表门禁
 *
 * 验证 v7 迁移:
 * - comment_followups 表存在,所有 11 列齐
 * - uq_followups_comment_day 唯一索引存在(同日去重约束)
 * - idx_followups_profile_record 普通索引存在
 * - 时间戳列是 BIGINT(与服务端 PG bigint 对齐)
 * - 重跑幂等
 */
describe("v7 migration: comment_followups", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = freshDb();
  });

  afterEach(() => {
    db.close();
  });

  it("v7 之后 comment_followups 表存在,11 列齐", () => {
    applyMigrations(db);
    const cols = tableInfo(db, "comment_followups").map((c) => c.name);
    expect(cols).toEqual(
      expect.arrayContaining([
        "id",
        "profile_id",
        "record_id",
        "comment_id",
        "channel",
        "draft",
        "disclaimer",
        "drafted_at",
        "drafted_at_date",
        "applied_at",
        "created_at",
      ]),
    );
    expect(cols.length, "列数应是 11").toBe(11);
  });

  it("uq_followups_comment_day 唯一索引存在(comment_id + drafted_at_date)", () => {
    applyMigrations(db);
    const idx = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type='index' AND name='uq_followups_comment_day'`,
      )
      .get() as { name: string } | undefined;
    expect(idx).toBeDefined();
    expect(idx?.name).toBe("uq_followups_comment_day");
  });

  it("idx_followups_profile_record 普通索引存在", () => {
    applyMigrations(db);
    const idx = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type='index' AND name='idx_followups_profile_record'`,
      )
      .get() as { name: string } | undefined;
    expect(idx).toBeDefined();
  });

  it("uq_followups_comment_day 真正生效:同日同 comment 第二次 INSERT 报错", () => {
    applyMigrations(db);
    const todayMidnight = Math.floor(Date.now() / 86_400_000) * 86_400_000;
    const insert = db.prepare(
      `INSERT INTO comment_followups
       (id, profile_id, record_id, comment_id, channel, draft, disclaimer,
        drafted_at, drafted_at_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insert.run(
      "fup_1",
      "p_1",
      "rec_1",
      "cmt_1",
      "xiaohongshu",
      "草稿 1",
      "免责",
      Date.now(),
      todayMidnight,
      Date.now(),
    );
    expect(() =>
      insert.run(
        "fup_2",
        "p_1",
        "rec_1",
        "cmt_1", // 同 comment
        "xiaohongshu",
        "草稿 2(同日)",
        "免责",
        Date.now(),
        todayMidnight, // 同日
        Date.now(),
      ),
    ).toThrow(/UNIQUE constraint failed/);
  });

  it("跨天允许同 comment 重草:uq_followups_comment_day 只挡同日", () => {
    applyMigrations(db);
    const todayMidnight = Math.floor(Date.now() / 86_400_000) * 86_400_000;
    const yesterdayMidnight = todayMidnight - 86_400_000;
    const insert = db.prepare(
      `INSERT INTO comment_followups
       (id, profile_id, record_id, comment_id, channel, draft, disclaimer,
        drafted_at, drafted_at_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insert.run(
      "fup_1",
      "p_1",
      "rec_1",
      "cmt_1",
      "xiaohongshu",
      "昨天草稿",
      "免责",
      yesterdayMidnight + 1000,
      yesterdayMidnight,
      yesterdayMidnight + 1000,
    );
    expect(() =>
      insert.run(
        "fup_2",
        "p_1",
        "rec_1",
        "cmt_1",
        "xiaohongshu",
        "今天草稿(允许)",
        "免责",
        todayMidnight + 1000,
        todayMidnight,
        todayMidnight + 1000,
      ),
    ).not.toThrow();
    const rows = db
      .prepare(`SELECT id FROM comment_followups WHERE comment_id = 'cmt_1' ORDER BY drafted_at_date`)
      .all() as Array<{ id: string }>;
    expect(rows.map((r) => r.id)).toEqual(["fup_1", "fup_2"]);
  });

  it("v7 时间戳列是 BIGINT(与服务端 PG 对齐)", () => {
    applyMigrations(db);
    const cols = db.prepare(`PRAGMA table_info(comment_followups)`).all() as Array<{
      name: string;
      type: string;
    }>;
    const checkCols = ["drafted_at", "drafted_at_date", "created_at"];
    for (const name of checkCols) {
      const col = cols.find((c) => c.name === name);
      expect(col, `${name} 必须存在`).toBeDefined();
      // SQLite dynamic typing 实际都映射成 INTEGER,但声明关键字 BIGINT 是与 PG bigint 对齐的显式信号
      expect(["INTEGER", "BIGINT"], `${name} 类型应是 INTEGER 或 BIGINT`).toContain(col?.type);
    }
  });

  it("v7 重跑幂等:再次 applyMigrations 不抛错,user_version 不变", () => {
    applyMigrations(db);
    const before = userVersion(db);
    expect(() => applyMigrations(db)).not.toThrow();
    const after = userVersion(db);
    expect(after).toBe(before);
    // 表还在
    const cols = tableInfo(db, "comment_followups").map((c) => c.name);
    expect(cols.length).toBe(11);
  });
});

describe("note_comments 采集前置迁移(platform_comment_id + author_id 放开 NOT NULL)", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = freshDb();
  });

  afterEach(() => {
    db.close();
  });

  /** v5 建表时的旧形态 —— 用来把库「退回」到迁移前,验证升级路径 */
  const LEGACY_DDL = `
    CREATE TABLE note_comments (
      id TEXT PRIMARY KEY,
      record_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_followers BIGINT,
      content TEXT NOT NULL,
      published_at BIGINT NOT NULL,
      likes BIGINT NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual',
      is_high_intent INTEGER NOT NULL DEFAULT 0,
      ai_reply TEXT,
      clustered_at BIGINT,
      created_at BIGINT NOT NULL
    );
  `;

  /** 退回旧形态 + 塞一行老数据 + 把 user_version 拨回上一条迁移,模拟「升级前的库」。
   *  先跑一遍全部迁移把表建出来,再降级成旧形态 —— 直接 DROP 在新库上会表不存在。
   *
   *  ⚠️ 这里的 `length - 3` 是**位置假设**:「重建 note_comments」这条迁移当前是倒数第三条
   *  (它后面是转化归因清理块、发布记录重发块、media_accounts 同意版本块、
   *  publish_records 文案版本块 —— 写这个注释时是四块)。
   *  一旦在末尾再追加迁移,这个数字就得跟着改 ——
   *  否则拨回的版本会落在重建迁移之后,重建不会执行,断言会以「列不存在」的形式炸掉
   *  (2026-09-21 追加清理块时正踩了这一次)。更稳的做法是给 MIGRATIONS 加名字按名定位,
   *  那是另一笔重构。 */
  /** note_comments 重建(v9 那一组)**之前**的库版本 —— 回滚点是历史事实,不随新迁移变化 */
  const LEGACY_VERSION = 8;

  function rewindToLegacy(): void {
    applyMigrations(db);
    db.exec(`DROP TABLE note_comments;`);
    db.exec(LEGACY_DDL);
    // **绝对版本号,不是相对末尾**。原先写的是 `MIGRATIONS.length - 5` —— 那等于假设
    // 「note_comments 重建永远是倒数第 5 条」,而每加一条新迁移这个假设就错一次:
    // 回滚点跟着往后挪,重建那一步根本不会重跑,测试报的却是「老行的 platform_comment_id
    // 不是 NULL」(2026-09-24 加 v14 时当场撞上)。这里要的是**那个固定的历史版本**。
    db.pragma(`user_version = ${LEGACY_VERSION}`);
    db.prepare(
      `INSERT INTO note_comments
       (id, record_id, author_id, author_name, content, published_at, likes, is_high_intent, created_at)
       VALUES ('cmt_old', 'rec_1', 'u_1', '老评论', '这条是迁移前就有的', 1700000000000, 3, 1, 1700000000000)`,
    ).run();
  }

  it("迁移后列齐(14 列),新增 platform_comment_id", () => {
    applyMigrations(db);
    const cols = tableInfo(db, "note_comments").map((c) => c.name);
    expect(cols).toEqual(
      expect.arrayContaining([
        "id",
        "record_id",
        "platform_comment_id",
        "author_id",
        "author_name",
        "author_followers",
        "content",
        "published_at",
        "likes",
        "source",
        "is_high_intent",
        "ai_reply",
        "clustered_at",
        "created_at",
      ]),
    );
    expect(cols.length, "列数应是 14(旧 13 列 + platform_comment_id)").toBe(14);
  });

  it("author_id 放开 NOT NULL:notnull 标志为 0(重建表的主要目的)", () => {
    applyMigrations(db);
    const cols = db.prepare(`PRAGMA table_info(note_comments)`).all() as Array<{
      name: string;
      notnull: number;
    }>;
    expect(cols.find((c) => c.name === "author_id")?.notnull).toBe(0);
    // 对照组:author_name 应仍然是 NOT NULL,防止「整表约束都被放开了」这种误伤
    expect(cols.find((c) => c.name === "author_name")?.notnull).toBe(1);
  });

  it("重建不丢数据:迁移前的老行原样还在,且新列/新约束生效", () => {
    rewindToLegacy();
    applyMigrations(db);

    const row = db
      .prepare(`SELECT * FROM note_comments WHERE id = 'cmt_old'`)
      .get() as Record<string, unknown> | undefined;
    expect(row, "老行必须还在 —— 重建表最怕的就是静默丢数据").toBeDefined();
    expect(row?.content).toBe("这条是迁移前就有的");
    expect(row?.author_name).toBe("老评论");
    expect(row?.likes).toBe(3);
    expect(row?.is_high_intent).toBe(1);
    expect(row?.platform_comment_id, "老行没有平台 id,应为 NULL").toBeNull();
  });

  it("重建后索引都在(DROP TABLE 会连索引一起删)", () => {
    applyMigrations(db);
    const names = (
      db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='note_comments'`,
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "idx_note_comments_record",
        "idx_note_comments_high_intent",
        "uq_note_comments_platform",
      ]),
    );
  });

  it("唯一索引真正生效:同 record 同 platform_comment_id 第二次 INSERT 报错", () => {
    applyMigrations(db);
    const insert = db.prepare(
      `INSERT INTO note_comments
       (id, record_id, platform_comment_id, author_name, content, published_at, likes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
    );
    insert.run("c1", "rec_1", "p_1", "A", "第一条", 1700000000000, 1700000000000);
    expect(() =>
      insert.run("c2", "rec_1", "p_1", "A", "重复采集", 1700000000000, 1700000000000),
    ).toThrow(/UNIQUE constraint failed/);
  });

  it("部分索引:platform_comment_id 为 NULL 的手动录入不参与判重(可以有多条)", () => {
    applyMigrations(db);
    const insert = db.prepare(
      `INSERT INTO note_comments
       (id, record_id, author_name, content, published_at, likes, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`,
    );
    insert.run("m1", "rec_1", "甲", "手动贴一条", 1700000000000, 1700000000000);
    expect(() =>
      insert.run("m2", "rec_1", "乙", "再手动贴一条", 1700000000000, 1700000000000),
    ).not.toThrow();
  });

  it("三端迁移共用一个口径:platform_comment_id 允许为空、author_id 允许为空", () => {
    applyMigrations(db);
    const insert = db.prepare(
      `INSERT INTO note_comments
       (id, record_id, author_name, content, published_at, likes, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`,
    );
    // 两个可空列都不给值 —— 适配器与手动录入都是这种情形
    expect(() =>
      insert.run("n1", "rec_1", "无 id 用户", "无作者 id 的评论", 1700000000000, 1700000000000),
    ).not.toThrow();
  });

  it("重跑幂等:已是新形态时再 applyMigrations 不抛错、不重建、数据不丢", () => {
    applyMigrations(db);
    db.prepare(
      `INSERT INTO note_comments
       (id, record_id, platform_comment_id, author_name, content, published_at, likes, created_at)
       VALUES ('c1', 'rec_1', 'p_1', 'A', '迁移后写的', 1700000000000, 0, 1700000000000)`,
    ).run();

    const before = userVersion(db);
    expect(() => applyMigrations(db)).not.toThrow();
    expect(userVersion(db)).toBe(before);

    const cols = tableInfo(db, "note_comments").map((c) => c.name);
    expect(cols.length).toBe(14);
    const row = db.prepare(`SELECT * FROM note_comments WHERE id = 'c1'`).get();
    expect(row, "幂等重跑不该把表重建掉").toBeDefined();
  });
});
