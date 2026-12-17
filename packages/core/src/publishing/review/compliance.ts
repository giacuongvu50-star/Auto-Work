import type { Channel, ComplianceIssue, ComplianceReport } from "../../types";

/**
 * Lexical candidate scan for contextual review. Matching a term is not a violation.
 * Historical report kinds remain for candidate location; user-facing decisions use
 * assessVariantCompliance, and publishing performs a fresh main-process AI review.
 */

/** 广告法极限词与高危词(命中即提示) */
export const BANNED_WORDS: string[] = [
  "最好", "最佳", "最优", "最强", "最先进", "最便宜", "最低价", "第一", "唯一", "首个", "首选",
  "顶级", "极品", "王牌", "全网第一", "全国第一", "世界级", "国家级", "宇宙级", "史无前例",
  "绝无仅有", "万能", "百分之百", "100%有效", "永久", "彻底根除", "根治", "治愈", "药到病除",
  "稳赚", "稳赢", "保赚", "躺赚", "暴富", "必涨", "保过", "包过", "包就业", "零风险", "无风险",
  "无效退款", "免检", "特供", "专供", "秒杀全网", "碾压", "吊打",
];

/**
 * 极限词是**子串匹配**,而子串不认语境 —— 于是两类正常表达会被当成广告承诺:
 *
 * - **序号**:「第一,小活儿成本偏高;第二,遇到不看文档的客户…」——「第一」是第 1 条;
 * - **否定**:「这套做法不是万能的」—— 语义与广告承诺正好相反。
 *
 * 2026-09-24 实机撞到的就是这两条:一篇知乎文章被闸门拦下,两处**全是误报**,
 * 而用户看到的只有「合规阻断 2 项:第一、万能」,读不出「它们其实没问题」。
 *
 * These narrow exclusions reduce obvious false candidates. Remaining matches must
 * be interpreted in the full article; they are never a standalone blocking verdict.
 */

/**
 * 否定词紧贴在极限词前面:「不是万能」「并非最好」。
 *
 * 裸「不」要留在最后一支,且整条**锚在词的紧前面**(`$`)—— 「不仅是全网第一」这种
 * 「不」开头却是**强调**的说法,中间隔着「仅是」,锚点会把它挡在外面。这正是不做
 * 整句检索的理由:句子里有个「不」就放过,等于把闸门拆了。
 */
const NEGATED_BEFORE = /(?:不是|不算|并非|而非|绝非|不存在|没有|算不上|称不上|谈不上|不)(?:什么|那么)?$/;

/** 「第一」后面直接跟量词 = 序数,不是排名宣称(第一次 / 第一步 / 第一时间) */
const ORDINAL_COUNTER_AFTER = /^(?:句|个|项|点|层|幕|段|种|组|部|场|套|张|类|波|行|屏|帧|秒|镜头|人称|性原理|次|步|时间|天|年|章|节|条|版|轮|批|阶段|部分|篇|页|季度|周|月|讲|集|课|印象|反应|感觉|眼)/;
/** 枚举里的「第一」后面是标点或「是」:「第一,…」「第一、…」「第一是…」 */
const ENUM_AFTER = /^(?:\s*[,，、。;；:：]|是)/;
/** 句首(段首或紧跟标点)—— 枚举那一支**必须**同时满足它 */
const CLAUSE_START_BEFORE = /(?:^|[\s,，。、;；:：!！?？(（「『【"'\n*-])$/;

/**
 * 这一处词法命中是否需要进入上下文复核。
 *
 * 逐个出现位置判断,而不是 `text.includes` 一锤定音:同一个词在一篇里可能既有
 * 序号用法又有宣称用法，分别定位后交给上下文复核。
 */
export function isRealBannedHit(text: string, word: string, at: number): boolean {
  const before = text.slice(Math.max(0, at - 6), at);
  const after = text.slice(at + word.length);
  if (NEGATED_BEFORE.test(before)) return false;
  if (word === "第一") {
    // 只看后面是不够的:「行业第一,值得信赖」后面同样是逗号 —— 枚举那一支因此
    // 额外要求它在句首。「销量第一」「行业第一」这类**前面挂着名词**的照旧拦。
    if (ORDINAL_COUNTER_AFTER.test(after)) return false;
    if (ENUM_AFTER.test(after) && CLAUSE_START_BEFORE.test(before)) return false;
  }
  return true;
}

/** 全文里这个极限词有没有**真的**命中(逐处过语境豁免) */
function hasRealBannedHit(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length)) {
    if (isRealBannedHit(text, word, at)) return true;
  }
  return false;
}

/**
 * 绝对化/夸大承诺的模式。
 *
 * `examples` 是给**提示词**用的(见 prompts/compliance.ts):正则是给
 * checkCompliance 匹配用的,直接把 `re.source` 塞进 prompt 等于让模型自己
 * 在脑子里展开 `(保|包)(过|会|中|就业)` 的笛卡尔积,`\s*` 之类更是纯噪声。
 * 举几个具体说法比给正则有效得多。示例和正则放在一起,改一处时不容易漏另一处。
 */
export const RISKY_PATTERNS: { re: RegExp; label: string; examples: string[] }[] = [
  { re: /稳(赚|赢|定盈利)/, label: "收益承诺", examples: ["稳赚", "稳赢", "稳定盈利"] },
  {
    re: /(百分之百|100\s*%)\s*(有效|成功|见效)/,
    label: "绝对化效果承诺",
    examples: ["百分之百有效", "100% 见效"],
  },
  { re: /(无|零)(副作用|风险)/, label: "绝对化安全承诺", examples: ["无副作用", "零风险"] },
  { re: /(治愈|根治|药到病除)/, label: "医疗效果宣称", examples: ["治愈", "根治", "药到病除"] },
  { re: /(保|包)(过|会|中|就业)/, label: "结果担保", examples: ["保过", "包过", "包就业"] },
  { re: /(必|绝对)(涨|赚|火)/, label: "确定性收益宣称", examples: ["必涨", "绝对赚", "必火"] },
];

/** 平台软文红线提示(按渠道) */
export const CHANNEL_RISK_TIPS: Record<Channel, string> = {
  xiaohongshu:
    "小红书对营销笔记审核严格:避免站外引流词(加微信/VX/私聊),少用二维码;疑似广告会被限流。建议以真实体验口吻写,商业合作走平台报备。",
  zhihu:
    "知乎反感硬广:回答需要有真实使用过程与细节,利益相关要声明;新号短期大量发同类推广回答容易被限流或封禁。",
  bilibili:
    "B站重真实与人格化:纯广告片效果差,以'我如何解决问题'为主线;商业内容需走商单流程(花火),避免硬性口播导流。",
  douyin:
    "抖音对营销内容审核严格:避免站外引流(尤其微信号),新号短期高频商业内容容易被限流;商单需走星图平台报备。",
};

/** AI 生成内容标识提醒(2025 年 9 月起《人工智能生成合成内容标识办法》实施) */
export const AI_LABEL_REMINDER =
  "内容由 AI 辅助生成:发布平台若提供\"AI 生成\"声明选项,建议勾选;对 AI 生成的图片/视频,平台要求添加显式标识。建议在发布前加入你的真实体验与修改,既降低合规风险也提升内容质量。";

/**
 * 阻断性问题的种类 —— 与 ComplianceReport.passed 直接相关。
 *
 * `soft_ad_risk` / `ai_label` 是 checkCompliance 无条件追加的软提醒
 *(《AI 生成合成内容标识办法》要求无论合规与否都展示),不参与拦截;
 * 照 `!passed` 一刀切会导致任何内容都发不出去。
 *
 * 放在 core 而不是各自定义:渲染层(审核中心的阻断/软性配色)与主进程
 * (发布前的三层闸门)必须用同一个集合。两边各抄一份的话,哪天往阻断项里
 * 加一类,「UI 显示为阻断」和「实际拦不拦」就会对不上,而且不会有任何报错。
 */
export const BLOCKING_COMPLIANCE_KINDS: ReadonlySet<ComplianceIssue["kind"]> = new Set([
  "banned_word",
  "risky_claim",
]);

/**
 * 各渠道的**平台**硬红线词(评审 #154「合规模型」,从 #174 抢救回来)。
 *
 * 与 BANNED_WORDS 的区别:那是广告法极限词(法规),这是平台规则 ——
 * 命中通常被限流 / 删帖 / 封号:
 *   - 小红书严禁站外引流(加微信 / 私聊 / 二维码)
 *   - 知乎反感直接推公众号 / 短链 / 二维码
 *   - B 站要求商业合作走商单流程,不能私信引流
 *   - 抖音严禁站外引流,口径同小红书
 *
 * 这张表在 #174 被误关时一起丢了(关闭理由是「已被 #165 覆盖」,而 #165
 * 从未合并),连带 shaok 那条评审的 🔴 1「渠道红线词没接进真正的闸门」也悬着。
 * 和 buildCompliancePrompt 是天然一对,放在一起,不再单独走一条 PR。
 */
export const CHANNEL_BANNED_WORDS: Record<Channel, string[]> = {
  xiaohongshu: ["加微信", "加 vx", "加 v", "+微信", "+wx", "私信", "私聊", "二维码"],
  zhihu: ["加微信", "私聊", "公众号", "扫码", "二维码", "短链"],
  bilibili: ["商务合作私信", "商务私信", "商务合作"],
  // #174 那张表只写了 4 个渠道,后加的渠道补齐时被 TS 的 Record<Channel, …> 当场拦下。
  // 抖音严禁站外引流,口径同小红书。
  douyin: ["加微信", "加 vx", "私信", "私聊", "二维码", "微信号"],
};

/** 单一渠道的红线词;未知渠道返空数组(不抛,调用方多来自库里读出的字符串) */
export function getChannelBannedWords(channel: Channel): string[] {
  return CHANNEL_BANNED_WORDS[channel] ?? [];
}

/**
 * 「通用 + 渠道」合并合规检查。
 *
 * 渠道命中额外产 kind="banned_word" 的 issue —— 用 kind 而不是 #174 原版的
 * `severity: "blocking"` 可选字段:可选字段把「阻断」从类型保证降级成了约定
 * (shaok 评审 #174 🟡 3),而 kind 已经被 BLOCKING_COMPLIANCE_KINDS 统一管着,
 * 渲染层配色、主进程三层闸门、这里的 passed 计算走的都是同一个集合。
 */
export function checkComplianceForChannel(text: string, channel: Channel): ComplianceReport {
  const base = checkCompliance(text, channel);
  const extra: ComplianceIssue[] = [];
  for (const word of getChannelBannedWords(channel)) {
    if (text.includes(word)) {
      extra.push({
        kind: "banned_word",
        term: word,
        detail: `[${channel} 红线]包含平台违规词「${word}」,极易被限流 / 删帖`,
        suggestion: "删除,或改为平台允许的引导方式(引流走平台报备 / 商单流程)",
      });
    }
  }
  const issues = [...base.issues, ...extra];
  return { passed: !issues.some((i) => BLOCKING_COMPLIANCE_KINDS.has(i.kind)), issues };
}

/** 对一段文本做合规检查 */
export function checkCompliance(text: string, channel?: Channel): ComplianceReport {
  const issues: ComplianceIssue[] = [];

  for (const word of BANNED_WORDS) {
    if (hasRealBannedHit(text, word)) {
      issues.push({
        kind: "banned_word",
        term: word,
        detail: `包含广告法极限词/高危词「${word}」`,
        suggestion: `删除或改为可验证的具体表述(例如给出数据、范围或"之一")`,
      });
    }
  }

  for (const { re, label } of RISKY_PATTERNS) {
    const m = text.match(re);
    if (m) {
      issues.push({
        kind: "risky_claim",
        term: m[0],
        detail: `疑似${label}:「${m[0]}」`,
        suggestion: "改为描述真实过程与个体体验,不做结果承诺",
      });
    }
  }

  if (channel) {
    issues.push({ kind: "soft_ad_risk", detail: CHANNEL_RISK_TIPS[channel] });
  }
  issues.push({ kind: "ai_label", detail: AI_LABEL_REMINDER });

  // banned_word / risky_claim 视为未通过;渠道提示与 AI 标识仅为提醒
  const passed = !issues.some((i) => BLOCKING_COMPLIANCE_KINDS.has(i.kind));
  return { passed, issues };
}
