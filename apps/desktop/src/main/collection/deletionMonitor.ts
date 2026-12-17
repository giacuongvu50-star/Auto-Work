import { idParserFor, zhihuId, type PublishRecord } from "@gravity/core";
import type { apiV1 } from "../apiClient";
import type { PublishedNoteCollector } from "./publishedNote";

type Api = Pick<typeof apiV1, "listPublishOverview" | "listMediaAccounts" | "verifyPublishRecord">;

const CHECK_INTERVAL_MS = 30 * 60_000;
const INITIAL_DELAY_MS = 30_000;
const RECENT_MS = 14 * 24 * 60 * 60_000;
const MAX_PER_ROUND = 10;

/**
 * 已发布作品删除核实（docs/53）。
 *
 * 每 30 分钟用插件在后台开一个创作中心标签页，按作品 ID 核实最近的知乎长文是否还在。
 * **不自动删除**：连续两次 missing 由服务端记成「疑似已删除」，界面提示用户确认。
 * 浏览器没开、插件不支持、账号身份不对：跳过/记 unknown，不把「没读到」当删除。
 */
export function startDeletionMonitor(input: {
  api: Api;
  records: PublishedNoteCollector;
  online: () => boolean;
  authenticated: () => boolean;
  onChecked?: (record: PublishRecord, suspected: boolean) => void;
}) {
  let running = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const round = async () => {
    if (running || !input.online() || !input.authenticated() || !input.records.canVerify()) return;
    running = true;
    try {
      const [{ overview }, { accounts }] = await Promise.all([input.api.listPublishOverview(), input.api.listMediaAccounts()]);
      const now = Date.now();
      const candidates = overview
        .filter(item => item.record.channel === "zhihu"
          && item.record.source !== "external"
          && !item.record.deletedAt
          && now - item.record.publishedAt <= RECENT_MS)
        .sort((a, b) => b.record.publishedAt - a.record.publishedAt)
        .slice(0, MAX_PER_ROUND);
      for (const { record } of candidates) {
        if (!input.online() || !input.records.canVerify()) break;
        const account = accounts.find(a => a.id === record.accountId);
        const expectedAccountId = idParserFor("zhihu")?.account(account?.profileUrl ?? null) ?? null;
        // 只核实文章（/p/<id>）；回答/想法不在创作中心文章列表里，误判成 missing 没有意义。
        const expectedNoteId = zhihuId(record.url, "article");
        if (!expectedAccountId || !expectedNoteId) continue;
        try {
          const result = await input.records.verifyRecord({ expectedAccountId, expectedNoteId, title: recordTitle(record) });
          const updated = await input.api.verifyPublishRecord(record.id, result.status, result.detail);
          input.onChecked?.(updated.record ?? record, !!updated.record?.deletionSuspectedAt);
        } catch {
          // 单条失败不影响其余；下一轮从同一批记录重新开始。
        }
      }
    } catch {
      // 服务端不可达/没有活跃档案：下一轮再试。
    } finally {
      running = false;
    }
  };
  const kickoff = setTimeout(() => void round(), INITIAL_DELAY_MS);
  timer = setInterval(() => void round(), CHECK_INTERVAL_MS);
  return {
    stop: () => { clearTimeout(kickoff); if (timer) clearInterval(timer); },
    /** 供测试/手动触发；生产定时器只是调用它。 */
    checkNow: round,
  };
}

function recordTitle(record: PublishRecord): string {
  return record.title?.trim() || "";
}
