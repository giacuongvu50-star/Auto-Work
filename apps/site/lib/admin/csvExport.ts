const FORMULA_TRIGGER = /^[=+\-@\t\r]/;
const PURE_NUMBER = /^-?\d+(?:\.\d+)?$/;

const BEIJING_DATETIME = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

export function escapeAdminCsvCell(raw: string | number | null | undefined): string {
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

export function formatAdminCsvTimestamp(value: Date | string | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return BEIJING_DATETIME.format(date).replace(/\//g, "-");
}

/**
 * 构建带 UTF-8 BOM 与 CRLF 换行的标准 CSV（Windows Excel / WPS 打开中文不乱码）。
 */
export function buildAdminCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>,
): string {
  const lines = [headers.map(escapeAdminCsvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeAdminCsvCell).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function buildAdminExportFilename(kind: string, now = new Date()): string {
  const safeKind = kind.replace(/[^a-z0-9_-]/gi, "").toLowerCase() || "export";
  const date = now.toISOString().slice(0, 10);
  return `gravity-${safeKind}-${date}.csv`;
}
