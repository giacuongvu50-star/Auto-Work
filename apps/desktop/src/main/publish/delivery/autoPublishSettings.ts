import type { Channel } from "@gravity/core";
// 截止时间的键名由 **core** 出唯一一份:调度器(publisher.ts)按渠道读它,设置层这边写它。
// 本文件开头那段注释记的正是「同一个键名抄三份、从此没对上过」的事故 —— 别再抄第四份。
import { DEADLINE_HOURS_KEY_BY_CHANNEL } from "@gravity/core";

/**
 * 自动发布相关的 settings 键 —— 全仓唯一来源。
 *
 * 起因:渲染层传的是 camelCase(`xhsEnabled`),而 settings 表里存的、以及
 * publisher / healthCheck 读的是 snake_case(`auto_publish_xhs`)。原来
 * `settings:set-auto-publish` 直接拿 payload 的键当设置键写,两边**从来没对上过**:
 * 打开自动发布写的是 `xhsEnabled="1"`,publisher 的 tick 读 `auto_publish_xhs`
 * 永远是 null → 整条自动发布调度从来没真正跑起来,健康监测同理,设置页重开也
 * 读不回勾选状态。全仓 grep `auto_publish_xhs` 只有读、没有写,就是这个原因。
 *
 * 之前这些键名在 ipc.ts(读)、ipc.ts(写)、publisher.ts(KEY_* 常量)三处
 * 各抄了一遍 —— publisher 的注释还写着"集中常量,避免散落各处",但那只是它自己
 * 那一份集中。集中到这里,读写两侧引用同一个对象,不可能再对不上。
 */

/** 渲染层字段名 → settings 表里的键名 */
export const AUTO_PUBLISH_KEYS = {
  /**
   * **逐渠道**的自动发布开关(2026-09-22)。
   *
   * 原先只有一个 `auto_publish_xhs`,而调度器拿它当**全局**开关用 —— 于是
   * 「开了小红书」会连带把知乎的排队任务也发出去,**而用户从没对知乎点过同意**。
   * 自动发布是逐平台的知情同意(PRD §6),开关就得逐平台。
   *
   * 小红书沿用老键名(已有用户的配置在这里),不迁移。
   */
  xhsEnabled: "auto_publish_xhs",
  zhihuEnabled: "auto_publish_zhihu",
  bilibiliEnabled: "auto_publish_bilibili",
  douyinEnabled: "auto_publish_douyin",
  /**
   * **逐渠道**的同意记录(2026-09-22)。
   *
   * 原先只有一个 `risk_consent_xhs`,但知情同意是**逐平台**的,开关也已经按渠道拆开了
   * (`xhsEnabled` / `zhihuEnabled` / …)。于是设置页里开**知乎**自动发布,写进去的同意
   * 记录落在名为 `_xhs` 的键上,和小红书共用一条 —— 与 3245f4d 修的「开关」是同一类
   * 没拆干净:那次拆了开关,漏了同意记录。
   *
   * 小红书沿用老键名(已有用户的记录在这里),不迁移。
   * 值格式见 core 的 `formatConsentRecord`: `<ISO>|<文书编号>@<版本>`。
   */
  riskConsentXhs: "risk_consent_xhs",
  riskConsentZhihu: "risk_consent_zhihu",
  riskConsentBilibili: "risk_consent_bilibili",
  riskConsentDouyin: "risk_consent_douyin",
  freqPerDay: "risk_freq_per_day_xhs",
  humanizeMin: "risk_humanize_min_ms",
  humanizeMax: "risk_humanize_max_ms",
  consecutiveFailureThreshold: "risk_consecutive_failure_threshold",
  healthDropPct: "risk_health_drop_pct",
  /**
   * **逐渠道**的「前提不满足最多等多久」(小时,docs/41 §3.3 / §4)。
   *
   * 空 = 用默认:等到**计划时刻当天结束**。到了还不满足就转 `waiting_user_action` ——
   * 不设截止的话,任务会无限躺在 queued 里,用户过两天看到的是一条「待发」,而计划时刻
   * 是上周二,没有任何人告诉他那天没发成。
   */
  deadlineHoursXhs: DEADLINE_HOURS_KEY_BY_CHANNEL.xiaohongshu,
  deadlineHoursZhihu: DEADLINE_HOURS_KEY_BY_CHANNEL.zhihu,
  deadlineHoursBilibili: DEADLINE_HOURS_KEY_BY_CHANNEL.bilibili,
  deadlineHoursDouyin: DEADLINE_HOURS_KEY_BY_CHANNEL.douyin,
} as const;

/**
 * 渠道 → 它的开关字段名。`publisher` 逐渠道判断开关时用它。
 *
 * 用映射而不是拼字符串(`${channel}Enabled`):拼错一个字母会**静默**取到 undefined,
 * 而 undefined 在开关语义下等同「关」—— 表现为「自动发布莫名其妙不跑」,很难查。
 * 映射写错则是编译期错误。
 */
export const ENABLED_FIELD_BY_CHANNEL: Record<Channel, AutoPublishField> = {
  xiaohongshu: "xhsEnabled",
  zhihu: "zhihuEnabled",
  bilibili: "bilibiliEnabled",
  douyin: "douyinEnabled",
};

/**
 * 渠道 → 它的**同意记录**字段名。与 `ENABLED_FIELD_BY_CHANNEL` 同构,理由同那里 ——
 * 拼字符串会静默取到 undefined,而 undefined 在「有没有同意过」的语义下等同「没同意」,
 * 表现为「明明点了同意却还被拦」,很难查。
 */
export const RISK_CONSENT_FIELD_BY_CHANNEL: Record<Channel, AutoPublishField> = {
  xiaohongshu: "riskConsentXhs",
  zhihu: "riskConsentZhihu",
  bilibili: "riskConsentBilibili",
  douyin: "riskConsentDouyin",
};

export type AutoPublishField = keyof typeof AUTO_PUBLISH_KEYS;

/** 各字段默认值(字符串形式,与 settings 表一致) */
export const AUTO_PUBLISH_DEFAULTS: Record<AutoPublishField, string> = {
  // 全部默认关闭,用户必须**逐渠道**主动开启
  xhsEnabled: "0",
  zhihuEnabled: "0",
  bilibiliEnabled: "0",
  douyinEnabled: "0",
  riskConsentXhs: "",
  riskConsentZhihu: "",
  riskConsentBilibili: "",
  riskConsentDouyin: "",
  freqPerDay: "3",
  humanizeMin: "30000",
  humanizeMax: "120000",
  consecutiveFailureThreshold: "3",
  healthDropPct: "50",
  // 空串 = 没配,走 `unattendedDeadline` 的默认(当天结束)。不要在这里写 "0":
  // 0 小时会被算成「截止时间 = 计划时刻」,每条任务一到点就立刻转人工。
  deadlineHoursXhs: "",
  deadlineHoursZhihu: "",
  deadlineHoursBilibili: "",
  deadlineHoursDouyin: "",
};

/**
 * 渲染层字段名 → 设置键;不认识的字段返 null(白名单,防止经这个通道写任意设置)。
 *
 * 用 Object.hasOwn 而不是直接索引:`AUTO_PUBLISH_KEYS["__proto__"]` 取到的是
 * Object.prototype —— 真值,会被当成"合法键"放行,然后拿一个对象去当设置键写。
 * `constructor` / `toString` 同理。这条是配套测试抓出来的。
 */
export function settingKeyFor(field: string): string | null {
  if (!Object.hasOwn(AUTO_PUBLISH_KEYS, field)) return null;
  return (AUTO_PUBLISH_KEYS as Record<string, string>)[field];
}
