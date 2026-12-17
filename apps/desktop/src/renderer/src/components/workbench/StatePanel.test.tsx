// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { Diagnosis, PersonalProfile, PersonalStrategy, ProductStrategy } from "@gravity/core";
import StatePanel, { isSelectedTrack, type WbState } from "./StatePanel";

/**
 * 赛道推荐卡片的「已选定」态(2026-09-21 反馈)。
 *
 * 卡片原先**无条件**摆一个「选定」按钮 —— 用户选定赛道、定位方案都生成了,右下角还在
 * 催他选,看起来像没生效。判据是 B 线策略上的 trackId(选定赛道的动作就是生成定位方案)。
 */

const profile: PersonalProfile = {
  kind: "personal",
  id: "p1",
  name: "林知野",
  background: "前产品经理",
  strengths: "用户访谈",
  interests: "宠物行为观察",
  timeBudgetHoursPerWeek: 20,
  resources: "英短一只",
  monetizationGoal: "接宠物品牌软广",
  createdAt: 1,
  updatedAt: 1,
};

const strategy: PersonalStrategy = {
  kind: "personal",
  id: "strat-1",
  profileId: "p1",
  trackId: "pets",
  trackName: "宠物",
  persona: "产品经理视角的宠物行为观察者",
  differentiation: "有结构感的观察而非纯晒猫",
  benchmarks: [],
  contentPillars: [],
  channelPriority: [],
  goals30d: [],
  cadence: [],
  createdAt: 2,
};

/** A 线策略也要给全字段:SummaryCard 会读 channelPriority,缺了直接渲染报错 */
const productStrategy: ProductStrategy = {
  kind: "product",
  id: "strat-2",
  profileId: "p1",
  positioning: "给独立开发者的分渠道文案工具",
  personas: [],
  sellingPoints: [],
  channelPriority: [],
  goals30d: [],
  topicDirections: [],
  cadence: [],
  createdAt: 2,
};

const diagnosis: Diagnosis = {
  id: "d1",
  profileId: "p1",
  line: "personal",
  readiness: "ready",
  summary: "可以做",
  issues: [],
  trackRecommendations: [
    { trackId: "pets", trackName: "宠物", reason: "家里真养", fitScore: 92 },
    { trackId: "food", trackName: "美食", reason: "流量大", fitScore: 78 },
  ],
  createdAt: 1,
};

function renderPanel(over: Partial<WbState> = {}, onPreset = vi.fn(), busy = false) {
  const state: WbState = {
    line: "personal",
    profile,
    diagnosis,
    strategy: null,
    providerName: "deepseek",
    recomputeStatus: null,
    ...over,
  };
  render(
    <StatePanel
      state={state}
      busy={busy}
      onPreset={onPreset}
      onUpdateProfile={vi.fn()}
      onConfirmStrategy={vi.fn()}
      onReset={vi.fn()}
      onNavigate={vi.fn()}
    />,
  );
  return { onPreset };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("赛道推荐:已选定的那条不再催着选", () => {
  it("缺少推荐时有明确的生成入口", () => {
    const { onPreset } = renderPanel({ diagnosis: null });
    expect(screen.queryByText(/等待赛道推荐/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "生成赛道推荐" }));
    expect(onPreset).toHaveBeenCalledWith("请根据我的个人档案生成赛道推荐，让我选择赛道");
    expect(screen.queryByRole("button", { name: "生成账号定位方案" })).toBeNull();
  });

  it("推荐执行中禁用重复操作", () => {
    renderPanel({ diagnosis: null }, vi.fn(), true);
    expect(screen.getByRole("button", { name: "正在处理…" })).toBeDisabled();
  });

  it("第三个推荐也可以选定", () => {
    const { onPreset } = renderPanel({ diagnosis: { ...diagnosis, trackRecommendations: [
      ...diagnosis.trackRecommendations!, { trackId: "travel", trackName: "旅行", reason: "经验", fitScore: 75 },
    ] } });
    const buttons = screen.getAllByRole("button", { name: "选定" });
    expect(buttons).toHaveLength(3);
    fireEvent.click(buttons[2]);
    expect(onPreset).toHaveBeenCalledWith("我选定赛道「旅行」(id:travel),请生成账号定位方案");
  });

  it("已有定位而缺少历史推荐时保留选定赛道状态", () => {
    renderPanel({ strategy, diagnosis: null });
    expect(screen.getByText("已选定赛道：宠物")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "生成赛道推荐" })).toBeNull();
  });

  it("已选定 → 显示「已选定」,且那条没有「选定」按钮", () => {
    renderPanel({ strategy });
    expect(screen.getByText("已选定")).toBeInTheDocument();
    // 另一条(美食)仍可切换 —— 只剩一个「选定」按钮
    expect(screen.getAllByRole("button", { name: "选定" })).toHaveLength(1);
  });

  it("还没选定 → 两条都摆「选定」", () => {
    renderPanel({ strategy: null });
    expect(screen.queryByText("已选定")).toBeNull();
    expect(screen.getAllByRole("button", { name: "选定" })).toHaveLength(2);
  });

  it("点未选定那条 → 仍能切换赛道(preset 带上 trackName 与 id)", () => {
    const { onPreset } = renderPanel({ strategy });
    fireEvent.click(screen.getByRole("button", { name: "选定" }));
    expect(onPreset).toHaveBeenCalledWith("我选定赛道「美食」(id:food),请生成账号定位方案");
  });

  it("A 线产品策略不算「已选定赛道」", () => {
    renderPanel({ strategy: productStrategy });
    expect(screen.queryByText("已选定")).toBeNull();
  });
});

describe("isSelectedTrack(退化路径)", () => {
  const rec = { trackId: "pets", trackName: "宠物" };

  it("id 都在 → 比 id(名称改了也不误判)", () => {
    expect(isSelectedTrack(rec, { ...strategy, trackName: "改了名" })).toBe(true);
    expect(isSelectedTrack({ ...rec, trackId: "food" }, strategy)).toBe(false);
  });

  it("推荐项没有 id(库里没有的赛道)→ 退化为按名称比", () => {
    expect(isSelectedTrack({ trackName: "宠物" }, strategy)).toBe(true);
    expect(isSelectedTrack({ trackName: "美食" }, strategy)).toBe(false);
  });

  it("策略是 A 线 / 为空 → 一律不算", () => {
    expect(isSelectedTrack(rec, null)).toBe(false);
    expect(isSelectedTrack(rec, productStrategy)).toBe(false);
  });
});
