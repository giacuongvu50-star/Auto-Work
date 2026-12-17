import { describe, expect, it } from "vitest";
import { ACTIVE_PLAN_IDS } from "../billing/plansData";
import { planBg, planFg } from "./format";

/**
 * admin 的档位 badge 配色。
 *
 * 钉住 Plus 那次漏色:配色是一串 hardcode 的 `if`,`planBg` 的兜底是浅灰
 * `rgba(28,28,32,.05)` —— 而 free 的灰是 `rgba(113,113,122,.1)`,两者在页面上
 * **肉眼几乎分不出来**。所以「加了档位忘了加色」这件事在 UI 上根本看不出来,
 * 只能靠断言拦。
 *
 * 遍历在售档位而不是写死几个 id:将来加档位时,忘了配色这条会直接红。
 */
describe("admin 档位 badge 配色", () => {
  /** 拿一个不存在的档位名去取兜底色 —— 它代表"没有专属配色" */
  const FALLBACK_BG = planBg("__not_a_plan__");
  const FALLBACK_FG = planFg("__not_a_plan__");

  it("每个在售档位都有专属配色,不掉 fallback", () => {
    // 防空转:列表为空时下面的循环一次都不执行,用例照样绿 —— 那这条就白写了
    expect(ACTIVE_PLAN_IDS.length, "在售档位列表为空,这条用例会空转").toBeGreaterThan(0);
    for (const id of ACTIVE_PLAN_IDS) {
      expect(planBg(id), `${id} 没有专属背景色(掉进 fallback 灰,与 free 难以区分)`).not.toBe(
        FALLBACK_BG,
      );
      expect(planFg(id), `${id} 没有专属字色`).not.toBe(FALLBACK_FG);
    }
  });

  it("档位之间两两不撞色(相邻档位尤其要能分辨)", () => {
    const bgs = ACTIVE_PLAN_IDS.map((id) => planBg(id));
    expect(new Set(bgs).size).toBe(ACTIVE_PLAN_IDS.length);
    const fgs = ACTIVE_PLAN_IDS.map((id) => planFg(id));
    expect(new Set(fgs).size).toBe(ACTIVE_PLAN_IDS.length);
  });

  it("未知档位名(以及 alerts 页传进来的渠道名)仍走 fallback,不抛错", () => {
    // planBg/planFg 被 alerts 页面复用来给**渠道** badge 上色(`planBg(c.channel)`),
    // 渠道名不在档位集合里,必须安静地走兜底。
    for (const channel of ["xiaohongshu", "zhihu", "bilibili"]) {
      expect(planBg(channel)).toBe(FALLBACK_BG);
      expect(planFg(channel)).toBe(FALLBACK_FG);
    }
  });
});
