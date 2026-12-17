/**
 * B 线真人设隐私校验(评审 §3 M2 段 + roadmap 开放决策 3)。
 *
 * 用法:
 *   pnpm tsx scripts/sanitize-persona.ts <persona.json>
 *   pnpm tsx scripts/sanitize-persona.ts docs/fixtures/b-line-mock-persona.json
 *
 * 输出:
 *   exit 0 + 「✅ 通过」:无任何违规
 *   exit 1 + 违规列表:任何字段含 P0 隐私信息(真名 / 公司 / 地址 / 收入 / 账号 / 身份证)
 *   exit 0 + 警告列表:某些字段是边界 case(可能含真名但无法用规则 100% 判别),只警告不阻塞
 *
 * 配套文档:docs/16-b-line-real-persona-template.md
 * 配套 schema:scripts/seed-b-persona.ts 的 PersonaFile interface
 *
 * 设计取舍:
 * - 字符串规则 vs 列表规则:不维护「所有真人名」黑名单(不现实),
 *   用「真名模式」(2-3 字中文 + 形容词前缀)+「公司 / 学校黑名单」+「平台 URL」组合
 * - 误报 vs 漏报:宁可误报让 Owner 人工复核,不可漏报让真名入库
 * - 字段级粒度:违规报告带「fieldPath」(JSONPath 风格,例 "profile.background[0:30]」)
 */

import { readFileSync } from "node:fs";

type Severity = "violation" | "warning";
type FieldKind =
  | "real-name"
  | "company-name"
  | "school-name"
  | "address"
  | "phone-or-email"
  | "income-number"
  | "social-account-url"
  | "id-card"
  | "third-party-name";

interface Violation {
  severity: Severity;
  kind: FieldKind;
  fieldPath: string;
  snippet: string;
  rule: string;
}

// ─── 黑名单 ───────────────────────────────────────────────────────

/**
 * 国内常见大厂 / 外企(中文 + 英文)。真人设不能直接用真公司名。
 * 故意不全(不可能全),只列「Owner 知道是公司名」的样本,做启发式检测。
 *
 * 注意:**平台名**(小红书 / 知乎 / B 站 / 微博 / 抖音 / 快手)不在这里。
 * 描述「小红书潜水 2 年」是平台使用状态,不是公司名;放这里会误报。
 * 平台名是否违规由具体语境判定(见下面的「在 X 平台」特例)。
 */
const COMPANY_KEYWORDS: string[] = [
  // 互联网大厂
  "字节跳动", "ByteDance", "腾讯", "Tencent", "阿里", "阿里巴巴", "Alibaba",
  "百度", "Baidu", "美团", "Meituan", "京东", "拼多多", "Pinduoduo", "PDD",
  "网易", "NetEase", "快手", "Kuaishou", "滴滴", "Didi",
  "小米", "Xiaomi", "华为", "Huawei", "OPPO", "vivo",
  // 国外大厂
  "Google", "谷歌", "Meta", "Facebook", "Amazon", "亚马逊", "Microsoft", "微软",
  "Apple", "苹果", "Netflix", "Tesla", "特斯拉", "OpenAI", "Anthropic",
  "Twitter", "LinkedIn", "Salesforce", "Oracle", "IBM",
  // 投资 / 咨询
  "高盛", "Goldman Sachs", "摩根", "Morgan Stanley", "JPMorgan", "麦肯锡", "McKinsey",
  "贝恩", "Bain", "波士顿咨询", "BCG",
  // 知名创业公司
  "字节", "Keep", "猿辅导", "作业帮", "SHEIN",
  "Temu", "TikTok",
];

/**
 * 知名高校(中文 + 英文)。真人设不应写真实学校名。
 */
const SCHOOL_KEYWORDS: string[] = [
  // 国内 985
  "清华", "Tsinghua", "北大", "PKU", "Peking", "复旦", "Fudan", "交大", "上海交大", "SJTU",
  "浙大", "Zhejiang", "ZJU", "中科大", "USTC", "南大", "Nanjing", "NJU",
  "人大", "Renmin", "北航", "Beihang", "北师大", "BNU", "武大", "Wuhan",
  "华科", "HUST", "中山", "中大", "Sun Yat-sen", "SYSU", "厦大", "Xiamen",
  // 国外
  "MIT", "Stanford", "哈佛", "Harvard", "Yale", "耶鲁", "Cambridge", "牛津", "Oxford",
  "Princeton", "普林斯顿", "Berkeley", "Caltech", "CMU", "Carnegie Mellon",
];

/**
 * 国内城市 + 区(检测「真实住址」用)。
 * 区级别列表只列知名区,避免误报「经济特区」「高新区」之类的行业词。
 */
const CITY_KEYWORDS: string[] = [
  "北京", "上海", "广州", "深圳", "杭州", "成都", "南京", "武汉", "西安", "重庆",
  "天津", "苏州", "厦门", "青岛", "长沙", "郑州", "济南", "合肥", "福州",
  "东莞", "佛山", "无锡", "宁波", "温州", "嘉兴", "金华", "台州", "绍兴",
  // 一线/新一线行政区(选知名区)
  "海淀区", "朝阳区", "西城区", "东城区", "丰台区", "石景山区", "通州区", // 北京
  "浦东新区", "黄浦区", "徐汇区", "长宁区", "静安区", "普陀区", "虹口区", // 上海
  "天河区", "越秀区", "海珠区", "白云区", "番禺区", "南沙区", // 广州
  "南山区", "福田区", "罗湖区", "宝安区", "龙岗区", "龙华区", // 深圳
  "西湖区", "拱墅区", "上城区", "滨江区", "余杭区", // 杭州
];

/**
 * 平台 URL 模式(真账号链接)。
 */
const SOCIAL_URL_PATTERNS: RegExp[] = [
  /xiaohongshu\.com\/user-profile\/[a-f0-9]+/i,
  /xiaohongshu\.com\/@[^\s/?]+/i,
  /weibo\.com\/u\/\d+/i,
  /zhihu\.com\/people\/[a-z0-9-]+/i,
  /bilibili\.com\/space\/\d+/i,
  /douyin\.com\/user\/[A-Za-z0-9_-]+/i,
  /douyin\.com\/@[^\s/?]+/i,
  /kuaishou\.com\/profile\/[a-z0-9]+/i,
  /mp\.weixin\.qq\.com\/s\/[a-zA-Z0-9_-]+/i,
  /linkedin\.com\/in\/[a-z0-9-]+/i,
  /twitter\.com\/[a-z0-9_]+/i,
  /x\.com\/[a-z0-9_]+/i,
  /github\.com\/[a-z0-9-]+/i,
  /instagram\.com\/[a-z0-9_.]+/i,
];

// ─── 检测函数 ─────────────────────────────────────────────────────

/**
 * 启发式检测「像真人名」(违反时给 warning 而不是 violation,因为无法 100% 判别)。
 *
 * 收紧到「典型「人名 + 关系」短语」,避免「产品经理」「设计师」这种
 * 职位词被误判为真名。
 *
 * 匹配:
 *   「我叫 / 我朋友 / 认识」 + 2-3 字中文
 *   「张老师 / 李同学 / 王医生」+ 称呼
 *   「叫 XXX」
 */
const REAL_NAME_PATTERNS: RegExp[] = [
  /我(?:们|家)?(?:叫|是|有)?[一-龥]{2,3}(?=$|[\s,。.!?;])/g, // 我叫张三
  /认识[一-龥]{2,3}(?=$|[\s,。.!?;])/g, // 认识张三
  /(?:我|俺)(?:的|家)?(?:朋友|同事|同学|老板|下属|室友|闺蜜)[一-龥]{2,3}(?=$|[\s,。.!?;])/g, // 我朋友张三
  /[一-龥]{2,3}(?:老师|医生|律师|教授|博士|校友|同学)(?=$|[\s,。.!?;])/g, // 张老师 / 李同学
  /叫[一-龥]{2,3}(?=$|[\s,。.!?;])/g, // 叫张三
  /微信[一-龥0-9_-]{4,}/g, // 微信号
  /QQ[:：\s]*[0-9]{5,}/g, // QQ 号
];

/**
 * 检测「真实联系方式」
 */
const PHONE_EMAIL_PATTERNS: RegExp[] = [
  /\b1[3-9]\d{9}\b/g, // 中国大陆手机号
  /\b\w+@\w+\.\w+\b/g, // 邮箱
  /微信[::]\s*[a-zA-Z][a-zA-Z0-9_-]{4,}/g, // 微信号(简化)
];

/**
 * 检测「收入 / 资产数字」
 */
const INCOME_KEYWORDS: RegExp[] = [
  /(?:年薪|月薪|月入|收入|工资|薪水|资产|存款|余额|流水)[\s\S]{0,8}?\d+[万千百]?/g,
  /\d+[万千百]?(?:年薪|月薪|月入|年收入|月收入|资产|存款)/g,
];

/**
 * 检测「身份证号」(18 位 / 15 位)
 */
const ID_CARD_PATTERN: RegExp = /\b[1-9]\d{14}(\d{2}[0-9Xx])?\b/g;

// ─── 核心校验函数 ───────────────────────────────────────────────

/**
 * 遍历对象,递归检查所有 string 字段。
 * 返回 violation 列表(可能含 violation 和 warning 两种 severity)。
 */
export function validatePersona(data: unknown, basePath = ""): Violation[] {
  const violations: Violation[] = [];

  function walk(value: unknown, path: string): void {
    if (typeof value === "string") {
      checkString(value, path, violations);
    } else if (Array.isArray(value)) {
      value.forEach((item, i) => walk(item, `${path}[${i}]`));
    } else if (value !== null && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        walk(v, path ? `${path}.${k}` : k);
      }
    }
  }

  walk(data, basePath);
  return violations;
}

function checkString(value: string, path: string, out: Violation[]): void {
  // ─── violation 级别:明显违规,reject 入库 ───

  // 公司名
  for (const company of COMPANY_KEYWORDS) {
    if (value.includes(company)) {
      push(out, "violation", "company-name", path, value, `含公司名「${company}」—— 改用「某中厂」「前互联网公司」等抽象描述`);
    }
  }

  // 学校名
  for (const school of SCHOOL_KEYWORDS) {
    // 边界:避免「清华」匹配到「清华大学」之类的扩展,但要匹配「我在清华」「清华毕业」
    if (value.includes(school) && !isFalsePositive(school, value)) {
      push(out, "violation", "school-name", path, value, `含学校名「${school}」—— 改用「某 985」「国内 top2」等抽象描述`);
    }
  }

  // 城市 + 区(具体地理信息)
  for (const city of CITY_KEYWORDS) {
    if (value.includes(city) && /[一-龥]/.test(city)) {
      // 排除「在杭州」类描述(可能 OK),只在「家住 / 住址 / 来自」等场景报警
      if (/(?:住|家|在|来自|户籍|地址).{0,4}/.test(value)) {
        push(out, "violation", "address", path, value, `含「${city}」具体地址 —— 改用「一线城市」「新一线」抽象描述`);
      }
    }
  }

  // 联系方式
  for (const pat of PHONE_EMAIL_PATTERNS) {
    const matches = value.match(pat);
    if (matches) {
      for (const m of matches) {
        push(out, "violation", "phone-or-email", path, value, `含联系方式「${m}」—— 改用「愿意接受反馈」等抽象描述`);
      }
    }
  }

  // 身份证
  for (const m of value.match(ID_CARD_PATTERN) ?? []) {
    if (m.length === 15 || m.length === 18) {
      push(out, "violation", "id-card", path, value, `含身份证号「${m.slice(0, 6)}****」—— 严禁提交`);
    }
  }

  // 社交账号 URL
  for (const pat of SOCIAL_URL_PATTERNS) {
    const m = value.match(pat);
    if (m) {
      push(out, "violation", "social-account-url", path, value, `含社交账号链接「${m[0]}」—— 改用「小红书潜水 2 年但没发过」等状态描述`);
    }
  }

  // 收入数字
  for (const pat of INCOME_KEYWORDS) {
    const matches = value.match(pat);
    if (matches) {
      for (const m of matches) {
        push(out, "violation", "income-number", path, value, `含收入数字「${m}」—— 改用「目标月入 5k-10k」区间描述`);
      }
    }
  }

  // ─── warning 级别:启发式检测,可能误报,人工复核 ───

  for (const pat of REAL_NAME_PATTERNS) {
    const matches = value.match(pat);
    if (matches) {
      for (const m of matches) {
        push(out, "warning", "real-name", path, value, `疑似真人名「${m}」—— 确认是化名后再入库`);
      }
    }
  }
}

function isFalsePositive(school: string, context: string): boolean {
  // 「清华大学」匹配「清华」时,可能是有意义的扩展词。但「清华毕业」「在清华」就是违规。
  // 简化:含「毕业」「在」「来自」+ 学校名 才算违规
  if (context.includes(school + "大学") && !/(毕业|在|来自|读|校友)/.test(context)) {
    return true;
  }
  return false;
}

function push(
  out: Violation[],
  severity: Severity,
  kind: FieldKind,
  fieldPath: string,
  context: string,
  rule: string,
): void {
  // snippet:截取违规片段,前后各 10 个字符
  const idx = findKeywordIndex(context, kind);
  const start = Math.max(0, idx - 10);
  const end = Math.min(context.length, idx + 30);
  const snippet = (start > 0 ? "..." : "") + context.slice(start, end) + (end < context.length ? "..." : "");

  out.push({ severity, kind, fieldPath, snippet, rule });
}

function findKeywordIndex(context: string, kind: FieldKind): number {
  // 找第一个违规关键字位置(简化:对每种 kind 跑一次黑名单/模式)
  const keys: Record<FieldKind, string[]> = {
    "real-name": [], // pattern-only
    "company-name": COMPANY_KEYWORDS,
    "school-name": SCHOOL_KEYWORDS,
    "address": CITY_KEYWORDS,
    "phone-or-email": [],
    "income-number": [],
    "social-account-url": [],
    "id-card": [],
    "third-party-name": [],
  };
  for (const k of keys[kind] ?? []) {
    const i = context.indexOf(k);
    if (i >= 0) return i;
  }
  return 0;
}

// ─── CLI 入口 ─────────────────────────────────────────────────────

function main(): void {
  const path = process.argv[2];
  if (!path) {
    console.error("用法: pnpm tsx scripts/sanitize-persona.ts <persona.json>");
    process.exit(2);
  }

  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    console.error(`❌ 读文件失败:${path} — ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    console.error(`❌ JSON 解析失败:${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }

  const violations = validatePersona(data);
  const fatal = violations.filter((v) => v.severity === "violation");
  const warnings = violations.filter((v) => v.severity === "warning");

  console.log(`\n[sanitize-persona] 文件: ${path}`);
  console.log(`[sanitize-persona] 违规: ${fatal.length}    警告: ${warnings.length}\n`);

  if (fatal.length > 0) {
    console.log("❌ 违规(必须修改才能入库):");
    for (const v of fatal) {
      console.log(`  [${v.kind}] ${v.fieldPath}`);
      console.log(`    片段: ${v.snippet}`);
      console.log(`    规则: ${v.rule}`);
      console.log();
    }
  }

  if (warnings.length > 0) {
    console.log("⚠️  警告(可能误报,人工复核):");
    for (const v of warnings) {
      console.log(`  [${v.kind}] ${v.fieldPath}`);
      console.log(`    片段: ${v.snippet}`);
      console.log(`    规则: ${v.rule}`);
      console.log();
    }
  }

  if (fatal.length === 0 && warnings.length === 0) {
    console.log("✅ 通过所有隐私校验");
  } else if (fatal.length === 0) {
    console.log("✅ 无违规(有警告,人工复核后可入库)");
  } else {
    console.log("❌ 有违规,必须修改后重跑");
  }

  process.exit(fatal.length > 0 ? 1 : 0);
}

// 仅在直接调用时跑 main。import.meta.url 是 URL-encoded,process.argv[1] 是 plain path,
// 中文目录会不一致;decodeURIComponent 兼容两端
const isDirectCall = decodeURIComponent(import.meta.url).endsWith(process.argv[1] ?? "");
if (isDirectCall) {
  main();
}