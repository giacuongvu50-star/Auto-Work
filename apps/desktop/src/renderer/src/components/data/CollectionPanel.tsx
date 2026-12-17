import { useEffect, useMemo, useRef, useState } from "react";
import { confirmDialog } from "@/lib/uiDialog";
import type { MediaAccount } from "@gravity/core";
import { CHANNEL_LABELS, CHANNEL_PUBLISH_URLS, COLLECTION_ADAPTER_VERSIONS, idParserFor, parseVisibleCount } from "@gravity/core";
import type { OverviewItem } from "./MetricRow";
import { Button } from "@/components/ui/button";
import NativeHostPanel from "./NativeHostPanel";
import PublishReadinessChecklist from "@/components/publish/PublishReadinessChecklist";
import ConnectionWizard from "@/components/publish/ConnectionWizard";
import { deriveReadiness } from "@/components/publish/readiness";
import { useNativeHostStatus } from "@/components/publish/useConnectionReadiness";

type Status = Awaited<ReturnType<typeof window.gravity.collection.status>>;

function metricLabel(metric: { rawText?: string | null }): string {
  const raw = metric.rawText ?? null;
  return parseVisibleCount(raw).value === null ? '—' : raw!;
}

function workLabel(item: OverviewItem): string {
  const published = item.record.title?.trim();
  const task = item.task?.topic?.trim();
  if (published && task && published !== task) return `已发布：${published}｜任务：${task}`;
  return published || task || item.record.url;
}

/**
 * 浏览器采集面板。
 *
 * `channel` 由数据中心的渠道筛选传入(默认「全部」)。2026-09-22 实机反馈:
 * 「点知乎/抖音,浏览器采集里显示的却是小红书」—— 这个面板原先在**七处写死小红书**
 * (账号过滤 / 作品过滤 / 标题 / 空态 / 下拉占位 / 主页链接校验 / 保存时的 URL 拼接),
 * 于是筛选切到哪它都只认小红书。
 *
 * 校验与归一化按**账号所属渠道**走(账号决定平台),不按筛选 —— 筛选只是视图范围。
 * 渠道判据取自 core 的 `ID_PARSERS`,与主进程、服务端同一套 —— 原先只对小红书强校验、
 * 其余渠道一律放行,填错链接要等采集时才报错。**归一化(去 query)只在主进程做**,
 * 面板用它的返回值更新界面。
 */
export default function CollectionPanel({ items, onSaved, onReadComplete, accountOnly = false, onOpenSettings, onOpenAccounts, onSelectedWorkChange, channel = "all", selectedAccountId, onSelectedAccountChange, initialRecordId }: { items: OverviewItem[]; onSaved: () => void; onReadComplete?: () => void; accountOnly?: boolean; onOpenSettings?: () => void; onOpenAccounts?: () => void; onSelectedWorkChange?: (recordId: string) => void; channel?: string; selectedAccountId?: string; onSelectedAccountChange?: (id: string) => void; initialRecordId?: string }) {
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);
  const [internalAccountId, setInternalAccountId] = useState("");
  const accountId = selectedAccountId ?? internalAccountId;
  const chooseAccount = onSelectedAccountChange ?? setInternalAccountId;
  const [recordId, setRecordId] = useState("");
  const currentRecord = useRef(recordId);
  currentRecord.current = recordId;
  const readComplete = useRef(onReadComplete);
  readComplete.current = onReadComplete;
  const previousSelectedAccountId = useRef(selectedAccountId);
  const accountSelectRef = useRef<HTMLSelectElement>(null);
  const workSelectRef = useRef<HTMLSelectElement>(null);
  const [profileUrl, setProfileUrl] = useState("");
  const [status, setStatus] = useState<Status | null>(null);
  const embedded = status?.collectionBrowser === 'embedded';
  const [statusError, setStatusError] = useState("");
  const [accountsLoadFailed, setAccountsLoadFailed] = useState(false);
  const [login, setLogin] = useState<{ known: boolean; loggedIn: boolean; message?: string } | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const { host, refresh: refreshHost } = useNativeHostStatus();
  useEffect(() => { setProfileUrl(accounts.find((a) => a.id === accountId)?.profileUrl ?? ""); }, [accountId, accounts]);
  useEffect(() => {
    let alive = true;
    let completed = "";
    let initialized = false;
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const next = await window.gravity.collection.status();
        if (!alive) return;
        setStatus(next);
        setStatusError("");
        if (["complete", "partial"].includes(next.state) && next.taskId && completed !== next.taskId) {
          completed = next.taskId;
          onSaved();
          if (initialized && next.publishRecordId === currentRecord.current) readComplete.current?.();
        }
        initialized = true;
      } catch { if (alive) setStatusError("无法读取插件连接状态"); }
      finally { polling = false; }
    };
    void window.gravity.accounts.list().then((rows) => { if (alive) { const available = (rows as MediaAccount[]).filter((a) => (channel === "all" || a.channel === channel) && !a.autoDisabled); setAccounts(available); setAccountsLoadFailed(false); if (selectedAccountId === undefined) setInternalAccountId(id => available.some(a => a.id === id) ? id : available.length === 1 ? available[0].id : ""); } }).catch(() => { if (alive) { setAccountsLoadFailed(true); setError("读取账号失败"); } });
    void poll();
    const timer = setInterval(() => { void poll(); }, 1500);
    return () => { alive = false; clearInterval(timer); };
    // channel 必须在依赖里:切渠道时要重新拉账号并重选(否则列表还是上一轮的账号)
  }, [onSaved, channel, selectedAccountId === undefined]);
  const selectedAccount = accounts.find((a) => a.id === accountId);
  useEffect(() => {
    let alive = true;
    if (embedded || !status?.online || !selectedAccount) { setLogin(null); return; }
    const read = () => {
      const fn = window.gravity.collection.loginStatus;
      if (typeof fn !== "function") { setLogin(null); return; }
      void Promise.resolve().then(() => fn(selectedAccount.channel))
        .then((result) => { if (alive) setLogin(result); })
        .catch(() => { if (alive) setLogin(null); });
    };
    read();
    window.addEventListener("focus", read);
    return () => { alive = false; window.removeEventListener("focus", read); };
  }, [embedded, status?.online, selectedAccount?.id, selectedAccount?.channel]);
  // 先选采集账号，再只列该账号可采集的作品；顶部「全部」只控制页面范围。
  // 旧发布记录可能缺少 accountId；仍展示同渠道的台账作品，读取时会核对作者。
  const works = items.filter((i) =>
    (channel === "all" || i.record.channel === channel) &&
    selectedAccount != null && i.record.channel === selectedAccount.channel &&
    (i.record.accountId === selectedAccount.id || !i.record.accountId),
  );
  // 旧台账作品没有 accountId，切到同渠道的另一个账号后仍会出现在选项里。
  // 即使它仍在 works 中，也不能沿用上一个账号的作品选择。
  useEffect(() => {
    if (previousSelectedAccountId.current === selectedAccountId) return;
    previousSelectedAccountId.current = selectedAccountId;
    if (selectedAccountId === undefined) return;
    setRecordId("");
    onSelectedWorkChange?.("");
  }, [selectedAccountId, onSelectedWorkChange]);
  // 账号也可能从页面上方切换；同时清除采集面板里已经不属于它的作品。
  useEffect(() => {
    if (recordId && !works.some(i => i.record.id === recordId)) {
      setRecordId("");
      onSelectedWorkChange?.("");
    }
  }, [recordId, works, onSelectedWorkChange]);
  // 从作品工作区带着 recordId 进来时，账号/作品列表就绪后自动选中它。
  useEffect(() => {
    if (!initialRecordId || recordId === initialRecordId) return;
    if (!works.some(i => i.record.id === initialRecordId)) return;
    setRecordId(initialRecordId);
    onSelectedWorkChange?.(initialRecordId);
  }, [initialRecordId, recordId, works, onSelectedWorkChange]);
  /** 校验/归一化按**账号所属渠道**(账号决定平台),不按筛选 */
  const accountChannel = selectedAccount?.channel ?? "";
  const channelLabel = accountChannel ? (CHANNEL_LABELS[accountChannel as keyof typeof CHANNEL_LABELS] ?? accountChannel) : "账号";
  const urlOk = (raw: string): boolean => {
    const t = raw.trim();
    if (!t) return false;
    // 用**该账号所属渠道**的解析器,与主进程、服务端同一套判据(见 core 的 `ID_PARSERS`)。
    // 原先只对小红书强校验、其余渠道一律放行 —— 于是抖音/B站填错链接要等采集时才报错。
    // 认不出的渠道才退回宽松判断(至少是个 http(s) 链接),把强校验留给主进程
    const parser = accountChannel ? idParserFor(accountChannel) : undefined;
    return parser ? Boolean(parser.account(t)) : /^https?:\/\/\S+$/i.test(t);
  };
  /**
   * 采集**支持哪些渠道** —— 取自 core 的适配器版本表(它按 CollectablePlatform 穷举,
   * 键就是支持范围)。别在这里另写一份:今天刚因为「渲染层写死渠道」修了三处。
   */
  const collectable = Object.keys(COLLECTION_ADAPTER_VERSIONS) as string[];
  const collectableNames = collectable.map((c) => CHANNEL_LABELS[c as keyof typeof CHANNEL_LABELS] ?? c).join(" / ");
  /** 当前筛选的渠道不在支持范围内 —— 界面要直说,而不是留下一句"请选择账号"让人找不到北 */
  const channelUnsupported = channel !== "all" && !collectable.includes(channel);
  const channelName = channel === "all" ? "" : (CHANNEL_LABELS[channel as keyof typeof CHANNEL_LABELS] ?? channel);

  const selectedWork = works.find(i => i.record.id === recordId);
  const selectedCollection = selectedWork?.latestMetric?.collection;
  const running = ["preparing", "collecting", "waiting_login", "submitting", "retryable"].includes(status?.state ?? "");
  const serviceReason = !status ? "正在检查连接状态；若一直不返回，请重启 Gravity" : !status.apiMode ? "未配置 Gravity 服务端地址。请前往设置 → 服务与数据，配置后重启并登录。" : !status.authenticated ? "已配置服务地址，但尚未登录 Gravity 服务端。请在设置中退出当前会话后重新登录。" : "";
  const saveReason = serviceReason || (busy ? "正在处理，请稍候" : running ? "请先结束或取消当前作品采集" : !accountId ? "请选择账号" : !urlOk(profileUrl) ? `请填写完整的${channelLabel}主页链接` : "");
  const accountProfileValid = Boolean(accountId && urlOk(accounts.find(a => a.id === accountId)?.profileUrl ?? ""));
  const workReady = Boolean(recordId && selectedWork);
  /**
   * 读取准备清单(docs/51 Phase A)：服务端 / 浏览器 / 账号 / 作品。
   * 只拿面板已经轮询到的 status 和账号，不再重复请求；宿主注册状态单独读一次。
   */
  const readiness = useMemo(() => deriveReadiness({
    mode: "collect",
    channel: channel as import("@gravity/core").Channel | "all",
    status,
    host,
    accounts,
    accountId,
    work: accountOnly
      ? { ready: true, detail: "账号刷新" }
      : { ready: workReady, detail: selectedWork ? workLabel(selectedWork) : "请选择要读取的作品" },
    accountProfileValid,
    accountsFailed: accountsLoadFailed,
    login: login ?? undefined,
    error: statusError || undefined,
  }), [status, host, accounts, accountId, channel, accountOnly, workReady, selectedWork, accountProfileValid, accountsLoadFailed, login, statusError]);
  const browserBlockedReason = readiness.known && !readiness.browser.ready ? "请先完成浏览器连接" : "";
  const loginBlockedReason = readiness.account.loginKnown && readiness.account.loggedIn === false ? "请先在浏览器里登录平台账号" : "";
  const readReason = serviceReason || browserBlockedReason || loginBlockedReason || (busy ? "正在处理，请稍候" : running ? "当前采集尚未结束，可等待或取消后重试" : !accountId ? `请选择${channel === "all" ? "" : CHANNEL_LABELS[channel as keyof typeof CHANNEL_LABELS] ?? channel}账号` : !works.length ? "所选账号在发布台账中没有已登记作品" : !urlOk(accounts.find(a => a.id === accountId)?.profileUrl ?? "") ? "请先保存该账号的本人主页链接"
            : !works.some(i => i.record.id === recordId) ? "请选择已登记作品" : "");
  const focusAccountSelect = () => { accountSelectRef.current?.focus(); accountSelectRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); };
  const focusWorkSelect = () => { workSelectRef.current?.focus(); workSelectRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); };
  const focusAccountProfile = () => { const input = document.getElementById("collector-profile-url"); input?.focus(); input?.scrollIntoView({ block: "center", behavior: "smooth" }); };
  async function refreshConnection() {
    const [next, , rows] = await Promise.all([
      Promise.resolve().then(() => window.gravity.collection.status()).catch(() => null),
      refreshHost(),
      Promise.resolve().then(() => window.gravity.accounts.list()).catch(() => null),
    ]);
    if (next) { setStatus(next); setStatusError(""); }
    else setStatusError("无法读取插件连接状态");
    if (rows) {
      const available = (rows as MediaAccount[]).filter((a) => (channel === "all" || a.channel === channel) && !a.autoDisabled);
      setAccounts(available);
      setAccountsLoadFailed(false);
      if (selectedAccountId === undefined) setInternalAccountId(id => available.some(a => a.id === id) ? id : available.length === 1 ? available[0].id : "");
    } else {
      setAccountsLoadFailed(true);
    }
  }
  async function forgetPairing() {
    if (!(await confirmDialog("忘记这台浏览器后，需要在插件里重新填写新的配对码。确定继续吗？"))) return;
    setBusy(true); setError(""); setSaved("");
    try {
      await window.gravity.collection.forgetPairing();
      await refreshConnection();
      setSaved("已忘记这台浏览器；请用新的配对码在插件里重新连接");
    } catch (e) {
      setError(e instanceof Error ? e.message : "忘记这台浏览器失败");
    } finally {
      setBusy(false);
    }
  }
  async function act(cancel = false) {
    setBusy(true); setError(""); setSaved("");
    try { if (cancel) await window.gravity.collection.cancel(); else await window.gravity.collection.start(accountId, recordId); }
    catch (e) { setError(e instanceof Error ? e.message : "采集操作失败"); }
    finally { setBusy(false); }
  }
  async function retrySubmit() {
    setBusy(true); setError('');
    try { await window.gravity.collection.retry(); }
    catch (e) { setError(e instanceof Error ? e.message : '重新提交失败'); }
    finally { setBusy(false); }
  }
  /**
   * 把所选作品**标为失效**(软标记 `deletedAt`):它随即从作品选择、渠道计数与指标合计里
   * 消失,**历史记录与已回填的指标都保留**(服务端 `publishes/[id]/deletion` 的语义)。
   *
   * 走 `publish.confirmDeleted` 而**不是** `publish.remove`:后者是硬删除(连 `metric_entries`
   * 一起),那是回填行上「删除」按钮的语义 —— 两个入口不该混,混了就是无声地毁掉历史。
   *
   * 文案必须说清这是**用户的断言**:服务端从头到尾不核对平台(见那条路由里的注释),
   * 而机器也确实判不了 —— 小红书的链接检查恒为「需自行打开确认」、知乎 HEAD 一律 403。
   */
  async function markInvalid() {
    const work = works.find((i) => i.record.id === recordId);
    if (!work) return;
    const label = workLabel(work);
    if (!(await confirmDialog(`把「${label}」标为失效？\n\n标记后它不再出现在作品选择、渠道计数和指标合计里；历史记录与已回填的指标保留。\n\n注意：这是你的判断 —— Gravity 不会去平台上核对（小红书探不出结论、知乎一律返回 403）。`))) return;
    setBusy(true); setError(""); setSaved("");
    try {
      await window.gravity.publish.confirmDeleted(recordId);
      setRecordId(""); onSelectedWorkChange?.("");
      onSaved();
      setSaved("已标为失效，它不再出现在作品选择里");
    } catch (e) { setError(e instanceof Error ? e.message : "标记失效失败"); }
    finally { setBusy(false); }
  }
  async function saveProfileUrl() {
    setBusy(true); setError(""); setSaved("");
    try {
      // 归一化(去 query / fragment)只有一处权威 —— 主进程做,这里用它的返回值更新界面,
      // 免得「界面显示的和库里存的不一样」
      const stored = await window.gravity.collection.setProfileUrl(accountId, profileUrl.trim());
      setAccounts((rows) => rows.map((a) => a.id === accountId ? { ...a, profileUrl: stored } : a));
      setSaved("账号主页已保存至 Gravity 服务端");
    } catch (e) { setError(e instanceof Error ? e.message : "保存账号主页失败"); }
    finally { setBusy(false); }
  }
  return <section className="rounded-lg border border-border p-4 space-y-3">
    <h2 className="font-semibold">{accountOnly ? `${channel === "all" ? "" : CHANNEL_LABELS[channel as keyof typeof CHANNEL_LABELS] ?? channel}账号采集配置` : `浏览器采集${channel === "all" ? "" : ` · ${CHANNEL_LABELS[channel as keyof typeof CHANNEL_LABELS] ?? channel}`}单作品`}</h2>
    {status?.collectionBrowser && <label className="flex items-center gap-2 text-sm">采集浏览器
      <select aria-label="采集浏览器" value={status.collectionBrowser} disabled={busy || running} onChange={async event => {
        const browser = event.target.value === 'extension' ? 'extension' : 'embedded';
        setBusy(true);
        try { await window.gravity.collection.setBrowser(browser); await refreshConnection(); }
        catch (error) { setError(error instanceof Error ? error.message : "切换浏览器失败"); }
        finally { setBusy(false); }
      }}><option value="embedded">Gravity 内置浏览器</option><option value="extension">Chrome / Edge 插件</option></select>
    </label>}
    {embedded ? <p className="text-sm text-muted-foreground">使用所选账号在 Gravity 中的登录会话。{accountOnly ? "点击账号卡片刷新本人主页指标。" : "选择已登记作品后读取累计指标。"}</p> : <p className="text-sm text-muted-foreground">{accountOnly ? "点击账号卡片刷新后读取本人主页。小红书需要登录、验证或切换账号时会打开浏览器窗口，确认目标账号后自动继续读取。" : "读取所选作品的累计点赞、收藏、评论；小红书创作者后台和可识别的 B 站视频页也会读取观看/播放数。小红书需要登录或切换账号时会打开浏览器窗口，确认目标账号后自动继续读取。抖音扫码后请再次点击“读取并保存”。账号总体指标请使用上方按钮。"}账号绑定、服务端登录和插件配对是不同的连接。</p>}
    {!accountOnly && <PublishReadinessChecklist
      readiness={readiness}
      onOpenWizard={() => setWizardOpen(true)}
      onOpenAccounts={onOpenAccounts}
      onOpenSettings={onOpenSettings}
      onFixWork={focusWorkSelect}
      onFixAccountSelect={focusAccountSelect}
      onFixAccountProfile={focusAccountProfile}
      onOpenLogin={() => { if (!selectedAccount) return; const url = CHANNEL_PUBLISH_URLS[selectedAccount.channel]; if (embedded) void window.gravity.browserWorkspace.command(selectedAccount.profileId, { kind: "open", url, accountId }).catch(e => setError(String(e))); else window.open(url); }}
      onRetry={() => void refreshConnection()}
      className="mt-1"
    />}
    {status?.accountReadMessage && <p role="status" className="text-sm text-amber-700">{status.accountReadMessage}</p>}
    <p className="text-sm text-muted-foreground" data-testid="collectable-channels">浏览器采集目前支持：{collectableNames}。其余渠道的采集待后续接入。</p>
    {channelUnsupported && <p role="status" className="text-sm text-amber-700">「{channelName}」还没接上浏览器采集 —— 绑定账号与作品登记不受影响，但这里读不到指标。</p>}
    <p className="text-sm">服务端：{!status ? "检查中" : !status.apiMode ? "未配置（本地模式）" : status.authenticated ? "已配置，登录令牌已加载（请求时校验）" : "未登录"}</p>
    {serviceReason && <div role="status" className="text-sm text-amber-700">{serviceReason}{onOpenSettings && !(readiness.known && readiness.nextStep?.key === "server") && <Button variant="outline" onClick={onOpenSettings}>前往设置</Button>}</div>}
    {!embedded && <><p className="text-sm" role="status">{status?.online ? "插件已连接" : "插件待唤起（点击读取时在后台启动浏览器）"} · {status?.message}</p>
    <p className="text-xs text-muted-foreground">为保持插件自动连接，关闭全部浏览器窗口后，Chrome 或 Edge 进程仍可能在后台驻留；可从浏览器菜单或系统托盘完全退出。</p>
    {/* Windows 才渲染(主进程返回 supported=false 时它自己什么都不画)。
        连接向导已经是主路径；这里只保留高级连接管理，避免同屏出现两个「连接浏览器」。 */}
    <details>
      <summary className="cursor-pointer text-xs text-muted-foreground">高级：浏览器连接管理</summary>
      <div className="mt-2 space-y-2">
        <NativeHostPanel />
        <p className="text-xs text-muted-foreground">
          {status?.persistent
            ? status.online ? "这台浏览器已记住，下次打开会自动连接。" : "这台浏览器已记住，下次打开浏览器后会自动恢复连接。"
            : status ? "本次配对只在本次运行有效；系统安全存储不可用时不会长期记住。" : "正在检查配对状态。"}
        </p>
        {status?.persistent && <Button variant="outline" disabled={busy} onClick={() => void forgetPairing()}>忘记这台浏览器</Button>}
      </div>
    </details>
    {!status?.online && status?.pairCode && <details><summary className="cursor-pointer text-sm">显示配对码（高级）</summary><code className="block select-all break-all mt-2 text-xs">{status.pairCode}</code><p className="text-xs mt-1">将配对码填入插件。{status.persistent ? "填写一次后这台浏览器会被记住；重启 Gravity 或重新打开浏览器会自动恢复。" : "本次运行有效；系统安全存储不可用时不会长期记住。"}</p></details>}
    {accountOnly && status?.online && !status.accountReadSupported && <p role="alert">当前插件不支持账号刷新，请升级至 0.3.0 后重新配对，并刷新账号主页。</p>}
    </>}
    {!accounts.length && <p className="text-sm">当前档案没有已启用的{channel === "all" ? "" : `${CHANNEL_LABELS[channel as keyof typeof CHANNEL_LABELS] ?? channel}`}账号；请在服务端登录后确认账号归属。</p>}
    <div className="flex flex-wrap gap-2">
      <select ref={accountSelectRef} data-channel={selectedAccount?.channel} aria-label="采集账号" value={accountId} onChange={(e) => { chooseAccount(e.target.value); setRecordId(""); onSelectedWorkChange?.(""); setSaved(""); }} disabled={running || busy} className="gravity-channel-choice border rounded p-2 text-sm bg-background"><option value="">选择账号</option>{accounts.map((a) => <option data-channel={a.channel} key={a.id} value={a.id}>{a.displayName}</option>)}</select>
      {!accountOnly && <><select ref={workSelectRef} data-channel={selectedWork?.record.channel} aria-label="采集作品" value={recordId} onChange={(e) => { setRecordId(e.target.value); onSelectedWorkChange?.(e.target.value); setError(""); setSaved(""); }} disabled={!selectedAccount || running || busy} className="gravity-channel-choice border rounded p-2 text-sm bg-background max-w-md"><option value="">{selectedAccount ? "选择已登记作品" : "请先选择账号"}</option>{works.map((i) => <option data-channel={i.record.channel} key={i.record.id} value={i.record.id}>{workLabel(i) + (i.record.deletedAt ? "（已失效）" : "")}</option>)}</select>
      <Button title={readReason} disabled={Boolean(readReason)} onClick={() => void act()}>读取并保存</Button>
      {/* 标失效的入口放在**挑作品的地方**:用户正是在这里发现「这条已经没了」的 ——
          原先只有回填行上那个「删除」(硬删除,连指标一起),位置和语义都不对 */}
      {recordId && <Button variant="ghost" title="把所选作品标为失效（保留历史与指标），它不再出现在作品选择里" disabled={running || busy} onClick={() => void markInvalid()}>标为失效</Button>}</>}
      {running && <Button variant="outline" disabled={busy || status?.state === "submitting"} onClick={() => void act(true)}>取消</Button>}
      {status?.state === 'retryable' && <Button disabled={busy} onClick={() => void retrySubmit()}>重新提交</Button>}
    </div>
    {!accountOnly && <p className="text-xs text-muted-foreground">作品选项来自发布台账，选择作品无需扫描账号主页。</p>}
    {accountChannel && accounts.filter((a) => a.channel === accountChannel).length > 1 && !accountOnly && (
      <p className="text-xs text-amber-700">该渠道绑定了多个账号；旧发布记录没有保存具体账号归属。读取时会核对作品作者与所选账号，归属不符会停止。</p>
    )}
    {!accountOnly && readReason && <p role="status" className="text-sm text-amber-700">暂不能读取：{readReason}</p>}
    {!accountOnly && selectedWork && <div className="rounded border p-3 text-sm" data-testid="selected-work-metrics">
      <p className="font-medium">当前作品：{workLabel(selectedWork)}</p>
      <p className="mt-1 text-muted-foreground">{selectedWork.record.title ? "作品身份以平台作品 ID 和账号为准，标题修改不影响关联。" : "这条旧记录未保存实际发布标题，请用作品链接核对。"}</p>
      <a className="mt-1 block break-all text-violet-700 hover:underline" href={selectedWork.record.url} target="_blank" rel="noreferrer">查看已登记作品</a>
      {selectedCollection ? <p className="mt-1 text-muted-foreground">已保存数据（{new Date(selectedWork.latestMetric!.capturedAt).toLocaleString('zh-CN')}）：{selectedCollection.metrics.views ? `观看/播放 ${metricLabel(selectedCollection.metrics.views)} · ` : ''}点赞 {metricLabel(selectedCollection.metrics.likes)} · 评论 {metricLabel(selectedCollection.metrics.comments)} · 收藏 {metricLabel(selectedCollection.metrics.favorites)}</p> : <p className="mt-1 text-muted-foreground">该作品尚无浏览器采集数据，读取成功后只更新这一条作品。</p>}
      {status?.publishRecordId === recordId && <p className="mt-1">本次任务：{status.message}</p>}
    </div>}
    {accountId && <div className="space-y-2">
      <label className="text-sm" htmlFor="collector-profile-url">用于核对身份的账号主页</label>
      <div className="flex gap-2"><input id="collector-profile-url" className="flex-1 min-w-0 border rounded p-2 text-sm bg-background" value={profileUrl} onChange={(e) => setProfileUrl(e.target.value)} placeholder={accountChannel ? `${channelLabel}账号的主页链接(https://…)` : "账号的平台主页链接(https://…)"} disabled={running || busy} /><Button variant="outline" title={saveReason} disabled={Boolean(saveReason)} onClick={() => void saveProfileUrl()}>保存主页</Button></div>
      {saveReason && <p role="status" className="text-sm text-amber-700">暂不能保存：{saveReason}</p>}
      <p className="text-xs text-muted-foreground">{accountChannel === "douyin"
        ? "请在抖音主站登录本人账号，点头像进入个人主页，复制地址栏中 www.douyin.com/user/… 的完整链接；创作者中心地址不能用于身份核对。采集时会核对登录账号和作品作者。"
        : "粘贴该账号本人的平台主页链接并保存。采集时会同时核对登录账号和作品作者。"}</p>
    </div>}
    {saved && <p role="status" className="text-sm text-green-700">{saved}</p>}
    {(error || status?.error) && <p role="alert" className="text-sm text-red-600">{error || status?.error}</p>}
    <ConnectionWizard
      open={wizardOpen}
      readiness={readiness}
      onClose={() => setWizardOpen(false)}
      onRefresh={refreshConnection}
    />
  </section>;
}
