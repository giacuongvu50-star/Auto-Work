import { describe, expect, it } from "vitest";
import { ENTITLEMENT_FIELDS } from "./entitlements";
import { ACTIVE_PLAN_IDS, PAID_PLAN_IDS, PLANS_SEED } from "./plansData";

/**
 * 档位 id 派生。
 *
 * 这几条不是凑数 —— 2026-09-21 之前:`PAID_PLAN_IDS` 只过滤 `priceCents > 0`、
 * 不过滤 `active`,admin 改档位用的 `ALL_PLAN_IDS` 连价格都不看。于是 Studio 下架后
 * **后端照样接受它下单、管理员照样能把它设给用户**,「下架」当时只是前端不显示了。
 *
 * 教训是「下架」这个状态必须贯穿每一条派生链,所以这里逐条钉住:凡是对外暴露
 * 「可以切到哪个档位」的列表,都不能包含已下架档位。
 */
describe("档位 id 派生", () => {
  const active = PLANS_SEED.filter((p) => p.active).map((p) => p.id);
  const delisted = PLANS_SEED.filter((p) => !p.active).map((p) => p.id);

  it("ACTIVE_PLAN_IDS 只含在售档位", () => {
    expect(ACTIVE_PLAN_IDS).toEqual(active);
  });

  it("PAID_PLAN_IDS = 在售 且 价格 > 0", () => {
    expect(PAID_PLAN_IDS).toEqual(
      PLANS_SEED.filter((p) => p.active && p.priceCents > 0).map((p) => p.id),
    );
    // 免费档不是"可下单"对象(服务端 checkout 只接付费档),不该混进来
    expect(PAID_PLAN_IDS).not.toContain("free");
  });

  it("每个档位都有**完整**的权益字段 —— 漏一个,那一档在客户端就是 undefined", () => {
    // 2026-09-22 加 imageDailyQuota 时验证过:漏填不会报错,只会在客户端静默变成
    // 「查不到额度 → 走兜底」或者更糟的 NaN 比较。用 ENTITLEMENT_FIELDS 对齐,
    // 保证「后台能改的字段」与「seed 里填了的字段」永远一致。
    for (const p of PLANS_SEED) {
      expect(Object.keys(p.entitlements).sort(), `${p.id} 的权益字段不齐`).toEqual(
        [...ENTITLEMENT_FIELDS].sort(),
      );
    }
  });

  it("额度随价格单调不减 —— 高价档不该比低价档少", () => {
    const ladder = [...PLANS_SEED].sort((a, b) => a.priceCents - b.priceCents);
    for (let i = 1; i < ladder.length; i++) {
      const lower = ladder[i - 1]!;
      const higher = ladder[i]!;
      for (const field of ENTITLEMENT_FIELDS) {
        const a = (lower.entitlements as Record<string, number>)[field]!;
        const b = (higher.entitlements as Record<string, number>)[field]!;
        expect(b, `${higher.id} 的 ${field}(${b})比更便宜的 ${lower.id}(${a})还少`).toBeGreaterThanOrEqual(a);
      }
    }
  });

  it("每档的生成额度都是非负整数(0 = 这一档不许生成,是合法值)", () => {
    for (const p of PLANS_SEED) {
      for (const field of ["imageDailyQuota", "videoDailyQuota"] as const) {
        const v = p.entitlements[field];
        expect(Number.isInteger(v), `${p.id}.${field} 不是整数`).toBe(true);
        expect(v, `${p.id}.${field} 是负数`).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("同档位下视频额度不高于图片额度(视频单条成本高一个量级)", () => {
    for (const p of PLANS_SEED) {
      expect(
        p.entitlements.videoDailyQuota,
        `${p.id} 的视频额度比图片还宽,像是填反了`,
      ).toBeLessThanOrEqual(p.entitlements.imageDailyQuota);
    }
  });

  it("已下架档位不出现在任何「可以切过去」的列表里", () => {
    // 没有下架档位时循环不执行、用例仍绿 —— 不写 `delisted.length > 0` 那种断言,
    // 否则哪天全档在售,这条会莫名其妙地红。
    for (const id of delisted) {
      expect(ACTIVE_PLAN_IDS, `${id} 已下架,却在 ACTIVE_PLAN_IDS 里`).not.toContain(id);
      expect(PAID_PLAN_IDS, `${id} 已下架,却仍能下单`).not.toContain(id);
    }
    // 当前确实有一个下架档位(Studio),让上面的断言是真的在跑而不是空转
    expect(delisted.length).toBeGreaterThan(0);
  });
});
