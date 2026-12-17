import { useEffect, useRef, useState } from "react";
import type { MediaAccount } from "@gravity/core";
import { Button } from "@/components/ui/button";

type ReferencePlatform = "xiaohongshu" | "douyin";
type Reference = { platformNoteId: string; title: string; authorName?: string; thumbnailUrl?: string };

const PLATFORM_LABELS: Record<ReferencePlatform, string> = { xiaohongshu: "小红书", douyin: "抖音" };

/** 应用内选择真实账号与收藏，避免依赖操作系统的文本输入弹窗。 */
export default function ReferenceImport({ onImported, onClose, onOpenAccounts }: {
  onImported: () => Promise<void>; onClose: () => void; onOpenAccounts?: () => void;
}) {
  const [accounts, setAccounts] = useState<MediaAccount[]>([]);
  const [accountId, setAccountId] = useState("");
  const [items, setItems] = useState<Reference[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const generation = useRef(0);
  const account = accounts.find(item => item.id === accountId);
  const platform = account?.channel === "douyin" ? "douyin" : account?.channel === "xiaohongshu" ? "xiaohongshu" : undefined;

  async function loadAccounts() {
    const ticket = ++generation.current;
    setBusy(true); setError("");
    try {
      const all = await window.gravity.accounts.list() as MediaAccount[];
      if (ticket !== generation.current) return;
      const eligible = all.filter(item => (item.channel === "xiaohongshu" || item.channel === "douyin") && !item.autoDisabled);
      setAccounts(eligible); setAccountId(eligible[0]?.id ?? "");
    } catch (cause) { if (ticket === generation.current) setError(cause instanceof Error ? cause.message : "账号读取失败，请重试"); }
    finally { if (ticket === generation.current) setBusy(false); }
  }
  useEffect(() => { void loadAccounts(); return () => { generation.current++; }; }, []);

  async function loadReferences() {
    if (!account || !platform || busy) return;
    const ticket = ++generation.current;
    setBusy(true); setError(""); setMessage(""); setItems(null); setSelected([]);
    try {
      const result = await window.gravity.references.list({ platform, accountId: account.id }) as { items: Reference[] };
      if (ticket === generation.current) setItems(result.items);
    } catch (cause) { if (ticket === generation.current) setError(cause instanceof Error ? cause.message : `${PLATFORM_LABELS[platform]}收藏读取失败，请重试`); }
    finally { if (ticket === generation.current) setBusy(false); }
  }
  async function collect() {
    if (!account || !platform || !selected.length || busy) return;
    const ticket = ++generation.current;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await window.gravity.references.collect({ platform, accountId: account.id, noteIds: selected });
      if (ticket !== generation.current) return;
      setMessage(`已导入 ${result.inserted} 项，跳过 ${result.skipped} 项。`);
      if (result.errors.length) setError(`部分导入失败，可重试：${result.errors.join("；")}`);
      else setSelected([]);
      await onImported();
    } catch (cause) { if (ticket === generation.current) setError(cause instanceof Error ? cause.message : "导入失败，请重试"); }
    finally { if (ticket === generation.current) setBusy(false); }
  }

  return <section aria-label="导入参考素材" className="space-y-3 rounded-md border border-border p-3">
    <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-medium">导入账号收藏</h3><Button size="sm" variant="ghost" onClick={onClose}>关闭</Button></div>
    <p className="text-xs text-muted-foreground">选择已登录的小红书或抖音账号，点击「读取收藏」，再勾选要导入的作品。</p>
    {accounts.length > 0 ? <>
      <label className="flex flex-wrap items-center gap-2 text-sm">账号
        <select aria-label="收藏账号" className="min-w-0 max-w-full rounded border border-input bg-background p-2 text-foreground" value={accountId} disabled={busy} onChange={event => { setAccountId(event.target.value); setItems(null); setSelected([]); setError(""); setMessage(""); }}>
          {accounts.map(item => <option key={item.id} value={item.id}>{PLATFORM_LABELS[item.channel as ReferencePlatform] ?? item.channel} · {item.displayName}</option>)}
        </select>
        <Button size="sm" variant="outline" disabled={busy || !account} onClick={() => void loadReferences()}>读取收藏</Button>
      </label>
      {items?.length === 0 && <p className="text-sm">没有可导入的收藏作品，请确认账号和收藏页后重试。</p>}
      {!!items?.length && <>
        <div className="max-h-64 space-y-2 overflow-y-auto">
          {items.map(item => <label key={item.platformNoteId} className="flex items-start gap-2 break-words text-sm">
            <input type="checkbox" className="mt-1 shrink-0" disabled={busy} checked={selected.includes(item.platformNoteId)} onChange={event => setSelected(previous => event.target.checked ? [...previous, item.platformNoteId] : previous.filter(id => id !== item.platformNoteId))} />
            <span className="min-w-0 break-words">{item.title || "未命名收藏"}{item.authorName ? <small className="ml-2 text-muted-foreground">{item.authorName}</small> : null}</span>
          </label>)}
        </div>
        <Button size="sm" disabled={busy || !selected.length} onClick={() => void collect()}>导入所选（{selected.length}）</Button>
      </>}
    </> : !busy && <div className="space-y-2"><p className="text-sm">当前工作空间没有可用的小红书或抖音账号，请到账号中心绑定或恢复账号。</p>
      {onOpenAccounts && <Button size="sm" variant="outline" onClick={onOpenAccounts}>前往账号中心</Button>}
      <Button size="sm" variant="ghost" onClick={() => void loadAccounts()}>重新读取账号</Button>
    </div>}
    {busy && <p role="status" className="text-sm text-muted-foreground">正在处理，请稍候…</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
  </section>;
}
