import type { MediaAccount } from "@gravity/core";
import { CHANNEL_LABELS } from "@gravity/core";
import type { OverviewItem } from "@/components/data/MetricRow";

const FORMULA_TRIGGER = /^[=+\-@\t\r]/;
const PURE_NUMBER = /^-?\d+(?:\.\d+)?$/;

export function escapeCsvCell(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  let text = String(raw);
  if (FORMULA_TRIGGER.test(text) && !PURE_NUMBER.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function formatLocalTimestamp(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function buildDataCenterCsvFilename(scopeLabel: string, now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const datePart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const safeScope = (scopeLabel || "全部")
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .replace(/\.+$/g, "")
    .slice(0, 24);
  return `作品表现明细-${safeScope || "全部"}-${datePart}.csv`;
}

/**
 * 导出带 UTF-8 BOM 与 CRLF 换行的标准 CSV（Windows Excel / WPS 打开中文不乱码）。
 */
export function buildDataCenterCsv(items: OverviewItem[], accounts: MediaAccount[]): string {
  const accountMap = new Map(accounts.map((a) => [a.id, a.displayName]));
  const headers = [
    "作品标题",
    "渠道",
    "账号",
    "发布时间",
    "阅读/播放",
    "点赞",
    "评论",
    "收藏",
    "作品链接",
    "最近采集时间",
  ];
  const rows = [headers.map(escapeCsvCell).join(",")];
  for (const item of items) {
    const title = item.task?.topic ?? item.record.title ?? "已登记作品";
    const channelLabel = CHANNEL_LABELS[item.record.channel] ?? item.record.channel;
    const accountName = item.record.accountId
      ? (accountMap.get(item.record.accountId) ?? "未记录账号归属")
      : "未记录账号归属";
    const m = item.latestMetric;
    rows.push(
      [
        title,
        channelLabel,
        accountName,
        formatLocalTimestamp(item.record.publishedAt),
        typeof m?.views === "number" ? m.views : "",
        typeof m?.likes === "number" ? m.likes : "",
        typeof m?.comments === "number" ? m.comments : "",
        typeof m?.favorites === "number" ? m.favorites : "",
        item.record.url ?? "",
        formatLocalTimestamp(m?.capturedAt),
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
