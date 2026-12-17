import { describe, expect, it } from "vitest";
import { buildCompliancePrompt } from "./compliance";
import { BANNED_WORDS, CHANNEL_BANNED_WORDS, CHANNEL_RISK_TIPS, RISKY_PATTERNS } from "../publishing/review/compliance";

/**
 * buildCompliancePrompt 门禁
 *
 * PR body 原本写的是「纯导出,无需新单测」—— 但它不是 re-export,是把三张表
 * 拼成字符串的函数,失败方式很具体:取不到渠道 tip 会把字面的 "undefined"
 * 拼进 system prompt;往 BANNED_WORDS 加一类词而这里忘了带,也不会有任何报错。
 * 而且这段字符串是喂给 LLM 的,坏了不会抛异常,只会让生成质量悄悄变差。
 */
describe("buildCompliancePrompt", () => {
  it("带上极限词表(抽样验证,不逐个列)", () => {
    const p = buildCompliancePrompt("xiaohongshu");
    for (const w of ["最好", "全网第一", "包过", "零风险"]) {
      expect(p, `极限词「${w}」没进提示词`).toContain(w);
    }
  });

  it("极限词一个都不能漏", () => {
    const p = buildCompliancePrompt("xiaohongshu");
    const missing = BANNED_WORDS.filter((w) => !p.includes(w));
    expect(missing, `这些极限词没进提示词:${missing.join("、")}`).toEqual([]);
  });

  it("风险模式给的是具体说法,不是正则源码", () => {
    const p = buildCompliancePrompt("xiaohongshu");
    for (const { examples } of RISKY_PATTERNS) {
      for (const ex of examples) {
        expect(p, `示例「${ex}」没进提示词`).toContain(ex);
      }
    }
    // 正则元字符不该出现 —— 出现说明有人又把 re.source 塞回去了
    expect(p).not.toContain("\\s*");
    for (const { re } of RISKY_PATTERNS) {
      expect(p, `提示词里出现了正则源码:${re.source}`).not.toContain(re.source);
    }
  });

  it("带上当前渠道的平台红线词,且不串渠道", () => {
    // channels.ts 的注释写着「LLM 复查时由 buildCompliancePrompt 自动跑过本表」——
    // 这条锁住那个消费点确实存在,别再像 #174 那样悄悄丢掉
    const p = buildCompliancePrompt("xiaohongshu");
    for (const w of CHANNEL_BANNED_WORDS.xiaohongshu) {
      expect(p, `小红书红线词「${w}」没进提示词`).toContain(w);
    }
    expect(p, "串进了 B 站的红线词").not.toContain("商务合作私信");
  });

  it("带上当前渠道的软文红线,且不串渠道", () => {
    const p = buildCompliancePrompt("zhihu");
    expect(p).toContain(CHANNEL_RISK_TIPS.zhihu);
    expect(p).not.toContain(CHANNEL_RISK_TIPS.xiaohongshu);
  });

  it("每个渠道都能生成,且不含字面的 undefined", () => {
    for (const ch of Object.keys(CHANNEL_RISK_TIPS) as (keyof typeof CHANNEL_RISK_TIPS)[]) {
      const p = buildCompliancePrompt(ch);
      expect(p.length, `${ch} 生成了空提示词`).toBeGreaterThan(0);
      expect(p, `${ch} 的提示词里出现了字面的 undefined`).not.toContain("undefined");
    }
  });

  it("未知渠道不抛、也不把 undefined 拼进去(PR-B 传的是库里读出来的字符串)", () => {
    const p = buildCompliancePrompt("some_renamed_channel" as never);
    expect(p).not.toContain("undefined");
    expect(p).toContain("最好"); // 极限词部分仍然有效
  });
});
