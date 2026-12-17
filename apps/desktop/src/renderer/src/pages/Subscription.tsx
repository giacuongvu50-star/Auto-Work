// 引力场 Gravity · 订阅与账单(用户侧,M3)
//
// 为什么有这个页面:订阅 / 账单 / 用量 / checkout 四个服务端端点在 M3-A 就落地了,
// 但客户端一直没人调 —— 结果是管理员能在后台改档位、出账单、看 MRR,而**用户在客户端
// 看不到自己的档位、配额、账单,也没有升级入口**(2026-09-18 补上用户侧这一半)。
//
// 数据来源:服务端 `/api/v1/billing/*`(经 IPC `billing:*` 薄代理)。
// 本地模式(未连接服务端)没有账号体系与计费概念 —— 这一页直接给提示,不发请求。

import { useCallback, useEffect, useRef, useState } from "react";
import BillingUsage from "../components/BillingUsage";
import type { LocalMonthlyUsage } from "../../../main/media/usage/localUsage";
import { Check, CreditCard, Loader2, Receipt, ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyStateCard } from "@/components/ui/EmptyStateCard";
import type {
  BillingInvoice,
  BillingPlan,
  BillingSubscription,
  BillingUsageItem,
} from "../../../main/apiClient";

function fmtMoney(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`;
}

function fmtDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
}

/** 待支付订单要精确到分钟 —— 刚发起的单和几天前的单,用户一眼要能分辨 */
function fmtDateTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * 档位定位语(纯展示文案)。
 *
 * 说的是「适合谁」,不是「能做什么」。
 *
 * **注意这段话的前提已经变了(2026-09-22 订正)**:原文写的是「服务端对档案数 /
 * 绑定账号数 / 发布条数**没有任何**按档位的限制,免费版一样能做这些」——
 * 那曾经是事实,但现在**三项权益都已实现并在服务端拦截**(2026-09-21 落地,
 * 拦截点见 `docs/24` §10 那张表;设计见 `docs/30-plan-entitlements.md`)。
 * 「各档功能完全一致」已经不再成立。
 *
 * 也就是说:**现在可以写功能差异了**,而这里仍只写投入强度。
 * 保持现状本身没错(更保守、不会过度承诺),但那是**产品口径的选择,不是事实所迫** ——
 * 换不换由产品定,别再拿「反正没限制」当理由。
 */
const PLAN_TAGLINES: Record<string, string> = {
  free: "试用:先把一条线跑通",
  pro: "个人稳定产出",
  plus: "产出节奏加快",
  business: "高频重度使用",
  // Studio 已于 2026-09-21 下架(见 `plansData.ts`),服务端不再返回它,这一条渲染不到。
  // 留着是为了将来恢复时不用重想文案 —— 缺条目也不会出问题(渲染处有 fallback)。
  studio: "工作室 / 代运营",
};

const STATUS_LABELS: Record<string, string> = {
  active: "生效中",
  past_due: "已逾期",
  canceled: "已取消",
  expired: "已过期",
  inactive: "未订阅",
  pending: "待支付",
  draft: "草稿",
  issued: "待支付",
  paid: "已支付",
  void: "已作废",
};

export default function Subscription({ onOpenSettings }: { onOpenSettings?: () => void } = {}) {
  const plansRef = useRef<HTMLDetailsElement>(null);
  function showPlans(){ if(plansRef.current){plansRef.current.open=true;plansRef.current.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',block:'start'});} }

  /** loading:正在判断模式;local:未连接服务端;api:已连接 */
  const [mode, setMode] = useState<"loading" | "local" | "api">("loading");
  const [sub, setSub] = useState<BillingSubscription | null>(null);
  const [usageLoading, setUsageLoading] = useState(true);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [localUsage, setLocalUsage] = useState<LocalMonthlyUsage | null>(null);
  const [localUsageError, setLocalUsageError] = useState<string | null>(null);
  const [usage, setUsage] = useState<BillingUsageItem[]>([]);
  const [invoices, setInvoices] = useState<BillingInvoice[]>([]);
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [canceling, setCanceling] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    setUsageLoading(true);
    setUsageError(null);
    setLocalUsageError(null);
    // 一个端点失败不影响其余(账单挂了也要能看到档位与用量)
    const [s, u, i, p, local] = await Promise.allSettled([
      window.gravity.billing.subscription() as Promise<BillingSubscription>,
      window.gravity.billing.usage() as Promise<{ items: BillingUsageItem[] }>,
      window.gravity.billing.invoices() as Promise<{ items: BillingInvoice[] }>,
      window.gravity.billing.plans() as Promise<{ items: BillingPlan[] }>,
      Promise.resolve().then(() => window.gravity.billing.localUsage()),
    ]);
    if (s.status === "fulfilled") setSub(s.value);
    if (u.status === "fulfilled") setUsage(u.value.items ?? []);
    else { setUsage([]); setUsageError(u.reason instanceof Error ? u.reason.message : "暂时无法读取"); }
    if (local.status === "fulfilled") setLocalUsage(local.value);
    else { setLocalUsage(null); setLocalUsageError("暂时无法读取"); }
    setUsageLoading(false);
    if (i.status === "fulfilled") setInvoices(i.value.items ?? []);
    if (p.status === "fulfilled") setPlans(p.value.items ?? []);
    const failure = [s, u, i, p].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    if (failure) {
      const reason = failure.reason;
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const apiUrl = (await window.gravity.settings.apiUrl()) as { effective: string | null };
      if (!apiUrl?.effective) {
        setMode("local");
        return;
      }
      setMode("api");
      await load();
    })();
  }, [load]);

  /**
   * 从浏览器支付页切回来时自动刷新。
   *
   * 支付在**系统浏览器**里完成(见 subscribe),付完款是服务端 webhook 落库 ——
   * 这个页面不做轮询也没有推送,所以它本来不知道状态变了,只能靠用户记住点「刷新」。
   * 而「从浏览器切回 app」必然产生一次窗口 focus,拿它当作「我可能刚付完款」的信号。
   *
   * 「刷新」按钮保留作手动兜底(比如怀疑某块不对,想强制再拉一次)。
   * 只在 API 模式挂:本地模式没有账号与计费,load 也没东西可拉。
   */
  useEffect(() => {
    if (mode !== "api") return;
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [mode, load]);

  /** 订阅:服务端预下单 → 拿 checkoutUrl → 交系统浏览器打开走支付。
   *  支付结果由服务端 webhook 落库;**切回本页时自动拉一次**(见下方的 focus 监听),
   *  不做前端轮询。
   *
   *  档位区展示全部档位后,这里不再只服务「往上走」—— 点一个比当前低的档位
   *  走的也是同一条预下单链路,服务端只校验「是不是付费档位」。
   *
   *  这里**不再**自己记一条「已在浏览器打开支付页面」的提示 —— 浏览器被关掉时
   *  客户端并不知道,那条提示会一直挂着说假话。预下单成功后 load() 会把服务端的
   *  待支付订单拉回来,横幅由它推导(见下方 pendingCheckout)。 */
  async function subscribe(planId: string) {
    if (busyPlan || plans.find(p => p.id === planId)?.checkoutAvailable !== true) return;
    setBusyPlan(planId);
    setError(null);
    setNotice(null);
    try {
      const r = (await window.gravity.billing.checkout(planId)) as { checkoutUrl?: string };
      if (r?.checkoutUrl) {
        window.open(r.checkoutUrl, "_blank");
      } else {
        // 单建了但没拿到链接:只在这一次操作里说,不做长期状态
        setNotice("已创建支付订单,但服务端未返回支付链接 —— 请稍后在账单中确认,或联系支持。");
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPlan(null);
    }
  }

  /**
   * 取消待支付订单(docs/24 §6.7)。
   *
   * 取消后重新 load():服务端那笔单变成 canceled,不再出现在 pendingCheckout 里,
   * 横幅随之消失 —— 不靠客户端记住「我关过浏览器」,也不靠猜用户是不是不要了。
   *
   * 服务端只允许取消 pending 的单;失败(如已支付)原样报给用户,不假装成功。
   */
  async function cancelPending() {
    if (!sub?.pendingCheckout || canceling) return;
    setCanceling(true);
    setError(null);
    try {
      await window.gravity.billing.cancelCheckout(sub.pendingCheckout.intentId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCanceling(false);
    }
  }

  if (mode === "loading") {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" />
        加载中…
      </div>
    );
  }

  if (mode === "local") {
    return (
      <div className="gravity-content-page gravity-billing-redesign flex flex-col gap-5">
        <div className="gravity-page-hero"><div><span className="gravity-page-eyebrow">WORKSPACE BILLING</span><h1>为持续创作，选择合适的空间</h1><p>查看套餐、用量和付款记录。</p></div></div>
        <EmptyStateCard
          icon={<CreditCard className="size-5" />}
          eyebrow="LOCAL MODE"
          title="当前处于本地模式，暂无云端套餐与计费"
          description="未连接云端服务端，当前没有账号与计费概念。订阅、配额与账单需要先在「设置 → 本机与数据」填写服务地址并登录。"
          hints={["本地离线运行不扣云端配额", "连接服务端后解锁托管模型与额度统计", "可随时在设置切换 BYOK 或平台托管"]}
          primaryAction={
            onOpenSettings
              ? { label: "前往设置连接服务端", onClick: onOpenSettings, icon: <ArrowRight className="size-4" /> }
              : undefined
          }
        />
      </div>
    );
  }

  const currentPlan = plans.find((p) => p.id === sub?.plan);
  const quota = currentPlan?.monthlyQuota ?? {};
  /**
   * 档位区展示**全部档位**(按价格升序),当前档位打勾,其余给「订阅」入口。
   *
   * 与旧口径的区别:原先只列 `priceCents > 当前价` 的档位,且一个都不剩时整个区块
   * 不渲染 —— 最高档用户于是既看不到自己在阶梯的哪一格,也看不到完整阶梯。现在全列,
   * 位置感改由「价格升序 + 当前档位打勾」提供。
   *
   * 排序放在客户端:服务端只保证返回档位集合、不保证顺序,而打勾的位置依赖顺序稳定。
   * 按价格排而不是写死 id 白名单 —— 档位增减时这里不用改。
   */
  const orderedPlans = [...plans].sort((a, b) => a.priceCents - b.priceCents);

  /** 待支付订单(服务端状态推导,不做本地记忆)。
   *  关掉浏览器 / 点刷新 / 重新进这一页,显示的都以服务端为准;支付完成后 webhook
   *  把它改成 succeeded,下一次 load() 横幅就自动消失。 */
  const pending = sub?.pendingCheckout ?? null;
  const pendingPlanName = pending
    ? (plans.find((p) => p.id === pending.planId)?.displayName ?? pending.planId)
    : "";

  return (
    <div className="gravity-content-page gravity-billing-redesign flex flex-col gap-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">为持续创作，选择合适的空间</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            当前档位、本月配额用量、历史账单与档位订阅入口。
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          title="切回本页会自动刷新,这里是手动兜底"
          onClick={() => {
            // 刷新即视为对上一次操作的确认:这条是「本次操作」的临时说明,不该跨刷新
            setNotice(null);
            void load();
          }}
        >
          刷新
        </Button>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-500/35 dark:bg-red-950/40 dark:text-red-200">{error}</div>
      )}
      {pending && (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-500/35 dark:bg-amber-950/40 dark:text-amber-200">
          <CreditCard className="mt-0.5 size-3.5 shrink-0" />
          <div className="flex-1">
            有一笔待支付订单:<strong>{pendingPlanName}</strong> {fmtMoney(pending.amountCents)},
            {fmtDateTime(pending.createdAt)} 发起。
            <span className="text-amber-700 dark:text-amber-300">
              在浏览器完成支付后切回本页即可(状态会自动刷新);若支付页已关闭,可重新点「订阅」再发起一笔,
              或直接取消这笔订单。
            </span>
          </div>
          {/* 不想付了就撤掉,别让它一直挂着(docs/24 §6.7:判断权交给用户,不猜意图) */}
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            disabled={canceling}
            onClick={() => void cancelPending()}
          >
            {canceling ? <Loader2 className="animate-spin" /> : null}
            取消订单
          </Button>
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-500/35 dark:bg-amber-950/40 dark:text-amber-200">{notice}</div>
      )}

      <div className="gravity-system-columns">
      {/* 当前档位 */}
      <Card className="gravity-billing-plan">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2">
            <CreditCard className="size-4" /> 当前档位
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <h2>{currentPlan?.displayName ?? sub?.plan ?? "当前方案"}</h2><div className="gravity-billing-price">{currentPlan ? fmtMoney(currentPlan.priceCents) : "—"}<small> / 月</small></div>
          <div className="flex flex-wrap items-center gap-3">
            <Badge variant={sub?.plan === "free" ? "secondary" : "success"}>
              {currentPlan?.displayName ?? sub?.plan ?? "—"}
            </Badge>
            <span className="text-muted-foreground">{STATUS_LABELS[sub?.subscriptionStatus ?? ""] ?? sub?.subscriptionStatus ?? "—"}</span>
            <span className="text-muted-foreground">到期:{fmtDate(sub?.planRenewsAt ?? null)}</span>
            {currentPlan && (
              <span className="text-muted-foreground">{fmtMoney(currentPlan.priceCents)}/月</span>
            )}
          </div>
          <Button className="gravity-billing-benefits" onClick={showPlans}>查看方案权益 <ArrowRight size={17}/></Button>
          {sub?.activeSubscription?.cancelAtPeriodEnd && (
            <p className="text-xs text-amber-700">
              已设置「到期不续费」,将在 {fmtDate(sub.activeSubscription.currentPeriodEnd)} 后降回免费档。
            </p>
          )}
        </CardContent>
      </Card>

      <BillingUsage quota={quota} usage={usage} loading={usageLoading} error={usageError}
        local={localUsage} localError={localUsageError} />

      </div>
      {/* 账单 */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2">
            <Receipt className="size-4" /> 账单(最近 50 条)
          </CardTitle>
        </CardHeader>
        <CardContent>
          {invoices.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">还没有账单记录。</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="py-1.5 pr-3 font-normal">账期</th>
                    <th className="py-1.5 pr-3 font-normal">小计</th>
                    <th className="py-1.5 pr-3 font-normal">超量</th>
                    <th className="py-1.5 pr-3 font-normal">合计</th>
                    <th className="py-1.5 pr-3 font-normal">状态</th>
                    <th className="py-1.5 pr-3 font-normal">出账 / 支付</th>
                    <th className="py-1.5 font-normal" />
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => (
                    <tr key={inv.id} className="border-t border-border">
                      <td className="py-2 pr-3">
                        {fmtDate(inv.periodStart)} → {fmtDate(inv.periodEnd)}
                      </td>
                      <td className="py-2 pr-3">{fmtMoney(inv.subtotalCents)}</td>
                      <td className="py-2 pr-3">{inv.overageCents ? fmtMoney(inv.overageCents) : "—"}</td>
                      <td className="py-2 pr-3 font-medium">{fmtMoney(inv.totalCents)}</td>
                      <td className="py-2 pr-3">{STATUS_LABELS[inv.status] ?? inv.status}</td>
                      <td className="py-2 pr-3 text-xs text-muted-foreground">
                        {fmtDate(inv.issuedAt)} / {fmtDate(inv.paidAt)}
                      </td>
                      <td className="py-2">
                        {inv.invoicePdfUrl ? (
                          <button
                            type="button"
                            className="text-xs text-primary hover:underline"
                            onClick={() => window.open(inv.invoicePdfUrl as string, "_blank")}
                          >
                            发票 PDF
                          </button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      <details className="gravity-billing-options" ref={plansRef}><summary>方案与权益</summary>
      {/* 档位 */}
      {orderedPlans.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>档位</CardTitle>
            <CardDescription className="text-xs">
              支付在系统浏览器完成;完成后回到本页点「刷新」查看状态。
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2">
            {orderedPlans.map((p) => {
              const isCurrent = p.id === sub?.plan;
              return (
                <div
                  key={p.id}
                  className={`flex items-center justify-between rounded-md border px-3 py-2 ${
                    isCurrent ? "border-primary/40 bg-primary/5" : "border-border"
                  }`}
                >
                  <div>
                    <div className="text-sm font-medium">{p.displayName}</div>
                    <div className="text-xs text-muted-foreground">
                      {fmtMoney(p.priceCents)}/月
                      {PLAN_TAGLINES[p.id] ? ` · ${PLAN_TAGLINES[p.id]}` : ""}
                    </div>
                    {/* 权益:**用户侧唯一该看的档位差异**。token 配额是成本护栏,不展示。
                        定位语说的是「适合谁」,这一行说的是「买到多少」—— 两者互补,都留着。
                        图片张数也要在这儿说明白:它是唯一**在客户端拦**的一项(docs/30 §5.4),
                        用户撞到「额度用完」时至少见过这个数字,不会以为是故障。
                        这里只陈述额度本身,不承诺「服务端会拦」—— 那一项服务端确实拦不住。 */}
                    {p.entitlements && (
                      <div className="text-xs text-muted-foreground">
                        {p.entitlements.maxProfiles} 个档案 · {p.entitlements.maxAccounts} 个账号 · 每月{" "}
                        {p.entitlements.monthlyPublishLimit} 条发布
                        {typeof p.entitlements.imageDailyQuota === "number" && (
                          <> · 每天 {p.entitlements.imageDailyQuota} 张图</>
                        )}
                        {typeof p.entitlements.videoDailyQuota === "number" && (
                          <> · 每天 {p.entitlements.videoDailyQuota} 条视频</>
                        )}
                      </div>
                    )}
                  </div>
                  {isCurrent ? (
                    /* 只放勾、不带文字:上方那张卡片的标题已经是「当前档位」,再写一遍就是重复。
                       role/aria-label 是给屏幕阅读器的 —— 一个孤零零的勾读不出含义。 */
                    <Check className="size-4 shrink-0 text-primary" role="img" aria-label="当前档位" />
                  ) : p.priceCents === 0 ? (
                    /* Free 不是可下单档位(服务端 checkout 只接付费档位),不摆一个点了必报错的按钮 */
                    <span className="shrink-0 text-xs text-muted-foreground">免费档</span>
                  ) : p.checkoutAvailable !== true ? (
                    <span className="shrink-0 text-xs text-muted-foreground">支付暂未开放</span>
                  ) : (
                    <Button size="sm" disabled={busyPlan !== null} onClick={() => void subscribe(p.id)}>
                      {busyPlan === p.id ? <Loader2 className="size-3.5 animate-spin" /> : null} 订阅
                    </Button>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      </details>
    </div>
  );
}
