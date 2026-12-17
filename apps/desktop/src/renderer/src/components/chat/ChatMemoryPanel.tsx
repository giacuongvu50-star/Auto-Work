import { useEffect, useRef, useState } from "react";
import { confirmDialog } from "@/lib/uiDialog";
import { Archive, X } from "lucide-react";
import { MEMORY_LABELS, nextArchiveAt, type ChatMemorySnapshot, type MemoryCommand } from "@gravity/core";
import { Button } from "@/components/ui/button";

type Snapshot = ChatMemorySnapshot & { offline?: boolean };
interface Props { sessionId?: string | null; busy?: boolean; onChanged?: () => void | Promise<void>; label?: string; compact?: boolean }
const date = (time: number) => new Date(time).toLocaleString();
export default function ChatMemoryPanel({ sessionId, busy, onChanged, label = "聊天记忆与归档", compact = false }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<{ id: string; title: string }[]>([]);
  const [selected, setSelected] = useState(sessionId ?? "");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [query, setQuery] = useState("");
  const [archiveId, setArchiveId] = useState("");
  const [correction, setCorrection] = useState("");
  const [notice, setNotice] = useState("");
  const [autoStatus, setAutoStatus] = useState("");
  const [autoFailed, setAutoFailed] = useState(false);
  const onChangedRef = useRef(onChanged);
  const lastArchive = useRef<number | undefined>(undefined);
  onChangedRef.current = onChanged;
  useEffect(() => {
    if (!sessionId || busy) return;
    let stale = false;
    const check = async () => {
      try {
        const result = await window.gravity.chat.autoArchive(sessionId);
        if (stale || !result) return;
        setAutoFailed(false);
        setAutoStatus(result.count ? `已整理 ${result.count} 份历史，可查看简要与原文` : "");
        if (result.lastAt && result.lastAt !== lastArchive.current) {
          lastArchive.current = result.lastAt;
          await onChangedRef.current?.();
        }
      } catch {
        if (!stale) { setAutoFailed(true); setAutoStatus("自动整理暂未完成，原文已保留；可打开后重试"); }
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 15 * 60_000);
    window.addEventListener("focus", check);
    return () => { stale = true; clearInterval(timer); window.removeEventListener("focus", check); };
  }, [sessionId, busy]);
  useEffect(() => {
    generation.current++;
    lastArchive.current = undefined;
    setAutoStatus(""); setAutoFailed(false);
    setSnapshot(null); setOpen(false); setSelected(sessionId ?? "");
  }, [sessionId]);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    let stale = false;
    void window.gravity.chat.listSessions().then(rows => {
      if (stale) return;
      setSessions(rows);
      setSelected(previous => rows.some(s => s.id === previous) ? previous : rows[0]?.id ?? "");
    }).catch(e => { if (!stale) setError(String(e)); });
    return () => { stale = true; };
  }, [open]);
  useEffect(() => {
    if (!open || !selected) return;
    const request = ++generation.current;
    setSnapshot(null); setError(""); setArchiveId(""); setCorrection(""); setNotice("");
    void window.gravity.chat.memory(selected).then(value => {
      if (request === generation.current) setSnapshot(value);
    }).catch(e => { if (request === generation.current) setError(String(e)); });
    return () => { generation.current++; };
  }, [open, selected]);
  async function update(command?: MemoryCommand) {
    if (!snapshot || working || busy) return;
    const request = generation.current;
    setWorking(true); setError(""); setNotice("");
    try {
      const value = command ? await window.gravity.chat.updateMemory(selected, command) : await window.gravity.chat.archive(selected);
      if (request !== generation.current) return;
      setSnapshot(value);
      setNotice(command ? "已保存" : value.memory.archives.length > snapshot.memory.archives.length
        ? "已整理此前对话，可查看简要与原文" : "暂无可整理的旧对话，最近两轮会继续保留");
      if (command?.kind === "delete") setArchiveId("");
      setCorrection("");
      await onChanged?.();
    } catch (e) { if (request === generation.current) setError(e instanceof Error ? e.message : String(e)); }
    finally { setWorking(false); }
  }
  const archives = snapshot?.memory.archives.filter(a => {
    const ids = new Set(a.messageIds);
    return !query || a.items.some(i => i.text.includes(query)) || a.corrections.some(c => c.text.includes(query)) ||
      snapshot.messages.some(m => ids.has(m.id) && m.content.includes(query));
  }).slice().reverse() ?? [];
  const active = snapshot?.memory.archives.find(a => a.id === archiveId);
  const disabled = !!busy || working || !!snapshot?.offline;
  return <>
    <Button variant="outline" className={compact ? "gravity-chat-memory-button" : undefined} title={autoStatus || undefined} onClick={() => setOpen(true)}><Archive size={15} />{label}{compact && autoFailed && <span aria-hidden="true" className="size-1.5 rounded-full bg-destructive" />}</Button>
    {sessionId && autoStatus && <span role="status" className={compact ? "sr-only" : `ml-3 text-xs ${autoFailed ? "text-destructive" : "text-muted-foreground"}`}>{autoStatus}</span>}
    <dialog ref={dialog} aria-labelledby="chat-memory-title" onCancel={() => setOpen(false)}
      onClose={() => setOpen(false)}
      className="m-auto max-h-[90vh] w-[min(1000px,94vw)] overflow-auto rounded-xl border border-border bg-background p-6 text-foreground shadow-xl backdrop:bg-black/40">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="chat-memory-title" className="text-lg font-semibold">回收站 · 聊天归档</h2>
        <Button variant="ghost" aria-label="关闭聊天归档" onClick={() => setOpen(false)}><X size={18}/></Button>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">当前工作空间的聊天原文长期保留，不受回收站 15 天自动清理影响。删除会话或工作空间时，其聊天归档也会一并删除。</p>
      <label className="flex items-center gap-3 text-sm">会话
        <select aria-label="归档会话" value={selected} disabled={working} onChange={e => setSelected(e.target.value)}
          className="min-w-0 flex-1 rounded border border-border bg-background p-2">
          {sessions.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
      </label>
      {error && <p role="alert" className="my-3 text-sm text-destructive">{error}<button className="ml-2 underline" onClick={() => { setOpen(false); }}>关闭后重试</button></p>}
      {notice && <p role="status" className="my-3 text-sm">{notice}</p>}
      {!selected && <p className="py-8 text-sm text-muted-foreground">还没有聊天记录。</p>}
      {selected && !snapshot && !error && <p role="status" className="py-8 text-sm">正在读取聊天归档…</p>}
      {snapshot && <>
        {snapshot.offline && <p role="status" className="my-3 text-sm">离线只读副本，联网后可整理、修正或删除。</p>}
        <section className="my-4 rounded-lg border border-border p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2"><input type="checkbox" checked={snapshot.memory.enabled} disabled={disabled}
              onChange={e => void update({ kind: "configure", revision: snapshot.memory.revision, enabled: e.target.checked })}/>
              自动整理本会话（每 15 天）</label>
            <Button variant="outline" disabled={disabled} onClick={() => void update()}>{working ? "处理中…" : "立即整理"}</Button>
          </div>
          <p className="mt-3 text-muted-foreground">上次：{snapshot.memory.archives.at(-1) ? date(snapshot.memory.archives.at(-1)!.createdAt) : "尚未整理"} · 下次：{snapshot.memory.enabled ? date(nextArchiveAt(snapshot)) : "已关闭"}</p>
          <p className="mt-1 text-xs text-muted-foreground">打开工作台时补做；对话过长会提前整理。保留最近两轮，正在回复时不整理。</p>
        </section>
        <input aria-label="搜索聊天归档" placeholder="搜索简要或聊天原文" value={query} onChange={e => setQuery(e.target.value)}
          className="mb-4 w-full rounded border border-border bg-background p-2 text-sm"/>
        <div className="grid gap-4 md:grid-cols-[240px_1fr]">
          <div className="space-y-2">
            {archives.map(a => <button key={a.id} onClick={() => { setArchiveId(a.id); setCorrection(""); }}
              aria-pressed={a.id === archiveId} className={`w-full rounded-lg border p-3 text-left text-sm ${a.id === archiveId ? "border-primary bg-muted" : "border-border"}`}>
              <span className="block">{new Date(a.startAt).toLocaleDateString()} — {new Date(a.endAt).toLocaleDateString()}</span>
              <span className="text-xs text-muted-foreground">{a.messageIds.length} 条消息 · {a.corrections.length + 1} 个版本</span>
            </button>)}
            {!archives.length && <p className="text-sm text-muted-foreground">{query ? "没有匹配的归档" : "暂无归档，整理后可在这里查看"}</p>}
          </div>
          <div className="min-w-0">
            {active ? <>
              <h3 className="mb-2 font-medium">记录简要</h3>
              <p className="mb-3 text-xs text-muted-foreground">按原话摘录，每类最多六条。只作为历史参考，完整内容见下方原文。</p>
              {active.corrections.length > 0 && <div className="mb-3 rounded bg-muted p-3 text-sm whitespace-pre-wrap"><strong>当前修正版本</strong><p>{active.corrections.at(-1)!.text}</p></div>}
              <details open={!active.corrections.length}><summary className="cursor-pointer text-sm">原始简要与来源</summary>
                <ul className="my-2 space-y-2 text-sm">{active.items.map((item, i) => <li key={i}>
                  <strong>{MEMORY_LABELS[item.category]}：</strong>“{item.text}”
                  <button className="ml-2 text-primary underline" onClick={() => document.getElementById(`source-${item.sourceId}`)?.scrollIntoView({ block: "center" })}>查看原文</button>
                </li>)}</ul>
              </details>
              {!!active.corrections.length && <details className="my-3 text-sm"><summary className="cursor-pointer">修正历史</summary>{active.corrections.map((c,i) => <p key={i} className="mt-2 whitespace-pre-wrap">{date(c.createdAt)} · {c.text}</p>)}</details>}
              <label className="mt-4 block text-sm">修正简要（替代原简要供 AI 参考）
                <textarea aria-label="修正简要" rows={3} maxLength={4000} value={correction} onChange={e => setCorrection(e.target.value)}
                  className="my-2 w-full rounded border border-border bg-background p-2"/>
              </label>
              <div className="flex flex-wrap gap-2">
                <Button disabled={disabled || !correction.trim()} onClick={() => void update({ kind: "correct", revision: snapshot.memory.revision, archiveId: active.id, text: correction })}>保存修正</Button>
                <Button variant="outline" disabled={disabled} onClick={() => void (async () => {
                  if (await confirmDialog("永久删除这份归档？对应聊天原文、简要和修正历史都会删除，无法恢复。")) void update({ kind: "delete", revision: snapshot.memory.revision, archiveId: active.id });
                })()}>永久删除此归档</Button>
              </div>
              <h3 className="mb-2 mt-6 font-medium">完整聊天原文</h3>
              {snapshot.messages.filter(m => active.messageIds.includes(m.id)).map(m => <article id={`source-${m.id}`} key={m.id} className="mb-3 scroll-m-4 rounded-lg border border-border p-3 text-sm">
                <p className="mb-2 text-xs text-muted-foreground">{m.role === "user" ? "用户" : m.role === "assistant" ? "AI" : "工具记录"} · {date(m.createdAt)}</p>
                <p className="whitespace-pre-wrap break-words">{m.content}</p>
                {m.viewContext && <details className="mt-2 text-xs"><summary>当时的视图</summary><pre className="whitespace-pre-wrap">{JSON.stringify(m.viewContext, null, 2)}</pre></details>}
              </article>)}
            </> : archives.length > 0 ? <p className="text-sm text-muted-foreground">选择一份归档，查看简要与完整原文。</p> : null}
          </div>
        </div>
      </>}
    </dialog>
  </>;
}
