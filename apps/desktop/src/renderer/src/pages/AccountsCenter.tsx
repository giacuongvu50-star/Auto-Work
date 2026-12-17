import { availableAccountConnections } from "@/lib/accountConnections";
import "./account-connections.css";
import ChannelIcon from "@/components/layout/ChannelIcon";
import type { OverviewItem } from "@/components/data/MetricRow";
// 引力场 Gravity · 媒体账号中心(评审 #177)
//
// M1 §5.3 ②段:六平台账号连接 + 粉丝数据 + 授权状态展示。
// 设计:渠道卡片按 core 的 `CHANNEL_CAPABILITIES` 区分「可绑定 / 即将开放」(**不假装能连**)。
// 2026-09-21:知乎接通,现在有两个可绑定渠道;以后加渠道只改 core 那张表,本页不用动。
// 2026-09-22:能力拆成两条轴(adapter / collection)。**本页判的是 adapter** —— 这里管的是
// 「能不能走 Chrome 登录绑定」;抖音/B站只有 collection,绑账号走采集面板那边的手填入口。

import { useCallback, useEffect, useState } from "react";
import { Check, Link2, Loader2, Plus, RefreshCw, RotateCcw, Unlink, X, ArrowRight, ShieldCheck } from "lucide-react";
import { EmptyStateCard } from "@/components/ui/EmptyStateCard";
import type { Channel, MediaAccount } from "@gravity/core";
import { CHANNELS, CHANNEL_LABELS, consentState, idParserFor, riskNoticeRef } from "@gravity/core";
import { CHANNEL_CAPABILITIES, hasCapability } from "@gravity/core/platforms/registry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ConsentDialog } from "@/components/publish/ConsentDialog";
import { asPublishEvent } from "@/components/publish/PublishEventView";

interface Message {
  ok: boolean;
  /** 状态文案。成功时为"数据已刷新"或插件回传的 message;失败时为主进程 result.error。
   *  不再用「selector 失效」兜底文案 —— 账号刷新已改走已配对插件路径(PR #271),
   *  失败原因来自 extension collector / 服务端 API,直接显示原文即可。 */
  text?: string;
}

const RISK_FALLBACK = {
  freqPerDay: 3,
  humanizeMin: 30000,
  humanizeMax: 120000,
};

export default function AccountsCenter({ initialAccountId, onOpenData }: { onOpenSettings?: () => void; onOpenData?: () => void; initialAccountId?: string }) {
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(initialAccountId ?? null);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [works, setWorks] = useState<OverviewItem[]>([]);
  const [worksError, setWorksError] = useState("");
  const [worksLoading, setWorksLoading] = useState(true);
  const loadWorks = useCallback(async () => {
    setWorksLoading(true);
    try { setWorks(await window.gravity.publish.overview() as OverviewItem[]); setWorksError(""); }
    catch (error) { setWorksError(error instanceof Error ? error.message : String(error)); }
    finally { setWorksLoading(false); }
  }, []);
  useEffect(() => { void loadWorks(); }, [loadWorks]);
  const [connections, setConnections] = useState<MediaAccount[]>([]);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);
  const availableConnections = availableAccountConnections(connections);
  const selectedAccount = accounts.find(account => account.id === selectedAccountId);
  const activeChannel = selectedAccount?.channel ?? selectedChannel;
  const channelAccounts = accounts.filter(account => !activeChannel || account.channel === activeChannel);
  const visibleWorks = works.filter(item => (!activeChannel || item.record.channel === activeChannel) && (!selectedAccountId || item.record.accountId === selectedAccountId));
  const [loading, setLoading] = useState<"loading" | "ready" | "error">("loading");
  /**
   * 绑定分两步:先选渠道,再对**那个渠道**弹知情同意。
   *
   * 顺序不能反 —— 同意条款是**逐平台**的(PRD §6),文案里带着渠道名,先弹同意再选渠道
   * 就会出现「问的是小红书、绑的是知乎」。
   */
  const [showChannelPicker, setShowChannelPicker] = useState(false);
  const [bindChannel, setBindChannel] = useState<Channel | null>(null);
  /** 同意条款后改走「手填主页链接」的渠道(只有采集能力、没有浏览器登录能力的那些) */
  const [manualBind, setManualBind] = useState<Channel | null>(null);
  /** 自动扫码失败后才提供 B站手填兜底；正常入口始终先走自动绑定。 */
  const [manualFallbackChannel, setManualFallbackChannel] = useState<Channel | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [risk, setRisk] = useState(RISK_FALLBACK);
  const [msg, setMsg] = useState<Message | null>(null);
  /** 按账号 key 存消息 + 重试标记 —— 多账号并发刷不会互相覆盖 */
  const [rowMsg, setRowMsg] = useState<Record<string, Message | null>>({});

  const load = useCallback(async () => {
    try {
      const all = (await window.gravity.accounts.list("all")) as MediaAccount[];
      const list = all.filter(account => account.linkedToProfile !== false);
      setConnections(all);
      setAccounts(list);
      setSelectedAccountId(id => list.some(account => account.id === id) ? id : null);
      setLoading("ready");
    } catch (err) {
      setLoading("error");
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  const loadRisk = useCallback(async () => {
    try {
      const cfg = await window.gravity.autoPublish.get();
      if (cfg) {
        setRisk({
          freqPerDay: cfg.freqPerDay,
          humanizeMin: cfg.humanizeMin,
          humanizeMax: cfg.humanizeMax,
        });
      }
    } catch {
      // 容错:用 fallback,不影响绑定流程
    }
  }, []);

  useEffect(() => {
    void load();
    void loadRisk();
    // 订阅 publish:event —— consent-needed 事件触发时立即刷列表
    const off = window.gravity.publish.subscribe((evt: unknown) => {
      const e = asPublishEvent(evt);
      if (!e) return;
      if (e.type === "consent-needed" || e.type === "health-degraded") {
        void load();
      }
    });
    return () => off();
  }, [load, loadRisk]);

  /**
   * 同意条款之后分流:
   * - 有 `browserLogin` 能力 → 调 accounts:bind 走 M1 真绑定流程(拉 chromium + 等扫码 + 写真实 cookie)
   * - 只有 `collection` 能力 → 转手填主页链接(不弹 Chrome、不登创作者后台)
   *
   * ⚠️ 判的是 `browserLogin` **不是 `adapter`**(2026-09-28 拆开):`adapter` 的语义是
   * 整个 playwright 适配器可用(登录 / 预填 / 读指标 / 读评论),而这里只需要第一项。
   * 用 `adapter` 判会把「登录绑定已经实现、其余还没接」的渠道(今天是抖音)错误地
   * 赶去手填主页链接那条路。
   *
   * 分叉放在**同意之后**是有意的:条款是逐平台的,用户先看到自己要绑的是哪个平台,
   * 再决定走哪条路 —— 反过来会出现「都是同一个同意弹窗,怎么一个弹浏览器一个不弹」。
   */
  const handleConfirmBind = async () => {
    const channel = bindChannel;
    if (!channel) return;
    setBindChannel(null);
    if (!hasCapability(channel, "browserLogin")) {
      setManualBind(channel);
      return;
    }
    setBusy(true);
    setMsg(null);
    setManualFallbackChannel(null);
    try {
      // 名字按**已有同渠道**账号数递增,不然绑第二个账号还是叫「账号 1」,列表里分不出谁是谁。
      // 渠道名从 CHANNEL_LABELS 取,不写死 —— 否则绑知乎也会叫「我的小红书账号」。
      const seq = accounts.filter((a) => a.channel === channel).length + 1;
      const displayName = `我的${CHANNEL_LABELS[channel] ?? channel}账号 ${seq}`;

      // 调 accounts.bind IPC(M1 段接通真绑定流程)。
      // 后端会:1) 建元数据 2) 拉 chromium persistent context 3) 打开登录页
      // 4) 留 QR 给用户扫 5) 轮询 URL 跳到创作者后台 = 登录成功 6) cookie 写真实
      // 这段期间 BrowserWindow 自动弹出,用户扫完码就关。
      // 失败回滚:账号行会标 autoDisabled(不是删,UI 可手动删)。
      const result = await window.gravity.accounts.bind({
        channel,
        displayName,
        consentAt: Date.now(),
        // 「签了」和「签的是哪一版」必须同时落库。漏掉版本 = 这条同意永远是
        // 「版本未知」,文书改版后不会被重新征求 —— 而 bind 的入参做成了必填,
        // 就是为了让这种遗漏在编译期就暴露,而不是静默丢凭据。
        consentVersion: riskNoticeRef(),
      });
      if (result.ok) {
        setMsg({ ok: true, text: channel === "douyin" && !result.profileUrl
          ? `已绑定 ${displayName}，但未能自动确认本人主页链接。请到数据中心 → 抖音 → 浏览器采集，粘贴本人 www.douyin.com/user/… 主页链接并保存。`
          : `已连接 ${displayName}，并关联到当前档案` });
      } else {
        if (channel === "bilibili") setManualFallbackChannel(channel);
        setMsg({
          ok: false,
          text: result.needsUserAction
            ? `${result.error ?? "绑定失败"} · ${result.needsUserAction}`
            : result.error ?? "绑定失败",
        });
      }
      void load();
    } catch (err) {
      if (channel === "bilibili") setManualFallbackChannel(channel);
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  /**
   * 只有采集能力的渠道绑账号 —— **不碰 Chrome**。
   *
   * 采集只要「本人主页链接」(用来核对作品作者与登录身份是不是同一个账号),不需要 cookie。
   * 所以走 `accounts:add` 直接建元数据即可;等这些渠道的 `loginAndBind` 接上之后,
   * `hasCapability(c, "browserLogin")` 会变成 true,自动回到上面的浏览器登录流程,这里不必再改。
   */
  const handleManualBind = async (profileUrl: string) => {
    const channel = manualBind;
    if (!channel) return;
    setBusy(true);
    setMsg(null);
    try {
      const seq = accounts.filter((a) => a.channel === channel).length + 1;
      const displayName = `我的${CHANNEL_LABELS[channel] ?? channel}账号 ${seq}`;
      await window.gravity.accounts.add({
        channel,
        displayName,
        profileUrl,
        consentAt: Date.now(),
        // 与浏览器登录那条路同一个凭据:同意文书改版后要能重新征求(见 handleConfirmBind)
        consentVersion: riskNoticeRef(),
      });
      setMsg({ ok: true, text: `已绑定 ${displayName}` });
      setManualBind(null);
      void load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleLink = async (id: string, action: "link" | "default" | "unlink") => {
    if (linkingId) return;
    setLinkingId(id);
    setMsg(null);
    try {
      await window.gravity.accounts.link(id, action);
      setMsg({ ok: true, text: action === "unlink" ? "已解除当前档案关联，账号连接、登录状态和历史记录均已保留。" : action === "default" ? "已设为当前档案在此平台的默认账号。已有发布任务不受影响。" : "已关联到当前档案，无需重复绑定。发布前会继续检查登录状态。" });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally { setLinkingId(null); }
  };

  /** 评审 §3 段:刷新账号级数据(粉丝/关注/笔记/总获赞)。
   *  通过已配对插件读取本人主页；UI 显示 loading 转圈。 */
  const handleRefreshStats = async (id: string) => {
    if (refreshingId) return; // 单线程 — 一次只刷一个
    setRefreshingId(id);
    setRowMsg((m) => ({ ...m, [id]: null }));
    try {
      const result = await window.gravity.accounts.refreshStats(id);
      if (result.ok) {
        // PR #271 插件路径:result.message 透传插件回的成功提示(无则用兜底);
        // PR #272 状态:走 rowMsg per-row 隔离,避免多账号并发刷新互相覆盖
        setRowMsg((m) => ({ ...m, [id]: { ok: true, text: result.message ?? "数据已刷新" } }));
        void load();
      } else {
        // PR #271 之后:小红书刷新改走 extension 路径,失败原因来自 collector / API,
        // 不再区分「selector 失效」一类(那条路径已经废弃),直接显示 result.error 原
        // 文让用户看到「是插件没配对」「服务端没登录」「本人主页未显示精确指标」之类的真实原因。
        const errText = result.error ?? "刷新失败,请检查账号状态或重新尝试";
        setRowMsg((m) => ({ ...m, [id]: { ok: false, text: errText } }));
      }
    } catch (err) {
      setRowMsg((m) => ({ ...m, [id]: { ok: false, text: err instanceof Error ? err.message : String(err) } }));
    } finally {
      setRefreshingId(null);
    }
  };

  /** 评审:M1 绑定超时后账号被永久标 autoDisabled,用户必须删账号重建。
   *  本函数调 accounts.retryBind 复用现有 cookie profileDir 重跑扫码流程,
   *  成功 → 清 autoDisabled,失败 → 保持可再点。 */
  const handleRetryBind = async (id: string) => {
    if (retryingId) return; // 单线程
    setRetryingId(id);
    const targetAccount = accounts.find((row) => row.id === id);
    setMsg(targetAccount?.channel === "douyin"
      ? { ok: true, text: "扫码完成后，若第二页停在抖音首页，请点自己的头像进入个人主页；Gravity 会读取该页链接。" }
      : null);
    try {
      const result = (await window.gravity.accounts.retryBind(id)) as {
        ok: boolean;
        profileUrl?: string;
        message?: string;
        error?: string;
        needsUserAction?: string;
      };
      if (result.ok) {
        setMsg({ ok: true, text: result.message ?? (targetAccount?.channel === "douyin"
          ? result.profileUrl
            ? "已确认并保存抖音本人主页链接。"
            : "已扫码登录，但未能自动确认本人主页。请到数据中心粘贴 www.douyin.com/user/… 链接并保存。"
          : "重绑成功,账号已恢复") });
      } else {
        setMsg({
          ok: false,
          text: result.needsUserAction
            ? `${result.error ?? "重绑失败"} · ${result.needsUserAction}`
            : result.error ?? "重绑失败",
        });
      }
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      // 补主页失败时账号可能已因旧登录态被清除而停用，失败路径也要刷新卡片状态。
      void load();
      setRetryingId(null);
    }
  };

  // 按 channel 分组(便于渲染 6 个卡片)
  const byChannel = new Map<string, MediaAccount[]>();
  for (const a of accounts) {
    const arr = byChannel.get(a.channel) ?? [];
    arr.push(a);
    byChannel.set(a.channel, arr);
  }

  return (
    <div className="gravity-content-page gravity-accounts-redesign space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-bold">你的渠道，各自清楚</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            账号连接可在同一登录账号下复用。每个档案自行选择关联账号和默认发布账号。
          </p>
        </div>
        <Button
          onClick={() => setShowChannelPicker(true)}
          disabled={busy}
          className="shrink-0"
        >
          {busy ? <Loader2 className="animate-spin" /> : <Plus />} 连接新账号
        </Button>
      </div>

      {msg && (
        <div
          className={`flex items-start gap-2 rounded-md border p-2 text-xs ${
            msg.ok
              ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-950/40 dark:text-emerald-200"
              : "border-red-200 bg-red-50 text-red-900 dark:border-red-500/35 dark:bg-red-950/40 dark:text-red-200"
          }`}
        >
          {msg.ok ? <Check className="mt-0.5 size-3.5" /> : <X className="mt-0.5 size-3.5" />}
          <span>{msg.text}</span>
        </div>
      )}
      {manualFallbackChannel === "bilibili" && !busy && (
        <Button variant="outline" size="sm" onClick={() => { setManualBind("bilibili"); setManualFallbackChannel(null); }}>
          自动绑定失败，改用主页链接绑定 B站账号
        </Button>
      )}

      {loading === "error" && <Button variant="outline" onClick={() => void load()}>重新加载账号</Button>}
      {loading === "ready" && <section aria-label="关联已有账号" className="space-y-3 border-b pb-5">
        <h2 className="text-base font-semibold">关联已有账号</h2>
        <p className="text-sm text-muted-foreground">从已接入的账号中选择，无需重新扫码。登录过期或换设备时，仍需在使用前恢复登录。</p>
        {availableConnections.length ? <ul className="gravity-available-connections">
          {availableConnections.map(a => <li key={a.id} data-channel={a.channel} className="gravity-account-connection">
            <div className="flex min-w-0 items-center gap-3"><ChannelIcon channel={a.channel} size={28}/><div className="min-w-0"><p className="text-sm font-medium">{a.displayName} · {CHANNEL_LABELS[a.channel]}</p><p className="text-xs text-muted-foreground">{a.profileUrl ? <a className="underline underline-offset-4 hover:text-foreground" href={a.profileUrl} target="_blank" rel="noreferrer">查看主页</a> : "主页待确认"}{a.autoDisabled ? " · 需恢复登录" : ""}</p></div></div>
            <Button variant="outline" size="sm" disabled={!!linkingId} onClick={() => void handleLink(a.id, "link")}>{linkingId === a.id ? "正在关联…" : "关联到当前档案"}</Button>
          </li>)}
        </ul> : <p className="text-sm text-muted-foreground">{connections.length ? "已接入的账号均已关联到当前档案。" : "还没有已接入的账号。可先在工作台或创作画布做出第一篇内容，准备发布前再点「连接新账号」扫码接入。"}</p>}
      </section>}
      <div className="gravity-accounts-selection"><div><h2>当前档案的媒体渠道</h2><span>{accounts.length} 个账号</span><Button variant="ghost" aria-pressed={!activeChannel} onClick={() => {setSelectedChannel(null);setSelectedAccountId(null);}}>全部渠道与作品</Button></div><div className="gravity-account-card-grid">{CHANNELS.map(channel => <button type="button" key={channel} aria-pressed={activeChannel === channel} onClick={() => {setSelectedChannel(channel);setSelectedAccountId(null);}}><ChannelIcon channel={channel} size={48}/><strong>{CHANNEL_LABELS[channel]}</strong><small>{accounts.filter(a => a.channel === channel).length} 个账号 · {works.filter(item => item.record.channel === channel).length} 项已登记作品</small>{activeChannel === channel && <span className="gravity-account-selected"><Check size={15}/> 当前渠道</span>}</button>)}</div></div>
      {activeChannel && <label className="gravity-account-scope">账号范围<select aria-label="账号范围" value={selectedAccountId ?? ''} onChange={event => {setSelectedChannel(activeChannel);setSelectedAccountId(event.target.value || null);}}><option value="">{CHANNEL_LABELS[activeChannel]}全部账号</option>{channelAccounts.map(account => <option key={account.id} value={account.id}>{account.displayName}</option>)}</select><span>下方已登记作品随渠道与账号切换</span></label>}
      <div className="gravity-system-columns"><div className="gravity-account-identity">
      {loading === "loading" ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            加载中…
          </CardContent>
        </Card>
      ) : channelAccounts.length === 0 ? (
        <EmptyStateCard
          compact
          icon={<Link2 className="size-5" />}
          eyebrow="CHANNEL IDENTITY"
          title={activeChannel ? `尚未关联${CHANNEL_LABELS[activeChannel]}账号` : "当前档案尚未关联媒体账号"}
          description="当前档案尚未关联此渠道的账号。请从上方关联已有账号，或连接新账号。"
          hints={["同一登录号下多档案复用", "按渠道独立归属作品数据"]}
          primaryAction={{
            label: busy ? "连接中…" : "连接首个媒体账号",
            disabled: busy,
            onClick: () => setShowChannelPicker(true),
            icon: busy ? <Loader2 className="animate-spin" /> : <Plus />,
          }}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{selectedAccountId ? "账号详情" : "当前档案已关联账号"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 gravity-account-list">
            {channelAccounts.filter(a => !selectedAccountId || a.id === selectedAccountId).map((a) => (
              <AccountRow
                key={a.id}
                account={a}
                onDelete={() => void handleLink(a.id, "unlink")}
                onDefault={() => void handleLink(a.id, "default")}
                linking={!!linkingId}
                onRefresh={() => void handleRefreshStats(a.id)}
                onRetry={() => void handleRetryBind(a.id)}
                retrying={retryingId === a.id}
                refreshing={refreshingId === a.id}
                msg={rowMsg[a.id] ?? null}
              />
            ))}
          </CardContent>
        </Card>
      )}

      {selectedAccount && <Card><CardHeader><CardTitle>账号身份</CardTitle><p className="text-sm text-muted-foreground">作品与数据只归属于当前所选账号。</p></CardHeader><CardContent className="space-y-4"><div><p className="text-sm text-muted-foreground">本人主页</p>{selectedAccount.profileUrl ? <a className="break-all text-primary underline underline-offset-4" href={selectedAccount.profileUrl} target="_blank" rel="noreferrer">查看主页</a> : <p>尚未确认主页，请使用上方的识别主页入口。</p>}</div><p className="text-sm text-muted-foreground">绑定身份与采集浏览器的登录状态分别确认。需要扫码时，请保留登录窗口，完成后再继续。</p></CardContent></Card>}
      </div><Card className="gravity-account-data"><CardHeader><CardTitle>作品与数据</CardTitle></CardHeader><CardContent><p>绑定身份与采集登录分别管理。已有作品在数据中心按渠道与账号独立导入。</p><div className="gravity-account-data-points"><p><ShieldCheck size={20}/> 作品保留明确的账号归属</p><p><Check size={20}/> 采集前确认平台登录</p></div>{onOpenData && <Button onClick={onOpenData}>去数据中心导入 <ArrowRight size={17}/></Button>}<p className="gravity-account-data-note">切换上方账号，身份信息与已登记作品会随之更新；选择全部可查看整个工作空间。</p></CardContent></Card></div>
      <Card><CardHeader><CardTitle>{activeChannel ? `${CHANNEL_LABELS[activeChannel]} · 已登记作品` : "已登记作品"}</CardTitle><p className="text-sm text-muted-foreground">{selectedAccountId ? "仅展示明确归属于当前账号的作品。" : activeChannel ? "展示当前渠道全部账号的作品。" : "当前工作空间所有账号的作品。"}</p></CardHeader><CardContent>
        {worksError && <p role="alert" className="text-destructive">{worksError}<Button variant="outline" onClick={() => void loadWorks()}>重新加载</Button></p>}
        <div className="gravity-owned-works">{visibleWorks.map(item => <a key={item.record.id} href={item.record.url} target="_blank" rel="noreferrer" className="gravity-owned-work"><ChannelIcon channel={item.record.channel} size={34}/><span><strong>{item.task?.topic ?? item.record.title ?? "已登记作品"}</strong><small>{CHANNEL_LABELS[item.record.channel]} · {item.record.url}</small></span><span aria-hidden="true">↗</span></a>)}</div>
        {worksLoading && <p role="status" className="text-sm text-muted-foreground">正在读取已登记作品…</p>}
        {!worksLoading && !worksError && visibleWorks.length === 0 && (
          <EmptyStateCard
            compact
            icon={<ShieldCheck className="size-5" />}
            title="暂无已登记作品"
            description="暂无已登记作品，请到「数据中心 → 浏览器采集」导入已有作品。"
            primaryAction={
              onOpenData
                ? {
                    label: "前往浏览器采集",
                    onClick: onOpenData,
                    icon: <ArrowRight className="size-4" />,
                  }
                : undefined
            }
          />
        )}
      </CardContent></Card>
      <details className="gravity-channel-capabilities"><summary>渠道支持与可用能力</summary>
      <div className="grid grid-cols-2 gap-3 pt-2">
        {CHANNELS.map((c) => {
          const list = byChannel.get(c) ?? [];
          // 从 core 的渠道表派生,不再写死小红书 —— 否则每接一个渠道都要来这里改一处。
          // 两种能力任一可用就能绑(走的流程不同:见 handleConfirmBind 的分流);
          // **能不能自动发布**才是 adapter,别拿它当「能不能绑」
          const canBind = hasCapability(c, "browserLogin") || hasCapability(c, "collection");
          const canPublish = hasCapability(c, "adapter");
          return (
            <Card key={c} className={canBind ? "" : "border-dashed opacity-60"}>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-3"><ChannelIcon channel={c} size={36} />{CHANNEL_LABELS[c]}</span>
                  {canBind ? (
                    <Badge variant="secondary">{list.length}</Badge>
                  ) : (
                    <Badge variant="outline">即将开放</Badge>
                  )}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {!canBind
                  ? CHANNEL_CAPABILITIES[c].note.adapter ?? "本期未实现"
                  : list.length > 0
                    ? "已绑定账号,见上方列表"
                    : canPublish
                      ? "可绑定账号(浏览器登录)"
                      : "可绑定账号(填主页链接;暂只支持采集作品指标,发布未接入)"}
              </CardContent>
            </Card>
          );
        })}
      </div>

      </details>
      {/* 第一步:选渠道。必须排在同意**之前** —— 条款是逐平台的、文案里带渠道名,
          反过来会出现「问的是小红书、绑的是知乎」 */}
      {showChannelPicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <Card className="w-full max-w-sm">
            <CardHeader className="pb-2">
              <CardTitle>要绑定哪个平台的账号？</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {/* 列**全部**渠道,不只是已接通的 —— 用户要能看到产品打算支持哪些平台。
                  两种能力都没有的**置灰**并标注「即将开放」:显示但不给点,信息给到了,
                  又不会让人以为点了能绑上。 */}
              {/* 能绑 ≠ 能发:抖音/B站现在只有采集能力,绑完**只读指标、不能发布** ——
                  这点在渠道按钮上就要说清,否则用户绑完去发布才发现没入口 */}
              {CHANNELS.map((c) => {
                // 两种能力任一即可绑:有 adapter 的弹 Chrome 登录,只有 collection 的填主页链接
                const ready = hasCapability(c, "browserLogin") || hasCapability(c, "collection");
                const viaBrowser = hasCapability(c, "browserLogin");
                return (
                  <Button
                    key={c}
                    variant="outline"
                    className="w-full justify-between"
                    disabled={!ready}
                    onClick={() => {
                      setShowChannelPicker(false);
                      setBindChannel(c);
                    }}
                  >
                    <span className="inline-flex items-center gap-3"><ChannelIcon channel={c} size={36} />{CHANNEL_LABELS[c]}</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {!ready ? "即将开放" : viaBrowser ? "浏览器登录" : "填主页链接 · 仅采集"}
                    </span>
                  </Button>
                );
              })}
              <Button variant="ghost" className="w-full" onClick={() => setShowChannelPicker(false)}>
                取消
              </Button>
            </CardContent>
          </Card>
        </div>
      )}

      {bindChannel && (
        <ConsentDialog
          channel={bindChannel}
          freqPerDay={risk.freqPerDay}
          humanizeMin={risk.humanizeMin}
          humanizeMax={risk.humanizeMax}
          onConfirm={() => void handleConfirmBind()}
          onCancel={() => setBindChannel(null)}
        />
      )}

      {manualBind && (
        <ManualBindDialog
          channel={manualBind}
          busy={busy}
          onCancel={() => setManualBind(null)}
          onSubmit={(url) => void handleManualBind(url)}
        />
      )}
    </div>
  );
}

/**
 * 只有采集能力的渠道绑账号 —— **不弹 Chrome、不登创作者后台**。
 *
 * 采集只要「本人主页链接」:主进程与服务端都拿它解析出平台账号 id,再去核对
 * 「作品作者 == 登录身份 == 这个账号」(见 core 的 `ID_PARSERS`)。
 *
 * 链接在这里就按**该渠道的解析器**校验,而不是等采集时才报错 —— 填错主页的代价是
 * 采集永远核对不过,而那时的报错离这里隔了好几步,用户很难联想到是绑定这步填错了。
 */
function ManualBindDialog({
  channel,
  busy,
  onCancel,
  onSubmit,
}: {
  channel: Channel;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (profileUrl: string) => void;
}) {
  const [url, setUrl] = useState("");
  const label = CHANNEL_LABELS[channel] ?? channel;
  const trimmed = url.trim();
  const parsed = trimmed ? idParserFor(channel)?.account(trimmed) : undefined;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="pb-2">
          <CardTitle>绑定{label}账号</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            {label}目前只接入了采集:填一次本人主页链接即可,不需要登录
            —— Gravity 只用它核对作品作者,不会替你在{label}上做任何操作。
          </p>
          <Input
            autoFocus
            placeholder={`${label}账号的主页链接(https://…)`}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={busy}
          />
          {trimmed && !parsed && (
            <p role="status" className="text-xs text-amber-700">
              这不像一个{label}的个人主页链接。请打开你的{label}个人主页、从地址栏复制完整链接。
            </p>
          )}
          <div className="flex gap-2">
            <Button className="flex-1" disabled={!parsed || busy} onClick={() => onSubmit(trimmed)}>
              {busy ? <Loader2 className="animate-spin" /> : null} 绑定
            </Button>
            <Button variant="outline" onClick={onCancel} disabled={busy}>
              取消
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function AccountRow({
  account,
  onDelete,
  onDefault,
  linking,
  onRefresh,
  refreshing,
  onRetry,
  retrying,
  msg,
}: {
  account: MediaAccount;
  onDelete: () => void;
  onDefault: () => void;
  linking: boolean;
  onRefresh: () => void;
  refreshing: boolean;
  onRetry: () => void;
  retrying: boolean;
  /** 该行的最新消息(null=无消息) */
  msg: Message | null;
}) {
  const consent = consentState(account);
  const healthBadge = account.autoDisabled
    ? { variant: "destructive" as const, text: "已自动停用" }
    : consent === "stale"
      ? // 排在「健康」之前:签了旧版告知书的账号,发布会被 publisher 拦下,
        // 界面上必须看得出来 —— 「健康」但它一条都发不出去是最难查的状态
        { variant: "warning" as const, text: "告知书已更新" }
      : consent === "never"
        ? { variant: "warning" as const, text: "未同意条款" }
        : hasCapability(account.channel, "collection") && !account.profileUrl
        ? { variant: "warning" as const, text: "待补主页" }
        : account.consecutiveFailures > 0
        ? { variant: "warning" as const, text: `连续失败 ${account.consecutiveFailures} 次` }
        : { variant: "success" as const, text: "健康" };

  // 评审 §3 段:账号级数据。4 个数都 null(从未刷新)→"—",引导点刷新
  const hasStats =
    account.followerCount != null ||
    account.followingCount != null ||
    account.noteCount != null ||
    account.totalLikes != null;
  const formatNum = (n: number | null | undefined): string =>
    n == null ? "—" : n >= 10000 ? `${(n / 10000).toFixed(1)}万` : String(n);
  const statsLine = hasStats
    ? `👥 ${formatNum(account.followerCount)} 粉丝 · 📝 ${formatNum(account.noteCount)} 笔记 · ❤️ ${formatNum(account.totalLikes)} 获赞`
    : account.channel === "douyin" && !account.profileUrl
      ? "主页待确认；点击右侧「识别主页」，或到数据中心手动保存链接"
      : "未同步 · 点右侧「刷新数据」读取";
  const syncInfo = account.lastStatsSyncAt
    ? `更新于 ${new Date(account.lastStatsSyncAt).toLocaleString("zh-CN")}`
    : null;

  return (
    <>
    <div className="gravity-account-identity-row gravity-account-connection" data-channel={account.channel}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <ChannelIcon channel={account.channel as Channel} size={36} /><span className="text-sm font-medium">{account.displayName}</span>
          <Badge variant="outline">{CHANNEL_LABELS[account.channel as Channel] ?? account.channel}</Badge>
          <Badge variant={healthBadge.variant}>{healthBadge.text}</Badge>
        </div>
        <div className="mt-1 text-xs text-foreground/80">{statsLine}</div>
        <div className="mt-0.5 text-[10px] text-muted-foreground">
          创建于 {new Date(account.createdAt).toLocaleString("zh-CN")}
          {syncInfo ? ` · ${syncInfo}` : ""}
          {account.profileUrl && <> · <a className="underline underline-offset-4 hover:text-foreground" href={account.profileUrl} target="_blank" rel="noreferrer">查看主页</a></>}
        </div>
      </div>
      <Button
        size="sm"
        variant="ghost"
        onClick={onRefresh}
        disabled={refreshing || account.autoDisabled}
        title="读取粉丝/笔记/获赞(凭 cookie 走 chromium 抓创作者后台)"
      >
        {refreshing ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
      </Button>
      {(account.autoDisabled || (account.channel === "douyin" && !account.profileUrl)) && (
        <Button
          size="sm"
          variant="outline"
          onClick={onRetry}
          disabled={retrying}
          title={account.autoDisabled ? "重跑扫码流程并恢复账号" : "重新扫码登录并自动识别本人主页链接"}
        >
          {retrying ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
          {account.autoDisabled ? "重试绑定" : "识别主页"}
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={onDefault} disabled={linking || account.isDefault || account.autoDisabled}>
        {account.isDefault ? "本档案默认" : "设为默认"}
      </Button>
      <Button size="sm" variant="ghost" onClick={onDelete} disabled={linking || retrying || refreshing} title="仅解除当前档案关联，保留账号连接与历史">
        <Unlink className="size-3.5" /> 解除关联
      </Button>
    </div>
    {/* 评审 §3 段:该行刷新的反馈。成功/失败/per-account 隔离。失败时显示主进程真实错误,
     *  不再硬塞「selector 失效」兜底文案(账号刷新已改走 extension,见 PR #271)。
     *  重试用行首 RefreshCw 按钮,见即可点 —— 不再额外塞行内「重试」按钮。 */}
    {msg && (
      <div
        className={`flex items-center gap-2 rounded-md border p-2 text-xs ${
          msg.ok
            ? "border-emerald-200 bg-emerald-50 text-emerald-900"
            : "border-red-200 bg-red-50 text-red-900"
        }`}
      >
        {msg.ok ? <Check className="size-3.5" /> : <X className="size-3.5" />}
        <span className="flex-1">
          {msg.ok
            ? (msg.text ?? "数据已刷新")
            : (msg.text ?? "刷新失败,请检查账号状态或重新尝试")}
        </span>
      </div>
    )}
    </>
  );
}
