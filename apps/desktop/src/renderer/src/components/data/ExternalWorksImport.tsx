import { useEffect, useState } from "react";
import { CHANNEL_LABELS, type MediaAccount } from "@gravity/core";
import { Button } from "@/components/ui/button";

type Candidate = { url: string; title?: string };

export default function ExternalWorksImport({ accounts, channel = "all", onImported }: { accounts: MediaAccount[]; channel?: string; onImported: () => void }) {
  const availableAccounts = accounts.filter(a => !a.autoDisabled && ["xiaohongshu", "zhihu", "douyin", "bilibili"].includes(a.channel) && (channel === "all" || a.channel === channel));
  const channelLabel = CHANNEL_LABELS[channel] ?? channel;
  const [ownAccountId, setOwnAccountId] = useState("");
  const accountId = availableAccounts.some(a => a.id === ownAccountId) ? ownAccountId : "";
  const account = availableAccounts.find(a => a.id === accountId);
  const label = account ? CHANNEL_LABELS[account.channel] : "媒体账号";
  const linkChannel = account?.channel ?? channel;
  const example = linkChannel === "xiaohongshu" ? "https://www.xiaohongshu.com/explore/…" : linkChannel === "zhihu" ? "https://www.zhihu.com/question/…/answer/…" : linkChannel === "bilibili" ? "https://www.bilibili.com/video/BV…" : channel === "all" && !account ? "粘贴所选账号的完整作品链接" : "https://www.douyin.com/video/…";
  const [url, setUrl] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setCandidates([]); setChosen(new Set()); setConfirmed(false); setMessage(""); setError(""); }, [accountId]);


  const run = async (kind: "scan" | "import" | "manual") => {
    setBusy(true); setError(""); setMessage("");
    try {
      if (!accountId) throw new Error("请先选择媒体账号");
      if (kind === "scan") {
        if (account?.channel === "xiaohongshu") setMessage("若扫描窗口出现小红书登录页，请在窗口中完成登录；返回本人主页后会继续扫描。" );
        const found = await window.gravity.publish.discoverExternalWorks(accountId);
        setCandidates(found); setChosen(new Set(found.map(item => item.url)));
        setMessage(found.length ? `发现 ${found.length} 条主页可见作品，请确认后导入。` : "作品列表没有读到可确认的作品；请检查主页是否完整加载，或粘贴完整作品链接导入。" );
        return;
      }
      if (!confirmed) throw new Error(`请确认作品属于所选${label}账号`);
      const works = kind === "manual" ? [{ url: url.trim() }] : candidates.filter(item => chosen.has(item.url));
      if (!works.length || !works[0].url) throw new Error("请先选择作品或填写链接");
      const result = await window.gravity.publish.importExternalWorks(accountId, works);
      setMessage(`已导入到「${account?.displayName ?? label}」：新增 ${result.imported} 条，已存在 ${result.skipped} 条。若下方未显示，请检查上方账号或作品筛选。`);
      if (kind === "manual") setUrl("");
      if (result.imported || result.skipped) onImported();
    } catch (e) { setError(e instanceof Error ? e.message : "操作失败"); }
    finally { setBusy(false); }
  };

  return <section className="rounded-lg border border-border p-4 space-y-3">
    <div><h2 className="font-semibold">导入已有作品</h2><p className="text-sm text-muted-foreground">{channel === "all" ? "当前查看全部渠道，可选择小红书、知乎、抖音或B站账号导入。" : `当前查看${channelLabel}，仅可选择${channelLabel}账号导入。`}导入不会重新发布，也不会创建内容任务；作品指标需再读取或回填。</p></div>
    {!availableAccounts.length && <p className="text-sm text-muted-foreground">{channel === "all" ? "暂无可用的媒体账号" : `暂无可用的${channelLabel}账号`}，请先到「设置 → 媒体账号中心」绑定账号。</p>}
    <div className="flex flex-wrap gap-2 items-center">
      <select data-channel={availableAccounts.find(a => a.id === accountId)?.channel} aria-label="导入到媒体账号" value={accountId} onChange={e => setOwnAccountId(e.target.value)} disabled={busy} className="gravity-channel-choice border rounded p-2 text-sm bg-background">
        <option value="">{channel === "all" ? "选择媒体账号" : `选择${channelLabel}账号`}</option>{availableAccounts.map(a => <option data-channel={a.channel} key={a.id} value={a.id}>{CHANNEL_LABELS[a.channel]} · {a.displayName}</option>)}
      </select>
      <Button variant="outline" disabled={busy || !accountId} onClick={() => void run("scan")}>{busy ? "读取中…" : "扫描本人主页"}</Button>
    </div>
    {candidates.length > 0 && <div className="space-y-2 max-h-56 overflow-auto rounded border p-2 text-sm">
      <p>发现 {candidates.length} 条，已选 {chosen.size} 条</p>
      {candidates.map(item => <label key={item.url} className="flex items-start gap-2 break-all"><input type="checkbox" checked={chosen.has(item.url)} onChange={e => setChosen(old => { const next = new Set(old); if (e.target.checked) next.add(item.url); else next.delete(item.url); return next; })} /><span>{item.title || item.url}</span></label>)}
      <Button disabled={busy || !chosen.size || !confirmed} onClick={() => void run("import")}>导入选中作品</Button>
    </div>}
    <div className="flex flex-wrap gap-2"><input aria-label="作品链接" value={url} onChange={e => setUrl(e.target.value)} placeholder={example} className="min-w-64 flex-1 rounded border bg-background px-3 py-2 text-sm" /><Button variant="outline" disabled={busy || !accountId || !url.trim() || !confirmed} onClick={() => void run("manual")}>导入链接</Button></div>
    <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />我确认这些作品由所选{label}发布</label>
    {message && <p role="status" className="text-sm text-green-700">{message}</p>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
  </section>;
}
