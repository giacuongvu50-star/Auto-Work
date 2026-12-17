// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import WorkTrendCard from "./WorkTrendCard";

/**
 * 这张卡最常见的状态**不是曲线,是各种「画不出来」**。而「画不出来」有三种,
 * 用户要做的事完全不同 —— 统统写成「暂无数据」是最省事也最没用的做法。
 * 这套测试主要就在盯这三种分得开不开,以及「读失败」不许伪装成「没数据」。
 */

const DAY = 86_400_000;
const now = Date.now();
const entry = (daysAgo: number, values: Record<string, number> = {}) => ({
  id: `m${daysAgo}`, publishRecordId: "r1", capturedAt: now - daysAgo * DAY, ...values,
});

function mount(history: unknown[] | Error) {
  Object.defineProperty(window, "gravity", {
    configurable: true,
    value: {
      metrics: {
        history: vi.fn(async () => {
          if (history instanceof Error) throw history;
          return history;
        }),
      },
    },
  });
  return render(<WorkTrendCard recordId="r1" title="三个坑" />);
}

afterEach(cleanup);

describe("作品趋势卡", () => {
  it("两次以上采集 → 画线,并给出变化量", async () => {
    mount([entry(5, { views: 100 }), entry(1, { views: 260 })]);
    expect(await screen.findByRole("img", { name: /阅读 \/ 播放量趋势/ })).toBeTruthy();
    expect(screen.getByText(/采集 2 次/)).toBeTruthy();
    expect(screen.getByText("+160")).toBeTruthy();
  });

  it("只采过一次 → 给单值和「再采一次」,不画一条没有斜率的线", async () => {
    mount([entry(1, { views: 100 })]);
    expect(await screen.findByText(/当前仅有 1 个有效采集点，暂不连线/)).toBeTruthy();
    expect(screen.getByRole("img", { name: /1 个采集点/ })).toBeTruthy();
    expect(document.querySelector("svg polyline")).toBeNull();
  });

  /** 「这个平台不给这个数」和「你还没采过」是两件事 */
  it("采过但该指标一直没读到 → 说清是平台不给,并建议换指标", async () => {
    mount([entry(2, { views: 10 }), entry(1, { views: 20 })]);
    expect(await screen.findByRole("img", { name: /阅读 \/ 播放量趋势/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "收藏" }));
    expect(await screen.findByText(/尚未获取/)).toBeTruthy();
    expect(screen.getByText(/切换其他指标/)).toBeTruthy();
  });

  it("从没采过 → 指路去采集,而不是一句「暂无数据」", async () => {
    mount([]);
    const empty = await screen.findByText(/所选时间范围内没有采集记录/);
    expect(empty.textContent).toContain("浏览器采集");
    expect(screen.queryByText(/暂无数据/)).toBeNull();
  });

  it("读失败 → 报错,不伪装成没数据", async () => {
    mount(new Error("服务端不可达"));
    expect((await screen.findByRole("alert")).textContent).toContain("读不出指标历史");
    expect(screen.queryByText(/所选时间范围内没有采集记录/)).toBeNull();
  });

  it("切 7 天会把更早的点挡在窗口外", async () => {
    mount([entry(20, { views: 10 }), entry(1, { views: 90 })]);
    expect(await screen.findByText(/采集 2 次/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "7 天" }));
    expect(await screen.findByText(/当前仅有 1 个有效采集点，暂不连线/)).toBeTruthy();
  });
});
