// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { BillingPlan, BillingSubscription } from "../../../main/apiClient";
import Subscription from "./Subscription";

/**
 * 订阅与账单 —— 档位区(2026-09-21 改版为「全档位 + 当前档打勾」)。
 *
 * 改版前的口径是「只列价格**更高**的档位」,且一个都不剩时整个区块不渲染 —— 于是
 * 最高档用户看不到自己在阶梯的哪一格,当前档自己还带着一个点自己的「升级」按钮。
 * 这里钉住的就是那几个容易回归的点:
 *
 *   1. 在售档位全列 + 按价格升序 —— 顺序是打勾位置的依据,不能依赖服务端返回顺序;
 *   2. 勾落在**当前**档那一行(而不是第一个 / 最后一个);
 *   3. 当前档不带按钮(改版前它带着「升级」,点了是给自己下单);
 *   4. 免费档不给「订阅」按钮 —— 服务端 checkout 只接在售的付费档位
 *      (`PAID_PLAN_IDS = PLANS_SEED.filter(p => p.active && p.priceCents > 0)`),
 *      Free 挂了按钮就是必报 400 的死按钮;
 *   5. 点「订阅」→ 调 billing.checkout,带的是**那一档**的 id。
 *
 * 档位条数:服务端 `/billing/plans` 只返回 `active = true` 的档位,所以这里的 mock 是
 * **Studio 下架之后**的四档。组件本身对档位数量没有假设 —— 给几档渲染几档,下架一个
 * 后端就少返回一个,前端不用改。
 */

/** 服务端 `/billing/plans` 实际会返回的四档(价格升序)。
 *  Studio 已于 2026-09-21 下架(`active: false`),接口不再返回它。 */
const PLANS: BillingPlan[] = [
  {
    id: "free",
    displayName: "Free",
    priceCents: 0,
    currency: "CNY",
    monthlyQuota: { llm_flash_tokens: 1_000_000, llm_pro_tokens: 100_000 },
    entitlements: { maxProfiles: 1, maxAccounts: 2, monthlyPublishLimit: 15, imageDailyQuota: 3, videoDailyQuota: 1 },
    overagePolicy: "hard_limit",
    checkoutAvailable: true,
  },
  {
    id: "pro",
    displayName: "Pro",
    priceCents: 3_900,
    currency: "CNY",
    monthlyQuota: { llm_flash_tokens: 100_000_000, llm_pro_tokens: 20_000_000 },
    entitlements: { maxProfiles: 3, maxAccounts: 5, monthlyPublishLimit: 60, imageDailyQuota: 12, videoDailyQuota: 4 },
    overagePolicy: "hard_limit",
    checkoutAvailable: true,
  },
  {
    id: "plus",
    displayName: "Plus",
    priceCents: 9_900,
    currency: "CNY",
    monthlyQuota: { llm_flash_tokens: 250_000_000, llm_pro_tokens: 50_000_000 },
    entitlements: { maxProfiles: 5, maxAccounts: 10, monthlyPublishLimit: 150, imageDailyQuota: 30, videoDailyQuota: 10 },
    overagePolicy: "hard_limit",
    checkoutAvailable: true,
  },
  {
    id: "business",
    displayName: "Business",
    priceCents: 19_900,
    currency: "CNY",
    monthlyQuota: { llm_flash_tokens: 500_000_000, llm_pro_tokens: 100_000_000 },
    entitlements: { maxProfiles: 10, maxAccounts: 25, monthlyPublishLimit: 500, imageDailyQuota: 100, videoDailyQuota: 30 },
    overagePolicy: "hard_limit",
    checkoutAvailable: true,
  },
];

function makeSubscription(plan: string): BillingSubscription {
  return {
    ok: true,
    plan,
    subscriptionStatus: plan === "free" ? "inactive" : "active",
    planRenewsAt: plan === "free" ? null : "2026-10-17T08:00:00.000Z",
    activeSubscription: null,
    pendingCheckout: null,
  };
}

/** 装 window.gravity 的两个命名空间(这一页只用 settings.apiUrl 与 billing.*) */
function setupGravityMock(currentPlan: string, plans: BillingPlan[] = PLANS) {
  const billing = {
    subscription: vi.fn().mockResolvedValue(makeSubscription(currentPlan)),
    usage: vi.fn().mockResolvedValue({ ok: true, period: "2026-09", items: [] }),
    localUsage: vi.fn().mockResolvedValue({ month: "2026-10", byokImages: 54, localImages: 13, videos: 0, byokTextCalls: 0 }),
    invoices: vi.fn().mockResolvedValue({ ok: true, count: 0, items: [] }),
    plans: vi.fn().mockResolvedValue({ ok: true, items: plans }),
    checkout: vi.fn().mockResolvedValue({ checkoutUrl: "https://pay.example.com/abc" }),
  };
  (window as unknown as { gravity: unknown }).gravity = {
    settings: { apiUrl: vi.fn().mockResolvedValue({ effective: "http://localhost:3000" }) },
    billing,
  };
  return billing;
}

/**
 * 档位区那张卡。
 *
 * **必须限定范围**:页面顶部「当前档位」卡片里也有一个档位名 Badge,不限定的话
 * `getAllByText` 会把它一起数进来(6 个而不是 5 个) —— 第一版测试就栽在这。
 * DOM 结构是 CardTitle → CardHeader → Card,从标题逐层往上两格。
 */
function planCard(): HTMLElement {
  const title = screen.getByText("档位");
  const card = title.closest("div")?.parentElement?.parentElement;
  expect(card, "定位不到档位卡片").toBeTruthy();
  return card as HTMLElement;
}

/** 档位区里各档的名称,按 DOM 顺序 */
function planNamesInOrder(): (string | null)[] {
  return within(planCard())
    .getAllByText(/^(Free|Pro|Plus|Business|Studio)$/)
    .map((el) => el.textContent);
}

/** 某一档所在的行(名字 → 包裹层 → 行) */
function planRow(displayName: string): HTMLElement {
  const nameEl = within(planCard()).getByText(displayName);
  const row = nameEl.closest("div")?.parentElement?.parentElement;
  expect(row, `定位不到 ${displayName} 所在的行`).toBeTruthy();
  return row as HTMLElement;
}

/** 勾落在哪一行:勾是档位行的直接子元素,`closest("div")` 拿到的就是该行 */
function rowContainingCurrentPlanCheck(): HTMLElement {
  const check = screen.getByRole("img", { name: "当前档位" });
  const row = check.closest("div");
  expect(row, "勾必须落在某个档位行里").not.toBeNull();
  return row as HTMLElement;
}

describe("Subscription —— 档位区(全档位 + 当前档打勾)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // subscribe() 成功后 window.open 打开支付页;jsdom 没实现,stub 掉
    vi.stubGlobal("open", vi.fn());
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("在售档位全列,且按价格升序排列", async () => {
    setupGravityMock("pro");
    render(<Subscription />);

    // 改版前:Pro 用户看不到 Free(只列价格更高的);最高档用户整个区块都不渲染
    await waitFor(() => expect(screen.getByText("档位")).toBeInTheDocument());
    expect(planNamesInOrder()).toEqual(["Free", "Pro", "Plus", "Business"]);
  });

  it("最高档用户也看得到完整阶梯(改版前这一整块不渲染)", async () => {
    setupGravityMock("business"); // 四档里的最高档
    render(<Subscription />);

    await waitFor(() => expect(screen.getByText("档位")).toBeInTheDocument());
    expect(planNamesInOrder()).toEqual(["Free", "Pro", "Plus", "Business"]);
  });

  it("勾落在当前档那一行", async () => {
    setupGravityMock("business");
    render(<Subscription />);

    await waitFor(() => expect(screen.getByRole("img", { name: "当前档位" })).toBeInTheDocument());
    expect(rowContainingCurrentPlanCheck().textContent).toContain("Business");
  });

  it("当前档不带「订阅」按钮 —— 改版前它带着一个点自己的「升级」", async () => {
    // 当前 business:四档里 free 不给按钮、business 是当前档,剩 pro / plus 两个「订阅」
    setupGravityMock("business");
    render(<Subscription />);

    await waitFor(() => expect(screen.getByRole("img", { name: "当前档位" })).toBeInTheDocument());
    expect(screen.getAllByRole("button", { name: /订阅/ })).toHaveLength(2);
    // 且当前档那一行里没有按钮
    expect(rowContainingCurrentPlanCheck().querySelector("button")).toBeNull();
  });

  it("免费档不给「订阅」按钮(服务端 checkout 只接在售付费档,给了就是死按钮)", async () => {
    // 当前 pro:free 与 pro 都不给按钮,剩 plus / business 两个
    setupGravityMock("pro");
    render(<Subscription />);

    await waitFor(() => expect(screen.getByRole("img", { name: "当前档位" })).toBeInTheDocument());
    // Free 那一格走的是「免费档」占位分支,不是按钮
    expect(within(planCard()).getByText("免费档")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /订阅/ })).toHaveLength(2);
  });

  it("免费档用户看到三个「订阅」(三个付费档全可订阅)", async () => {
    setupGravityMock("free");
    render(<Subscription />);

    await waitFor(() => expect(screen.getByRole("img", { name: "当前档位" })).toBeInTheDocument());
    expect(rowContainingCurrentPlanCheck().textContent).toContain("Free");
    // free 是当前档(打勾),三个付费档全可订阅;注意 free 那一格不再额外挂「免费档」占位
    // (占位只出现在「非当前的 Free」,当前档优先走打勾分支)
    expect(screen.getAllByRole("button", { name: /订阅/ })).toHaveLength(3);
    expect(screen.queryByText("免费档")).toBeNull();
  });

  it("档位卡片展示权益,且**不出现** token 术语", async () => {
    // 权益是用户侧唯一该看的「档位差异」:token 配额是成本护栏、是内部实现,
    // 用户买的是「能跑多少活」。这条同时钉住两件事 —— 展示了什么、没展示什么。
    setupGravityMock("pro");
    render(<Subscription />);

    // 图片张数排在最后:它是唯一**在客户端拦**的一项(见 docs/30 §5.4),
    // 用户撞到「额度用完」之前至少在这里见过这个数字
    expect(
      await screen.findByText(/1 个档案 · 2 个账号 · 每月 15 条发布 · 每天 3 张图 · 每天 1 条视频/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/token/i)).toBeNull();
    // 也不该再出现当初那几个模型术语
    expect(screen.queryByText(/Flash|推理模型/)).toBeNull();
  });

  it("老服务端不返回 imageDailyQuota 时不显示那一段(而不是显示 undefined 张)", async () => {
    const plans = PLANS.map((p) => ({
      ...p,
      entitlements: p.entitlements
        ? {
            maxProfiles: p.entitlements.maxProfiles,
            maxAccounts: p.entitlements.maxAccounts,
            monthlyPublishLimit: p.entitlements.monthlyPublishLimit,
          }
        : undefined,
    }));
    setupGravityMock("pro", plans);
    render(<Subscription />);

    expect(await screen.findByText(/1 个档案 · 2 个账号 · 每月 15 条发布/)).toBeInTheDocument();
    expect(screen.queryByText(/张图/)).toBeNull();
  });

  it("点「订阅」→ 调 billing.checkout,带的是那一档的 id", async () => {
    const billing = setupGravityMock("business");
    render(<Subscription />);

    await waitFor(() => expect(screen.getByRole("img", { name: "当前档位" })).toBeInTheDocument());
    // 按价格升序,第一个「订阅」是 Pro(free 无按钮、business 是当前档)
    fireEvent.click(screen.getAllByRole("button", { name: /订阅/ })[0]!);
    await waitFor(() => expect(billing.checkout).toHaveBeenCalledWith("pro"));
  });

  it("点比当前档低的档位也能下单(降级走同一条预下单链路)", async () => {
    const billing = setupGravityMock("business");
    render(<Subscription />);

    await waitFor(() => expect(screen.getByRole("img", { name: "当前档位" })).toBeInTheDocument());
    // business 用户点 Pro —— 改版前这种档位压根不在列表里
    const proButton = planRow("Pro").querySelector("button");
    expect(proButton).not.toBeNull();
    fireEvent.click(proButton as HTMLElement);
    await waitFor(() => expect(billing.checkout).toHaveBeenCalledWith("pro"));
  });
});

describe("Subscription —— 从浏览器支付页切回来时自动刷新", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("open", vi.fn());
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("窗口重新获得焦点 → 自动重拉订阅状态(不让用户记住点「刷新」)", async () => {
    const billing = setupGravityMock("free");
    render(<Subscription />);
    await waitFor(() => expect(billing.subscription).toHaveBeenCalledTimes(1));

    // 用户在系统浏览器里付完款、切回 app —— 这必然产生一次窗口 focus
    window.dispatchEvent(new Event("focus"));

    await waitFor(() => expect(billing.subscription).toHaveBeenCalledTimes(2));
  });

  it("本地模式不挂 focus 监听(没有账号与计费,load 也没东西可拉)", async () => {
    const billing = setupGravityMock("free");
    (window as unknown as { gravity: { settings: { apiUrl: unknown } } }).gravity.settings.apiUrl =
      vi.fn().mockResolvedValue({ effective: null });
    render(<Subscription />);

    await screen.findByText(/本地模式/);
    window.dispatchEvent(new Event("focus"));
    await new Promise((r) => setTimeout(r, 0));

    expect(billing.subscription).not.toHaveBeenCalled();
  });
  it("支付未开放或旧服务未声明能力时不展示可下单按钮", async () => {
    const billing = setupGravityMock("free", PLANS.map(p => ({ ...p, checkoutAvailable: undefined })));
    render(<Subscription />);
    await waitFor(() => expect(screen.getAllByText("支付暂未开放")).toHaveLength(3));
    expect(screen.queryByRole("button", { name: /订阅/ })).not.toBeInTheDocument();
    expect(billing.checkout).not.toHaveBeenCalled();
  });

});

it("平台用量失败仍展示套餐额度和本机记录，刷新后恢复平台统计", async () => {
  const billing = setupGravityMock("business");
  billing.usage.mockRejectedValueOnce(new Error("用量接口暂时不可用"));
  render(<Subscription />);
  await screen.findByText("54 次");
  expect(screen.getAllByText("套餐包含此项额度")).toHaveLength(2);
  expect(screen.queryByText("已用 0% · 剩余 100%")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "刷新" }));
  await waitFor(() => expect(screen.getAllByText("已用 0% · 剩余 100%")).toHaveLength(2));
  expect(billing.localUsage).toHaveBeenCalledTimes(2);
});
