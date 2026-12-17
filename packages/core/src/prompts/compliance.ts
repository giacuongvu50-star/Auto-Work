// 引力场 Gravity · 合规层提示词构造(评审 #154 真实 dogfooding,PR-A 拆 #174)
//
// compliance.ts 提供候选词、风险模式和渠道提示；这些只帮助定位需要审阅的表达。
// 生成时说明上下文标准，保存与发布前由 complianceGuidance 结合全文给出判断。

import {
  BANNED_WORDS,
  CHANNEL_RISK_TIPS,
  getChannelBannedWords,
  RISKY_PATTERNS,
} from "../publishing/review/compliance";
import type { Channel } from "../types";

/**
 * 生成 LLM 友好的合规提示词片段,append 到 system prompt 末尾。
 * 客户端 review 时(PR-B)调:buildCompliancePrompt(task.channel) → 拼到 system prompt 后面。
 */
export function buildCompliancePrompt(channel: Channel): string {
  const lines: string[] = [];

  lines.push(
    "## 内容风险与上下文审阅标准",
  );
  lines.push("");
  lines.push("### 需要结合语境理解的词语（不是禁用词表）");
  lines.push(BANNED_WORDS.map((w) => `「${w}」`).join("、"));
  // 运行时已经对**序号**和**否定**开了语境豁免(见 compliance.ts 的 isRealBannedHit)。
  // 提示词这边不说,两边口径就不一致:模型会连「第一,…第二,…」这种正常分点都绕开,
  // 白白牺牲表达(而它本来就拦不住 —— 实机那篇正是这么写出来又被误拦的)。
  lines.push("判断完整表达，而非单个词：序号（第一步）、普通建议（最好先备份）、有边界的个人体验、必要条件（操作前必须满足条件）、引用并反驳夸张说法均可正常使用。不要为了避词损害论述。对读者的无条件命令（你必须这样做才行）优先作为措辞建议，不直接等同于平台违规。");
  lines.push("");
  lines.push("### 需要审查完整主张的风险表达");
  for (const { label, examples } of RISKY_PATTERNS) {
    // 给具体说法,不给正则源码:正则是给 checkCompliance 匹配用的,
    // 让模型去展开 `(保|包)(过|会|中|就业)` 只会记个大概(评审 #183)
    lines.push(`- ${label}:「${examples.join("」「")}」若在上下文中构成无依据的宣传或担保，应调整；引用、否定、分析不按字面定罪。`);
  }
  lines.push("");
  lines.push("### 当前渠道需留意的引导表达（结合实际用途判断）");
  // #174 里 channels.ts 的注释写着「LLM 复查时由 buildCompliancePrompt 自动跑过本表」——
  // 这就是那个消费点。和广告法极限词分开列:那是法规,这是平台规则,后果也不同
  // (限流 / 删帖 / 封号),对模型说清楚区别比混成一堆更管用(评审 #183)。
  const channelWords = getChannelBannedWords(channel);
  if (channelWords.length > 0) {
    lines.push(channelWords.map((w) => `「${w}」`).join("、"));
    lines.push("");
  }
  lines.push("### 当前渠道(平台软文红线)");
  // ?? "":channel 在 PR-B 里来自 task.channel(库里读出来的字符串),
  // 遇到改过名的老渠道会取到 undefined,拼进 system prompt 就是字面的 "undefined"
  lines.push(CHANNEL_RISK_TIPS[channel] ?? "");
  lines.push("");
  lines.push(
    "准确表述真实依据、范围与限制，不编造数据或背书。区分正常表达、措辞建议、实质性风险与待确认事项；不能仅凭词语断言违规、限流或处罚。",
  );

  return lines.join("\n");
}
