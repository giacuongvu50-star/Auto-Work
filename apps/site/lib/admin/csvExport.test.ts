import { describe, expect, it } from "vitest";
import {
  buildAdminCsv,
  buildAdminExportFilename,
  escapeAdminCsvCell,
  formatAdminCsvTimestamp,
} from "./csvExport";

describe("admin csvExport", () => {
  it("转义逗号引号与潜在公式注入，保留合法负数与空值", () => {
    expect(escapeAdminCsvCell('hello,"world"')).toBe('"hello,""world"""');
    expect(escapeAdminCsvCell("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
    expect(escapeAdminCsvCell("@SUM(1+1)")).toBe("'@SUM(1+1)");
    expect(escapeAdminCsvCell(-99.5)).toBe("-99.5");
    expect(escapeAdminCsvCell(null)).toBe("");
  });

  it("生成带 UTF-8 BOM 与 CRLF 的标准表格文本", () => {
    const csv = buildAdminCsv(
      ["邮箱", "金额", "备注"],
      [
        ["admin@example.com", 9900, "正常,续费"],
        ["test@example.com", 0, "=HYPERLINK()"],
      ],
    );
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toBe(
      '\uFEFF邮箱,金额,备注\r\nadmin@example.com,9900,"正常,续费"\r\ntest@example.com,0,\'=HYPERLINK()\r\n',
    );
  });

  it("按北京时间格式化导出时间戳并生成安全文件名", () => {
    const dt = new Date(Date.UTC(2026, 11, 15, 2, 5, 9));
    expect(formatAdminCsvTimestamp(dt)).toBe("2026-12-15 10:05:09");
    expect(formatAdminCsvTimestamp(null)).toBe("");
    expect(buildAdminExportFilename("Payments/..*", dt)).toBe("gravity-payments-2026-12-15.csv");
  });
});
