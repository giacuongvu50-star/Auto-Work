/** 控制台页面共用的展示格式化(纯函数,服务端组件里直接用) */

// 固定按北京时区展示:服务器在赫尔辛基(UTC),不指定时区会让时间差 5~8 小时
const DATE_FMT = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const DATETIME_FMT = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function fmtMoney(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`;
}

/** 相对时间(分钟 / 小时 / 天前)—— 看板与列表通用 */
export function fmtTime(d: Date | null): string {
  if (!d) return "—";
  const min = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.floor(h / 24)} 天前`;
}

export function fmtDate(d: Date | null): string {
  return d ? DATE_FMT.format(d) : "—";
}

export function fmtDateTime(d: Date | null): string {
  return d ? DATETIME_FMT.format(d) : "—";
}

/** token 数按万展示,避免长串数字挤爆表格 */
export function fmtTokens(n: number): string {
  if (n < 10_000) return n.toLocaleString("zh-CN");
  return `${(n / 10_000).toFixed(1)} 万`;
}

/**
 * badge 配色(hardcode,v1 不抽 utility)。
 *
 * ⚠️ 这个函数**不只服务档位**:alerts 页面拿它给渠道 badge 上色(`planBg(c.channel)`),
 * 渠道名不在档位集合里、走 fallback —— 别把 fallback 当成「这个档位没配色」的痕迹删掉。
 *
 * 档位按阶梯给色:free 灰 → pro 琥珀 → plus 青 → business 品牌紫(紫是品牌色,留给最高档)。
 * **加档位时这里必须跟着加**:漏了会掉进灰 fallback,和 free 的灰几乎分不出来,肉眼查不出
 * —— Plus 就是这么漏了一整段时间,2026-09-21 才补上。
 */
export function planBg(plan: string): string {
  if (plan === "business") return "rgba(91,61,245,.1)";
  if (plan === "plus") return "rgba(20,184,166,.1)";
  if (plan === "pro") return "rgba(245,158,11,.1)";
  if (plan === "free") return "rgba(113,113,122,.1)";
  return "rgba(28,28,32,.05)";
}

export function planFg(plan: string): string {
  if (plan === "business") return "#5b3df5";
  if (plan === "plus") return "#0f766e";
  if (plan === "pro") return "#a16207";
  if (plan === "free") return "#52525b";
  return "#1c1c20";
}

/** 订阅 / 账单状态中文名(未知状态原样透出,便于发现新状态) */
const STATUS_TEXT: Record<string, string> = {
  pending: "待支付",
  active: "生效中",
  past_due: "逾期",
  canceled: "已取消",
  expired: "已过期",
  inactive: "未订阅",
  draft: "草稿",
  issued: "待支付",
  paid: "已支付",
  void: "已作废",
};

export function statusText(status: string): string {
  return STATUS_TEXT[status] ?? status;
}

/** 用量 kind(usage_records.kind / tenant_quotas.quota_kind)中文名 */
const KIND_TEXT: Record<string, string> = {
  llm_flash: "Flash 生成模型",
  llm_pro: "Pro 推理模型",
  image_gen: "图片生成",
  video_gen: "视频生成",
  platform_publish: "平台发布",
};

export function kindText(kind: string): string {
  return KIND_TEXT[kind] ?? kind;
}
