import { dialog } from "electron";
import { writeFileSync } from "node:fs";
import type { MetricEntry } from "@gravity/core";
import { genId } from "@gravity/core";
import { generateWeeklyReview } from "./agent/service";
import { secureHandle } from "./ipcSecurity";
import {
  addMetricEntry,
  listAccountStatSnapshots,
  listMetricEntries,
  listPublishOverview,
  listWeeklyReviews,
} from "./repo";

async function saveUtf8TextDialog(options: {
  title: string;
  content: string;
  emptyError: string;
  fallbackName: string;
  requestedName?: string;
  filterName: string;
  ext: string;
}): Promise<{ canceled: boolean; savedPath?: string }> {
  if (!options.content.trim()) {
    throw new Error(options.emptyError);
  }
  const rawName = (options.requestedName || options.fallbackName).trim();
  const safeBase = rawName
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .replace(/\.+$/g, "")
    .trim();
  const suffix = `.${options.ext}`;
  const defaultPath = safeBase
    ? safeBase.toLowerCase().endsWith(suffix)
      ? safeBase
      : `${safeBase}${suffix}`
    : options.fallbackName;
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: options.title,
    defaultPath,
    filters: [{ name: options.filterName, extensions: [options.ext] }],
  });
  if (canceled || !filePath) {
    return { canceled: true };
  }
  writeFileSync(filePath, options.content, "utf-8");
  return { canceled: false, savedPath: filePath };
}

/**
 * 注册数据指标与周报复盘相关 IPC（指标历史、手动回填、CSV/Markdown 导出、周报生成与查询）。
 */
export function registerReviewMetricsIpc(): void {
  secureHandle("metrics:history", (_e, publishRecordId: string) => listMetricEntries(publishRecordId));
  secureHandle("accounts:stats-history", (_e, accountId: string) => listAccountStatSnapshots(accountId));

  secureHandle(
    "metrics:record",
    async (_e, payload: { publishRecordId: string; values: Partial<MetricEntry> }) => {
      const entry: MetricEntry = {
        id: genId("met"),
        publishRecordId: payload.publishRecordId,
        capturedAt: Date.now(),
        views: payload.values.views,
        likes: payload.values.likes,
        comments: payload.values.comments,
        favorites: payload.values.favorites,
        clicks: payload.values.clicks,
        signups: payload.values.signups,
        note: payload.values.note,
      };
      await addMetricEntry(entry);
      return listPublishOverview();
    },
  );

  secureHandle(
    "metrics:export-csv",
    async (_e, payload: { defaultName?: string; content?: string }) =>
      saveUtf8TextDialog({
        title: "导出作品表现 CSV",
        content: typeof payload?.content === "string" ? payload.content : "",
        emptyError: "当前没有可导出的作品数据",
        fallbackName: "作品表现明细.csv",
        requestedName: payload?.defaultName,
        filterName: "CSV 表格",
        ext: "csv",
      }),
  );

  secureHandle("review:generate", () => generateWeeklyReview());
  secureHandle("review:list", () => listWeeklyReviews());

  secureHandle(
    "review:export-markdown",
    async (_e, payload: { defaultName?: string; content?: string }) =>
      saveUtf8TextDialog({
        title: "导出周报 Markdown",
        content: typeof payload?.content === "string" ? payload.content : "",
        emptyError: "当前周报内容为空，无法导出",
        fallbackName: "每周创作复盘.md",
        requestedName: payload?.defaultName,
        filterName: "Markdown 文档",
        ext: "md",
      }),
  );
}
