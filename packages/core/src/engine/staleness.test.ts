import { describe, expect, it } from "vitest";
import { computeStaleness } from "./staleness";

/**
 * §3 段:staleness 纯函数门禁测试。
 *
 * 覆盖组合矩阵,确保档案 / 诊断 / 策略 / 计划 四者时间戳的相对关系映射正确。
 * 这是 GrowthStrategy / CalendarPage / PlanBoard 顶部 stale banner 的核心逻辑。
 *
 * 设计:用相对时间戳(避免 clock skew);0 表示"不存在该实体"。
 */

const T0 = 1_000_000;
const T1 = T0 + 1000; // 之后 1s
const T2 = T0 + 2000;
const T3 = T0 + 3000;

describe("computeStaleness(评审 #XXX — strategy / plan stale 标记)", () => {
  it("全部齐备且时间正序:profile→strategy→plan,无 stale", () => {
    const out = computeStaleness({
      profile: { updatedAt: T0 },
      diagnosis: { createdAt: T0 },
      strategy: { createdAt: T1 },
      plan: { createdAt: T2 },
    });
    expect(out.strategy.stale).toBe(false);
    expect(out.strategy.reasons).toEqual([]);
    expect(out.plan.stale).toBe(false);
    expect(out.plan.reasons).toEqual([]);
  });

  it("档案在 strategy 之后被改 → strategy stale,plan 跟着 stale(策略被引用)", () => {
    const out = computeStaleness({
      profile: { updatedAt: T2 }, // 比 strategy(T1)新
      diagnosis: { createdAt: T0 },
      strategy: { createdAt: T1 },
      plan: { createdAt: T1 },
    });
    expect(out.strategy.stale).toBe(true);
    expect(out.strategy.reasons).toEqual(["档案自策略生成后被更新"]);
    // plan 自身时间未变,但 strategy 过期 → plan 跟随 stale
    expect(out.plan.stale).toBe(true);
  });

  it("诊断在 strategy 之后被重跑 → strategy stale,plan 跟随 stale", () => {
    const out = computeStaleness({
      profile: { updatedAt: T0 },
      diagnosis: { createdAt: T2 }, // 比 strategy(T1)新
      strategy: { createdAt: T1 },
      plan: { createdAt: T1 },
    });
    expect(out.strategy.stale).toBe(true);
    expect(out.strategy.reasons).toEqual(["诊断自策略生成后更新"]);
    expect(out.plan.stale).toBe(true);
  });

  it("档案 + 诊断都更新 → strategy 有 2 条 reason", () => {
    const out = computeStaleness({
      profile: { updatedAt: T3 },
      diagnosis: { createdAt: T2 },
      strategy: { createdAt: T1 },
      plan: { createdAt: T1 },
    });
    expect(out.strategy.stale).toBe(true);
    expect(out.strategy.reasons).toHaveLength(2);
    expect(out.strategy.reasons).toContain("档案自策略生成后被更新");
    expect(out.strategy.reasons).toContain("诊断自策略生成后更新");
  });

  it("strategy 重生成后 plan 没跟 → plan stale(独立原因,不算 strategy stale)", () => {
    const out = computeStaleness({
      profile: { updatedAt: T0 },
      diagnosis: { createdAt: T0 },
      strategy: { createdAt: T2 }, // 比 plan(T1)新
      plan: { createdAt: T1 },
    });
    // strategy 自身时间正序,不 stale
    expect(out.strategy.stale).toBe(false);
    // plan 引用了更晚的 strategy → plan 自身 stale
    expect(out.plan.stale).toBe(true);
    expect(out.plan.reasons).toEqual(["策略自计划生成后重新生成"]);
  });

  it("档案在 plan 之后、strategy 之前改 → plan stale(档案+策略双原因),strategy 不 stale", () => {
    const out = computeStaleness({
      profile: { updatedAt: T1 }, // 在 plan(T0)之后,在 strategy(T2)之前
      diagnosis: { createdAt: T0 },
      strategy: { createdAt: T2 }, // strategy 也是在 plan 之后生成
      plan: { createdAt: T0 },
    });
    // strategy 自身在档案更新后生成 → 不 stale
    expect(out.strategy.stale).toBe(false);
    // plan 在档案 + strategy 更新前生成 → 两条 reason
    expect(out.plan.stale).toBe(true);
    expect(out.plan.reasons).toEqual(
      expect.arrayContaining([
        "档案自计划生成后被更新",
        "策略自计划生成后重新生成",
      ]),
    );
  });

  it("缺 strategy → strategy.stale = false(无意义不报警)", () => {
    const out = computeStaleness({
      profile: { updatedAt: T2 },
      diagnosis: { createdAt: T2 },
      strategy: null,
      plan: null,
    });
    expect(out.strategy.stale).toBe(false);
    expect(out.plan.stale).toBe(false);
  });

  it("缺 plan → plan.stale = false", () => {
    const out = computeStaleness({
      profile: { updatedAt: T0 },
      diagnosis: { createdAt: T0 },
      strategy: { createdAt: T0 },
      plan: null,
    });
    expect(out.plan.stale).toBe(false);
  });

  it("缺 diagnosis → diagnosis 相关 reason 不计入", () => {
    // profile 跟 strategy 同步更新;无 diagnosis;应不 stale
    const out = computeStaleness({
      profile: { updatedAt: T0 },
      diagnosis: null,
      strategy: { createdAt: T0 },
      plan: { createdAt: T0 },
    });
    expect(out.strategy.stale).toBe(false);
    expect(out.plan.stale).toBe(false);
  });

  it("评审 #239 阻断 2:strategy 在 profile 之后改,plan 又在 profile 之后生成 → plan stale only-because-strategy,reasons 不能空", () => {
    // 时间线:strategy(T0) < profile(T1) < plan(T2)
    // - strategy.stale = true(reasons: 档案自策略生成后被更新)
    // - plan 自身条件全 false(profile <= plan, strategy <= plan, 缺 diagnosis)
    // - 但 plan 仍 stale(继发于 strategy)→ reasons 不能空,给用户「该重算」的提示
    const out = computeStaleness({
      profile: { updatedAt: T1 },
      diagnosis: null,
      strategy: { createdAt: T0 },
      plan: { createdAt: T2 },
    });
    expect(out.strategy.stale).toBe(true);
    expect(out.strategy.reasons).toEqual(["档案自策略生成后被更新"]);
    expect(out.plan.stale).toBe(true);
    expect(out.plan.reasons.length).toBeGreaterThan(0);
    expect(out.plan.reasons[0]).toMatch(/策略变更连带影响/);
  });

  it("profile / diagnosis / strategy / plan 全 null → 全 false(空状态不报警)", () => {
    const out = computeStaleness({});
    expect(out.strategy).toEqual({ stale: false, reasons: [] });
    expect(out.plan).toEqual({ stale: false, reasons: [] });
  });
});
