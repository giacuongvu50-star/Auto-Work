import { describe, expect, it } from "vitest";
import { IN_FLIGHT_DISPLAY_STATES, PUBLISH_DISPLAY_LABELS, currentItem, isSuperseded, publishDisplayState, type PublishDisplayState } from "./publish-display";
import type { PublishJob, PublishJobStatusName } from "../../types";
import type { PublishPhase } from "./extension-publish";

const job = (status: PublishJobStatusName, phase?: PublishPhase): Pick<PublishJob, "status" | "payload"> => ({
  status,
  payload: {
    variantId: "v", title: "标题", body: "正文", hashtags: [], coverPaths: [],
    ...(phase ? { extension: { executionId: "e", phase, expectedAccountId: "a", updatedAt: 1, message: "" } } : {}),
  },
});

describe("publishDisplayState —— 两套状态机归一到一套展示态", () => {
  it("插件回报的 phase 优先,而且比 job.status 更细", () => {
    // 同一个 job 会有两个真相来源;展示上以插件那份为准(「正在准备」「正在提交」只有它知道)
    expect(publishDisplayState(job("uploading", "preparing"))).toBe("preparing");
    expect(publishDisplayState(job("uploading", "submitting"))).toBe("submitting");
    expect(publishDisplayState(job("platform_reviewing", "reviewing"))).toBe("platform_reviewing");
    expect(publishDisplayState(job("published", "published"))).toBe("published");
  });

  it("没有插件那一份时看调度器写的状态", () => {
    expect(publishDisplayState(job("queued"))).toBe("queued");
    expect(publishDisplayState(job("uploading"))).toBe("uploading");
    expect(publishDisplayState(job("platform_reviewing"))).toBe("platform_reviewing");
    expect(publishDisplayState(job("published"))).toBe("published");
    expect(publishDisplayState(job("failed_retry"))).toBe("failed");
    expect(publishDisplayState(job("failed_abandoned"))).toBe("failed");
    expect(publishDisplayState(job("waiting_user_action"))).toBe("needs_action");
  });

  it("「结果待确认」归到「要你处理」—— 它不是失败,但确实要人看一眼", () => {
    // 这两个最容易混淆:unknown 意味着**可能已经发出去了**,说成「失败」会让人去重发
    expect(publishDisplayState(job("published", "unknown"))).toBe("needs_action");
    expect(publishDisplayState(job("published", "needs_action"))).toBe("needs_action");
  });

  it("每个展示态都有中文说法,进行中那一档不漏项", () => {
    const states: PublishDisplayState[] = ["queued", "preparing", "uploading", "submitting", "platform_reviewing", "published", "needs_action", "failed"];
    for (const state of states) expect(PUBLISH_DISPLAY_LABELS[state], state).toBeTruthy();
    // 「进行中」= 还没发出去的那些;`preparing` 与 `submitting` 漏了会让任务从页签里消失
    expect(IN_FLIGHT_DISPLAY_STATES).toEqual(["queued", "preparing", "uploading", "submitting"]);
  });
});

/** 「一个任务有多条记录时拿哪条」—— 台账与数据中心共用这一个口径(docs/42) */
describe("currentItem / isSuperseded", () => {
  const item = (id: string, publishedAt: number, extra: { deletedAt?: number | null; replacesRecordId?: string | null } = {}) => ({
    record: { id, publishedAt, ...extra },
  });

  it("取未标删的最新那条(顺序由服务端保证:publishedAt desc)", () => {
    expect(currentItem([item("new", 300), item("old", 100)])?.record.id).toBe("new");
  });

  it("最新的那条被标删时,退到下一条未标删的", () => {
    expect(currentItem([item("a", 300, { deletedAt: 1 }), item("b", 200), item("c", 100)])?.record.id).toBe("b");
  });

  it("全被标删时仍返回一条 —— 凭空消失比显示一条失效的更让人困惑", () => {
    expect(currentItem([item("a", 300, { deletedAt: 1 }), item("b", 200, { deletedAt: 1 })])?.record.id).toBe("a");
  });

  it("空数组返回 null", () => {
    expect(currentItem([])).toBeNull();
  });

  it("「被新的顶掉」看的是有没有别的记录指着它,不看它自己有没有 deletedAt", () => {
    const old = item("old", 100, { deletedAt: 1 }).record;
    const fresh = item("fresh", 200, { replacesRecordId: "old" }).record;
    const alone = item("alone", 300, { deletedAt: 1 }).record;
    // 用户确认平台删了 + 有新的接着它 → 已替换
    expect(isSuperseded(old, [old, fresh])).toBe(true);
    // 用户自己删的,没有谁指向它 → 已删除
    expect(isSuperseded(alone, [alone, fresh])).toBe(false);
    // 自己指向别人 ≠ 自己被顶掉
    expect(isSuperseded(fresh, [old, fresh])).toBe(false);
  });
});
