// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// 上下两个子面板各有自己的 IPC 依赖,与本次要测的「渠道筛选」无关 —— 换空实现,聚焦被测行为
vi.mock("@/components/data/AccountOverviewPanel", () => ({ default: ({ onSelectedAccountChange }: { onSelectedAccountChange?: (id: string) => void }) => <button onClick={() => onSelectedAccountChange?.("douyin-account")}>选抖音账号</button> }));
vi.mock("@/components/data/CollectionPanel", () => ({ default: ({ items }: { items: OverviewItem[] }) => <div data-testid="collection-ledger-records">{items.map((item) => item.record.id).join(",")}</div> }));

import type { OverviewItem } from "@/components/data/MetricRow";
import DataCenter, { convergeByTask } from "./DataCenter";
import { ViewContextProvider } from "@/components/chat/ViewContextProvider";

/**
 * 数据中心的**渠道筛选**(2026-09-22)。
 *
 * 页面本是跨渠道混排(统计卡 / 渠道贡献 / Top 内容 / 评论概览都合在一起),加筛选后
 * 统计及已有作品导入都跟随渠道筛选，导入目标账号在该渠道内独立选择。
 */

// 每条记录对应**一个不同的任务**(任务 id 跟着记录走)—— 真实数据里 record.taskId 必有,
// 而数据中心按它收敛作品范围(docs/42);不写它会让所有记录落进同一组,被并成一条
const item = (id: string, channel: string, views: number) => ({
  record: { id, channel, accountId: `${channel}-account`, url: "https://example.com", profileId: "p", publishedAt: Date.now(), taskId: `task-${id}` },
  task: { id: `task-${id}`, topic: `${channel}-选题` },
  latestMetric: { views, likes: 1, comments: 0, favorites: 0 },
});

function stubGravity(items: unknown[]) {
  (window as unknown as { gravity: unknown }).gravity = {
    publish: { overview: vi.fn(async () => items) },
    accounts: { list: vi.fn(async () => [
      { id: "douyin-account", channel: "douyin", displayName: "抖音账号" },
      { id: "zhihu-account", channel: "zhihu", displayName: "知乎账号" },
      { id: "bilibili-account", channel: "bilibili", displayName: "B站账号" },
      { id: "xiaohongshu-account", channel: "xiaohongshu", displayName: "小红书账号" },
    ]) },
    metrics: { history: vi.fn(async () => []) },
    comments: {
      listPendingFollowups: vi.fn(async () => []),
      listAll: vi.fn(async () => []),
    },
  };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  delete (window as unknown as { gravity?: unknown }).gravity;
});

/**
 * 数据中心会把「当前选中的作品」报给就地对话(docs/43 §2.4),所以它要在
 * ViewContextProvider 里渲染 —— 少了它 `useReportSelection` 会当场抛。
 * 守卫是有意的:漏挂 Provider 时合伙人会拿不到上下文,静默降级比报错更难查。
 */
function renderPage() {
  return render(
    <ViewContextProvider initialPage="data">
      <DataCenter onOpenSettings={vi.fn()} />
    </ViewContextProvider>,
  );
}

describe("数据中心 · 渠道筛选", () => {
  it("已有作品导入在全部渠道显示四个平台，切换渠道只保留对应账号并清除旧选择", async () => {
    stubGravity([]);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "浏览器采集" }));
    const importAccount = () => screen.getByRole("combobox", { name: "导入到媒体账号" });
    await waitFor(() => expect(within(importAccount()).getAllByRole("option")).toHaveLength(5));
    fireEvent.change(importAccount(), { target: { value: "douyin-account" } });
    fireEvent.change(screen.getByRole("textbox", { name: "作品链接" }), { target: { value: "https://www.douyin.com/video/123" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /我确认这些作品/ }));
    expect(screen.getByRole("button", { name: "导入链接" })).toBeEnabled();

    for (const label of ["B站", "知乎", "小红书", "抖音"]) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${label}`) }));
      expect(within(importAccount()).getAllByRole("option").map(option => option.textContent)).toEqual([`选择${label}账号`, `${label} · ${label}账号`]);
      expect(importAccount()).toHaveValue("");
      expect(screen.getByRole("textbox", { name: "作品链接" })).toHaveValue("");
      expect(screen.getByRole("checkbox", { name: /我确认这些作品/ })).not.toBeChecked();
      expect(screen.getByRole("button", { name: "导入链接" })).toBeDisabled();
    }
    fireEvent.click(screen.getByRole("button", { name: /^全部/ }));
    expect(within(importAccount()).getAllByRole("option")).toHaveLength(5);
    expect(importAccount()).toHaveValue("");
  });

  it("所选渠道没有账号时不显示其他渠道账号，提示绑定该渠道", async () => {
    stubGravity([]);
    vi.mocked(window.gravity.accounts.list).mockResolvedValue([{ id: "bilibili-account", channel: "bilibili", displayName: "B站账号" }] as never);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "浏览器采集" }));
    await waitFor(() => expect(within(screen.getByRole("combobox", { name: "导入到媒体账号" })).getAllByRole("option")).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: /^知乎/ }));
    expect(within(screen.getByRole("combobox", { name: "导入到媒体账号" })).getAllByRole("option")).toHaveLength(1);
    expect(screen.getByText(/暂无可用的知乎账号/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "扫描本人主页" })).toBeDisabled();
  });

  it("五个筛选都在:全部 + 小红书 / 知乎 / B站 / 抖音", async () => {
    stubGravity([item("r1", "xiaohongshu", 100)]);
    renderPage();

    await waitFor(() => expect(screen.getByRole("button", { name: /^小红书/ })).toBeInTheDocument());
    for (const label of ["全部", "小红书", "知乎", "B站", "抖音"]) {
      expect(screen.getByRole("button", { name: new RegExp(`^${label}`) })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: /^全部/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("保留补录台账外作品入口", async () => {
    stubGravity([]);
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "浏览器采集" }));
    expect(await screen.findByRole("heading", { name: /导入/ })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "导入到媒体账号" })).toBeInTheDocument();
  });

  it("默认「全部」→ 统计卡汇总所有渠道", async () => {
    stubGravity([item("r1", "xiaohongshu", 100), item("r2", "zhihu", 50)]);
    renderPage();

    await waitFor(() => expect(screen.getByText("150")).toBeInTheDocument());
  });

  it("点「知乎」→ 统计卡只算知乎,小红书那部分不计入", async () => {
    stubGravity([item("r1", "xiaohongshu", 100), item("r2", "zhihu", 50)]);
    renderPage();
    await waitFor(() => expect(screen.getByText("150")).toBeInTheDocument());

    screen.getByRole("button", { name: /^知乎/ }).click();

    await waitFor(() => expect(screen.queryByText("150")).toBeNull());
    // 「50」在统计卡和渠道贡献图里都会出现 —— 限定在统计卡内断言
    expect(within(screen.getByTestId("metric-summary")).getByText("50")).toBeInTheDocument();
  });

  it("选抖音账号后，排行和统计不再混入知乎作品", async () => {
    stubGravity([item("dy", "douyin", 30), item("zh", "zhihu", 50)]);
    renderPage();
    await waitFor(() => expect(screen.getAllByText("zhihu-选题").length).toBeGreaterThan(0));
    fireEvent.change(screen.getByRole("combobox", { name: "账号范围" }), { target: { value: "douyin-account" } });
    await waitFor(() => expect(screen.queryByText("zhihu-选题")).toBeNull());
    expect(screen.getAllByText("douyin-选题").length).toBeGreaterThan(0);
    expect(within(screen.getByTestId("metric-summary")).getByText("30")).toBeInTheDocument();
  });

  it("互动缺少收藏时显示部分合计，比例不把缺数当作零", async () => {
    stubGravity([{ ...item("dy", "douyin", 100), latestMetric: { views: 100, likes: 5, comments: 2 } }]);
    renderPage();
    await waitFor(() => expect(screen.getByText("7+")).toBeInTheDocument());
    const ratio = screen.getByText("互动 / 触达").closest(".gravity-insight-metric")!;
    expect(ratio).toHaveTextContent("—");
    expect(ratio).not.toHaveTextContent("7.0%");
  });

  it("约数保留约字，完整精确数据才能计算互动比例", async () => {
    stubGravity([{ ...item("dy", "douyin", 100), latestMetric: { views: 100, likes: 5, comments: 2, favorites: 1, collection: { metrics: { views: { precision: "approximate" } } } } }]);
    renderPage();
    await within(screen.getByTestId("metric-summary")).findByText("约100");
    expect(screen.getByText("互动 / 触达").closest(".gravity-insight-metric")).toHaveTextContent("—");
    expect(screen.getByText("合计 约100")).toBeInTheDocument();
    expect(screen.getByTestId("channel-bars")).toHaveTextContent("约100");
    expect(screen.getByText(/已保存触达 约100/)).toBeInTheDocument();
  });

  it("没有曝光数据的渠道贡献不显示为真实零", async () => {
    stubGravity([{ ...item("dy", "douyin", 1), latestMetric: { likes: 5, comments: 0 } }]);
    renderPage();
    await waitFor(() => expect(screen.getByText("尚无已记录曝光/播放数据。")).toBeInTheDocument());
    expect(screen.getByTestId("channel-bars")).toHaveTextContent("抖音—");
  });
});

/**
 * 作品范围**按任务收敛**(docs/42)。
 *
 * 一个任务会有多条发布记录(删了重发、被新的顶掉,历史是有意保留的),原先这里全铺出去:
 * 选择栏 7 个选项、渠道计数写 7,而发布台账只有 5 行 —— 用户对着多出来的几条无从判断
 * 哪条已经失效(2026-09-24 实机反馈)。
 */
describe("数据中心 · 作品范围按任务收敛", () => {
  // 只填被测行为用得到的字段,整体 as overview —— 与文件里既有的 `items as never` 同一套做法
  const rec = (id: string, taskId: string, publishedAt: number, deletedAt: number | null = null) => ({
    record: { id, taskId, channel: "xiaohongshu", url: `https://example.com/${id}`, profileId: "p", publishedAt, deletedAt },
    task: { id: taskId, topic: `选题-${taskId}` },
    latestMetric: { views: 42, likes: 1, comments: 0, favorites: 0 },
  }) as unknown as OverviewItem;

  it("一个任务只留一条:取未标删的最新那条", () => {
    expect(convergeByTask([rec("new", "t1", 300), rec("old", "t1", 100)]).map((i) => i.record.id)).toEqual(["new"]);
  });

  it("同任务两条都被标删时仍留一条 —— 记录不该凭空消失,它会带着「已删除」徽标显示", () => {
    expect(convergeByTask([rec("a", "t1", 300, 1), rec("b", "t1", 100, 2)]).map((i) => i.record.id)).toEqual(["a"]);
  });

  it("任务行被删了(item.task 为 null)仍按 taskId 归并 —— 拆成各自独立是在编造「它们不是一回事」", () => {
    const orphaned = (id: string, publishedAt: number) => ({ ...rec(id, "gone", publishedAt), task: null });
    expect(convergeByTask([orphaned("new", 300), orphaned("old", 100)]).map((i) => i.record.id)).toEqual(["new"]);
  });

  it("收敛只改「哪些留下」,不改展示顺序(仍按发布时间倒序)", () => {
    expect(convergeByTask([rec("a", "t1", 100), rec("b", "t2", 300)]).map((i) => i.record.id)).toEqual(["b", "a"]);
  });

  it("渠道计数与指标合计跟着收敛 —— 否则同一批数据在页面上有两个数", async () => {
    stubGravity([rec("new", "t1", 300), rec("old", "t1", 100)]);
    renderPage();

    // 两条各 42 曝光:没收敛的话这里会是「全部 2」、合计 84
    await waitFor(() => expect(screen.getByRole("button", { name: /^全部/ })).toHaveTextContent("全部1"));
    expect(within(screen.getByTestId("metric-summary")).getByText("42")).toBeInTheDocument();
    expect(screen.queryByText("84")).toBeNull();
  });
});


describe("数据中心 · 查看作品表现", () => {
  beforeEach(() => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function(this: HTMLDialogElement) { this.setAttribute("open", ""); } });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function(this: HTMLDialogElement) { this.removeAttribute("open"); } });
  });
  it("点击查看直接打开对应作品详情，关闭后同一作品可以再次打开且不改统计范围", async () => {
    stubGravity([item("r1", "xiaohongshu", 100), item("r2", "zhihu", 50)]);
    renderPage();
    const view = await screen.findByRole("button", {name:"查看作品：zhihu-选题"});
    fireEvent.click(view);
    let dialog = screen.getByRole("dialog", {name:"zhihu-选题"});
    expect(dialog).toHaveAttribute("open");
    expect(within(dialog).getByText("50")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", {name:"打开平台作品"})).toHaveAttribute("href", "https://example.com/");
    await waitFor(() => expect(window.gravity.metrics.history).toHaveBeenCalledWith("r2"));
    expect(within(screen.getByTestId("metric-summary")).getByText("150")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", {name:"关闭作品详情"}));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(view);
    dialog = screen.getByRole("dialog", {name:"zhihu-选题"});
    expect(dialog).toHaveAttribute("open");
    fireEvent(dialog, new Event("cancel", {bubbles:true}));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("详情保留约数、真实零值和缺失指标，并拦截非网页作品链接", async () => {
    stubGravity([{...item("r1","zhihu",100),record:{...item("r1","zhihu",100).record,url:"javascript:alert(1)"},latestMetric:{views:100,likes:0,collection:{metrics:{views:{precision:"approximate"}}}}}]);
    renderPage();
    fireEvent.click(await screen.findByRole("button", {name:"查看作品：zhihu-选题"}));
    const dialog = screen.getByRole("dialog", {name:"zhihu-选题"});
    expect(within(dialog).getByText("约100")).toBeInTheDocument();
    expect(within(dialog).getByText("0")).toBeInTheDocument();
    expect(within(dialog).getAllByText("—")).toHaveLength(2);
    expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
  });
});
