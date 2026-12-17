/**
 * 评论跟进调度(comment-followup)的 settings 键 —— 全仓唯一来源。
 *
 * 评审 §3 段(PR-C):与 AUTO_PUBLISH_KEYS 同性质。渲染层传 camelCase,settings 表存
 * snake_case;读写两侧通过 COMMENT_FOLLOWUP_KEYS 集中映射,不可能对不上。
 *
 * 默认全部 opt-in:
 * - enabled 默认 "0" — 用户没主动开就不跑(避免后台悄悄扫数据)
 * - llmConsent 默认 "0" — LLM 调用必须显式同意(避免悄悄烧 deepseek 配额)
 * 即使 llmConsent="0",scheduler 仍会扫 + 推 banner(让用户看到「有 12 条高意向未回复」),
 * 用户点 banner 进 CommentsCenter 时再提示开 LLM。
 *
 * dismissedRecords(PR-F 后续):用户关 banner 后存 recordId,下次推送过滤。
 * JSON 数组存 settings.value(本期 settings KV 无 list 类型,JSON 是单字段扩展最低成本)。
 */

/** 渲染层字段名 → settings 表里的键名 */
export const COMMENT_FOLLOWUP_KEYS = {
  enabled: "comment_followup_enabled",
  intervalMin: "comment_followup_interval_min",
  staleDays: "comment_followup_stale_days",
  llmConsent: "comment_followup_llm_consent",
  /**
   * 评审 §3 段(PR-F 后续):用户关闭 banner 后下次推送不再打扰。
   * 存 JSON 字符串数组 —— 本期 settings KV 没 list 类型,JSON 编码是单字段扩展成本最低的方案。
   * 上限 100 条(读侧裁剪,避免用户长期关 banner 后 settings 单行无限膨胀)。
   */
  dismissedRecords: "comment_followup_dismissed_records",
} as const;

export type CommentFollowupField = keyof typeof COMMENT_FOLLOWUP_KEYS;

/** 各字段默认值(字符串形式,与 settings 表一致) */
export const COMMENT_FOLLOWUP_DEFAULTS: Record<CommentFollowupField, string> = {
  enabled: "0", // 默认关闭,用户必须主动开启
  intervalMin: "15", // 15 分钟扫一轮
  staleDays: "7", // 只处理 7 天前的高意向评论
  llmConsent: "0", // 默认不调 LLM,必须在 UI 显式同意
  dismissedRecords: "[]", // 没关过 banner
};

/** dismissedRecords 上限,防止长期使用无限增长 */
export const DISMISSED_RECORDS_MAX = 100;

/**
 * 评审 §3 段(PR-F 后续):从 settings 字符串解析 dismissed recordIds。
 * 容错策略:解析失败 / 非数组 / 元素非字符串 → 返空数组(降级而非抛错)。
 * 长度裁剪到 DISMISSED_RECORDS_MAX,防止用户长期关 banner 后单行 settings 膨胀。
 *
 * 提到模块级(而不是 inline 在 ipc.ts 里)是为了让单元测试不需要 mock electron。
 */
export function parseDismissedRecords(raw: string | null): string[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const ids = parsed.filter((x): x is string => typeof x === "string");
  return ids.slice(-DISMISSED_RECORDS_MAX);
}

/**
 * 渲染层字段名 → 设置键;不认识的字段返 null(白名单,防止经这个通道写任意设置)。
 *
 * 用 Object.hasOwn 而不是直接索引:`COMMENT_FOLLOWUP_KEYS["__proto__"]` 取到的是
 * Object.prototype —— 真值,会被当成"合法键"放行,然后拿一个对象去当设置键写。
 * `constructor` / `toString` 同理。这条是配套测试抓出来的。
 */
export function settingKeyFor(field: string): string | null {
  if (!Object.hasOwn(COMMENT_FOLLOWUP_KEYS, field)) return null;
  return (COMMENT_FOLLOWUP_KEYS as Record<string, string>)[field];
}