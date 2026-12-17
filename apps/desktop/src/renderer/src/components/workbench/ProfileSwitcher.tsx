import { clearProfileDrafts } from "../chat/chatDrafts";
import "./profile-trash.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { hasRealProfile, SHANHAI_DEMO_ID, type Line, type Profile, type RecoverableWorkspace } from "@gravity/core";
import { Archive, Check, ChevronsUpDown, History, Pencil, Plus, RotateCcw, Trash2, Settings, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import ChatMemoryPanel from "@/components/chat/ChatMemoryPanel";
import SwitchArchiveModal, { type SwitchArchiveModalProps } from "@/components/workbench/SwitchArchiveModal";
import { alertDialog, confirmDialog } from "@/lib/uiDialog";

interface ProfileSwitcherProps {
  current: Profile | null;
  compact?: boolean;
  onOpenSettings?: () => void;
  onNavigateChat: () => void;
}

/** 档案切换器(多档案):切换 / 新建 / 重命名 / 归档(M2 软删,15 天回收站),切换遇未确认草稿弹框三选 */
export default function ProfileSwitcher({ current, onNavigateChat, compact=false, onOpenSettings }: ProfileSwitcherProps) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const [profilesLoading, setProfilesLoading] = useState(true);
  const [profilesError, setProfilesError] = useState("");
  const [archivedLoaded, setArchivedLoaded] = useState(false);
  const listRequest = useRef<Promise<void> | null>(null);
  const switchingRef = useRef(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const creatingWorkspaceRef = useRef(false);
  const creationRequests = useRef(new Map<string, string>());
  const [recoverable, setRecoverable] = useState<RecoverableWorkspace[]>([]);
  const [workspaceError, setWorkspaceError] = useState("");
  const [demoMessage, setDemoMessage] = useState("");
  const [open, setOpen] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);
  const [confirmKind, setConfirmKind] = useState<"draft" | "generating">("draft");
  /** 未确认草稿摘要(给 SwitchArchiveModal 展示)。null = 没有草稿 / 不需要 modal */
  const [draftSnapshot, setDraftSnapshot] = useState<SwitchArchiveModalProps["draft"] | null>(null);
  // 重命名弹框:renamingId 非空时打开,输入回车保存 / Esc 取消
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);
  // M2 回收站弹框:列出归档档案,提供还原 / 永久删除
  const [archiveOpen, setArchiveOpen] = useState(false);
  const archiveDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (archiveOpen) archiveDialog.current?.showModal?.(); }, [archiveOpen]);
  const [archived, setArchived] = useState<Array<Profile & { deletedAt: number }>>([]);

  const load = useCallback(() => {
    if (listRequest.current) return listRequest.current;
    setProfilesLoading(true);
    setProfilesError("");
    // 回收站仅用于判断演示空间是否已归档，不能阻塞当前档案列表。
    void Promise.resolve().then(() => window.gravity.profiles.listArchived()).then(rows => {
      const seen = new Map<string, Profile & { deletedAt: number }>();
      for (const r of rows as Array<Profile & { deletedAt: number }>) {
        if (r?.id && !seen.has(r.id)) seen.set(r.id, r);
      }
      setArchived(Array.from(seen.values()));
      setArchivedLoaded(true);
    }).catch(() => { setArchivedLoaded(false); });
    const request = Promise.resolve().then(() => window.gravity.profiles.list()).then(active => {
      const seen = new Map<string, Profile>();
      for (const p of active as Profile[]) {
        if (p?.id && !seen.has(p.id)) seen.set(p.id, p);
      }
      setProfiles(Array.from(seen.values()));
      setProfilesLoaded(true);
    }).catch(() => {
      setProfilesError("暂时无法读取档案列表，请重试。");
    }).finally(() => {
      setProfilesLoading(false);
      listRequest.current = null;
    });
    listRequest.current = request;
    return request;
  }, []);

  useEffect(() => {
    void load();
  }, [load, current?.id]);

  useEffect(() => { if (open) void load(); }, [load, open]);

  useEffect(() => {
    if (!open || !window.gravity.profiles.recoverable) return;
    let stale = false;
    void window.gravity.profiles.recoverable().then(rows => {
      if (stale) return;
      const seen = new Map<string, RecoverableWorkspace>();
      for (const r of rows) {
        if (r?.sessionId && !seen.has(r.sessionId)) seen.set(r.sessionId, r);
      }
      setRecoverable(Array.from(seen.values()));
    })
      .catch(() => { if (!stale) setWorkspaceError("暂时无法读取未建档对话，请稍后重新打开列表重试。"); });
    return () => { stale = true; };
  }, [open, current?.id]);

  async function runSwitch(profileId: string, action: () => Promise<void>) {
    if (switchingRef.current || creatingWorkspaceRef.current) return;
    // 在第一次 await 前上锁，连续点击与确认弹框都共用此锁。
    switchingRef.current = true;
    setSwitchingId(profileId);
    setWorkspaceError("");
    try {
      await action();
    } catch (err) {
      console.error("[gravity] 切换档案失败:", err);
      setWorkspaceError(`暂时无法切换档案：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      switchingRef.current = false;
      setSwitchingId(null);
    }
  }

  async function switchTo(profileId: string) {
    if (profileId === current?.id || pendingSwitch) return;
    await runSwitch(profileId, async () => {
      if (await window.gravity.chat.isGenerating()) {
        setPendingSwitch(profileId);
        setConfirmKind("generating");
        return;
      }
      await switchToInner(profileId);
    });
  }

  async function switchToInner(profileId: string) {
    // workbench.state 返回的 strategy 已展平(本地 getLatestStrategy 与 API /workbench/state
    // 都把 data 展开到顶层),定位 / 人设直接在对象上,没有 data 字段
    const state = (await window.gravity.workbench.state()) as {
      strategy?: {
        id?: string;
        kind?: string;
        confirmedAt?: number;
        createdAt?: number;
        positioning?: string;
        persona?: string;
      };
    };
    if (state.strategy && !state.strategy.confirmedAt) {
      setPendingSwitch(profileId);
      setConfirmKind("draft");
      // 摘录草稿摘要:A 线取一句话定位,B 线取人设
      const shortSummary =
        (state.strategy.kind === "personal" ? state.strategy.persona : state.strategy.positioning) ?? "";
      setDraftSnapshot({
        id: state.strategy.id ?? "",
        kind: state.strategy.kind ?? "product",
        confirmedAt: null,
        generatedAt: state.strategy.createdAt ?? Date.now(),
        shortSummary,
      });
      return;
    }
    await doSwitch(profileId);
  }

  async function doSwitch(profileId: string) {
    await window.gravity.profiles.switch(profileId);
    setPendingSwitch(null);
    setDraftSnapshot(null);
    setOpen(false);
    onNavigateChat();
  }

  function closeDraftPrompt() {
    if (switchingRef.current) return;
    setPendingSwitch(null);
    setDraftSnapshot(null);
  }

  /** 草稿确认与停止生成也使用同一锁，失败仍留在弹框中供重试。 */
  async function keepAndSwitch() {
    if (pendingSwitch) await runSwitch(pendingSwitch, () => doSwitch(pendingSwitch));
  }

  async function discardAndSwitch() {
    if (!pendingSwitch) return;
    await runSwitch(pendingSwitch, async () => {
      await window.gravity.profiles.discardDraft();
      await doSwitch(pendingSwitch);
    });
  }

  async function cancelAndSwitch() {
    if (!pendingSwitch) return;
    await runSwitch(pendingSwitch, async () => {
      await window.gravity.chat.cancel();
      await doSwitch(pendingSwitch);
    });
  }

  async function remove(profileId: string) {
    if (await window.gravity.chat.isGenerating()) {
      await alertDialog("正在生成中，请先停止再归档档案。");
      return;
    }
    // M2 软删:移到回收站,15 天后自动清除,可在回收站还原
    if (!(await confirmDialog("确定归档该档案?归档后可在回收站还原,15 天后自动清除。"))) return;
    await window.gravity.profiles.archive(profileId);
    // 同步清掉 localStorage 草稿(主进程只置 deleted_at,浏览器 KV 不被自动清理;
    // 不清会留下死键 —— 当前活跃切走也不会再被这个 profileId 用到)
    clearProfileDrafts(profileId);
    await load();
  }

  function startRename(p: Profile) {
    setRenamingId(p.id);
    setRenameValue(p.name?.trim() ?? "");
    // 弹框挂载后再 focus;不延后焦点会落到按钮上
    setTimeout(() => renameInputRef.current?.focus(), 0);
  }

  function cancelRename() {
    setRenamingId(null);
    setRenameValue("");
  }

  async function saveRename() {
    if (!renamingId) return;
    const trimmed = renameValue.trim().slice(0, 50);
    if (!trimmed) return; // 空名禁止保存(已有「未命名档案」兜底,不需用户手动清空)
    // 用专用的 profiles.rename IPC:workbench.update-profile 会强写 active id,
    // 从下拉重命名非活跃档案会改错对象(被这个 IPC 之前的实现坑过)
    try {
      await window.gravity.profiles.rename(renamingId, trimmed);
      cancelRename();
      await load();
    } catch (err) {
      console.error("[gravity] 重命名失败:", err);
      await alertDialog(`重命名失败:${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function loadArchived() {
    try {
      setArchived((await window.gravity.profiles.listArchived()) as Array<
        Profile & { deletedAt: number }
      >);
    } catch (err) {
      console.error("[gravity] 读回收站失败:", err);
    }
  }

  function openArchive() {
    void loadArchived();
    setArchiveOpen(true);
    setOpen(false);
  }

  async function restoreArchived(profileId: string) {
    try {
      await window.gravity.profiles.restore(profileId);
      await loadArchived();
      await load();
    } catch (err) {
      await alertDialog(`还原失败:${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function purgeArchived(profileId: string, name: string) {
    if (!(await confirmDialog(`确定永久删除「${name}」?此操作不可撤销,所有业务数据 + 素材都会被清除。`))) return;
    try {
      await window.gravity.profiles.purge(profileId);
      await loadArchived();
    } catch (err) {
      await alertDialog(`删除失败:${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function newProfile(line: Line, recoverySessionId?: string) {
    if (creatingWorkspaceRef.current || switchingRef.current || pendingSwitch) return;
    creatingWorkspaceRef.current = true;
    setCreatingWorkspace(true); setWorkspaceError("");
    const requestKey = `${line}:${recoverySessionId ?? "new"}`;
    const requestId = creationRequests.current.get(requestKey) ?? crypto.randomUUID();
    creationRequests.current.set(requestKey, requestId);
    // 保存成功后才切换。失败重试沿用请求 ID，避免网络响应丢失后重复建档。
    try {
      if (await window.gravity.chat.isGenerating()) throw new Error("正在生成中，请先停止再新建工作空间");
      await window.gravity.profiles.create({ line, requestId, ...(recoverySessionId ? { recoverySessionId } : {}) });
      creationRequests.current.delete(requestKey);
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[gravity] 新建档案失败:", err);
      setWorkspaceError(`暂时没能保存工作空间：${msg}。原有空间和聊天记录已保留，可以重试。`);
      return;
    } finally {
      creatingWorkspaceRef.current = false;
      setCreatingWorkspace(false);
    }
    setOpen(false);
    onNavigateChat();
  }

  async function addDemo() {
    if (creatingDemo) return;
    setCreatingDemo(true); setDemoMessage("");
    try {
      const created = await window.gravity.profiles.createDemo();
      await load();
      if (created?.profileId && window.gravity.profiles.switch) {
        await window.gravity.profiles.switch(created.profileId);
        setOpen(false);
        onNavigateChat();
      } else {
        setDemoMessage("演示工作空间已准备好。可在列表切换；若已归档，请到回收站还原。");
      }
    } catch (error) {
      setDemoMessage(error instanceof Error ? error.message : String(error));
    } finally { setCreatingDemo(false); }
  }

  const name = current?.name?.trim()
    ? current.name
    : current && hasRealProfile(current)
      ? current.kind === "product"
        ? "未命名产品档案"
        : "未命名起号档案"
      : "尚未建档";
  const demoExists = current?.id === SHANHAI_DEMO_ID || profiles.some(profile => profile.id === SHANHAI_DEMO_ID);
  const demoArchived = archived.some(profile => profile.id === SHANHAI_DEMO_ID);
  const dot = current?.kind === "product" ? "bg-violet-500" : "bg-orange-400";

  return (
    <div className={cn("relative px-3 pt-1",compact&&"gravity-profile-compact")}>
      <button
        type="button"
        aria-label="切换工作空间"
        title={name}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm hover:bg-muted/40"
      >
        {compact?<Layers size={20}/>:<span className={cn("size-2 shrink-0 rounded-full", dot)} />}
        {!compact&&<span className="min-w-0 flex-1 truncate text-left">{name}</span>}
        {!compact&&<ChevronsUpDown className="size-3.5 text-muted-foreground" />}
      </button>

      {open && (
        <div role="region" aria-label="工作空间列表" className="gravity-profile-menu absolute top-full left-3 z-50 mt-1 min-w-[238px] rounded-xl border border-border bg-card p-1.5 shadow-2xl">
          {onOpenSettings&&<button className="gravity-workspace-settings" onClick={()=>{onOpenSettings();setOpen(false);}}><Settings size={17}/>设置与帮助</button>}
          {profilesLoading && profiles.length === 0 && <p role="status" className="px-2 py-2 text-xs text-muted-foreground">正在读取档案…</p>}
          {profilesError && <div role="alert" className="px-2 py-2 text-xs text-destructive">{profilesError}<button type="button" className="ml-2 underline" disabled={profilesLoading} onClick={() => void load()}>重试读取档案</button></div>}
          {profilesLoaded && !profilesLoading && !profilesError && profiles.length === 0 && (
            <div className="px-2 py-2 text-xs text-muted-foreground">还没有档案,先新建一个。</div>
          )}
          {switchingId && <p role="status" className="px-2 py-2 text-xs text-muted-foreground">正在切换到「{profiles.find(p => p.id === switchingId)?.name ?? "所选档案"}」…</p>}
          {profiles.map((p) => (
            <div key={p.id} className="gravity-profile-row rounded-md px-1 hover:bg-muted/60">
              <button
                className="flex min-w-0 items-center gap-2 rounded px-1.5 py-1.5 text-left text-sm"
                disabled={!!switchingId || creatingWorkspace || !!pendingSwitch}
                aria-busy={p.id === switchingId}
                onClick={() => void switchTo(p.id)}
              >
                <span className={cn("size-2 shrink-0 rounded-full", p.kind === "product" ? "bg-violet-500" : "bg-orange-400")} />
                <span className="min-w-0 flex-1" title={p.name}>
                  <span className="block truncate">
                  {p.name?.trim()
                    ? p.name
                    : p.kind === "product"
                      ? "未命名产品档案"
                      : "未命名起号档案"}
                  </span>
                  {p.setupStatus === "pending" && <span className="block text-[10px] text-muted-foreground">资料待完善</span>}
                </span>
                {p.id === current?.id && <Check className="ml-auto size-3.5 shrink-0" />}
              </button>
              <button
                className="gravity-profile-action text-muted-foreground hover:bg-muted-foreground/10 hover:text-foreground"
                disabled={!!switchingId || creatingWorkspace || !!pendingSwitch}
                title="重命名"
                aria-label={`重命名 ${p.name ?? ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  startRename(p);
                }}
              >
                <Pencil className="size-3.5" />
              </button>
              <button
                className="gravity-profile-action text-muted-foreground hover:bg-muted-foreground/10 hover:text-foreground"
                disabled={!!switchingId || creatingWorkspace || !!pendingSwitch}
                title="归档到回收站(15 天后清除)"
                aria-label={`归档 ${p.name ?? ""}`}
                onClick={() => void remove(p.id)}
              >
                <Archive className="size-3.5" />
              </button>
            </div>
          ))}
          <div className="mt-1 border-t border-border pt-1">
            {workspaceError && <p role="alert" className="px-2 py-2 text-xs text-destructive">{workspaceError}</p>}
            {creatingWorkspace && <p role="status" className="px-2 py-2 text-xs text-muted-foreground">正在保存工作空间…</p>}
            {recoverable.length > 0 && <section aria-label="未建档对话" className="border-b border-border px-2 py-2">
              <p className="mb-2 text-xs text-muted-foreground">之前的聊天已保存，可恢复后继续。</p>
              {recoverable.map(session => <div key={session.sessionId} className="mb-2 text-xs">
                <p>{session.title} · {new Date(session.createdAt).toLocaleString()} · {session.messageCount} 条消息</p>
                {(session.line ? [session.line] : ["personal", "product"] as Line[]).map(line => <button key={line} type="button" disabled={creatingWorkspace || !!switchingId || !!pendingSwitch}
                  className="mr-2 mt-1 rounded border border-border px-2 py-1 hover:bg-muted/60"
                  onClick={() => void newProfile(line, session.sessionId)}>
                  {session.line ? "恢复并继续" : line === "personal" ? "恢复为起号空间" : "恢复为产品空间"}
                </button>)}
              </div>)}
            </section>}
            {profilesLoaded && archivedLoaded && !demoExists && (demoArchived
              ? <button disabled={!!switchingId || creatingWorkspace || !!pendingSwitch} onClick={() => void restoreArchived(SHANHAI_DEMO_ID)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/60"><RotateCcw className="size-3.5" />还原山海咖啡演示空间</button>
              : <button disabled={creatingDemo || !!switchingId || creatingWorkspace || !!pendingSwitch} onClick={() => void addDemo()} className="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-muted/60"><Plus className="size-3.5 shrink-0" />{creatingDemo ? "正在准备…" : "添加山海咖啡演示空间"}</button>)}
            {demoMessage && <p role="status" className="px-2 py-2 text-xs text-muted-foreground">{demoMessage}</p>}
            <button
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/60"
              disabled={creatingWorkspace || !!switchingId || !!pendingSwitch} onClick={() => void newProfile("product")}
            >
              <Plus className="size-3.5" /> 新建产品档案
            </button>
            <button
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/60"
              disabled={creatingWorkspace || !!switchingId || !!pendingSwitch} onClick={() => void newProfile("personal")}
            >
              <Plus className="size-3.5" /> 新建起号档案
            </button>
            <button
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/60"
              disabled={!!switchingId || creatingWorkspace || !!pendingSwitch}
              onClick={openArchive}
            >
              <Archive className="size-3.5" /> 回收站 / 已归档
            </button>
          </div>
        </div>
      )}

      {pendingSwitch && confirmKind === "draft" && draftSnapshot && (
        <SwitchArchiveModal
          draft={draftSnapshot}
          busy={!!switchingId}
          error={workspaceError}
          targetProfileName={
            profiles.find((p) => p.id === pendingSwitch)?.name ?? "目标档案"
          }
          onKeepAndSwitch={() => void keepAndSwitch()}
          onDiscardAndSwitch={() => void discardAndSwitch()}
          onCancel={closeDraftPrompt}
        />
      )}

      {pendingSwitch && confirmKind === "generating" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-[360px] rounded-lg border border-border bg-card p-4 shadow-xl">
            <div className="text-sm font-semibold">切换档案前确认</div>
            <p className="mt-2 text-sm text-muted-foreground">
              当前正在生成内容,切换档案会取消本次生成。是否继续切换?
            </p>
            {workspaceError && <p role="alert" className="mt-2 text-sm text-destructive">{workspaceError}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <Button size="sm" variant="outline" disabled={!!switchingId} onClick={closeDraftPrompt}>
                取消切换
              </Button>
              <Button size="sm" variant="destructive" disabled={!!switchingId} onClick={() => void cancelAndSwitch()}>
                取消生成并切换
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 重命名弹框:每行 Pencil 触发;空名禁止保存(已有兜底显示「未命名档案」) */}
      {renamingId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-[360px] rounded-lg border border-border bg-card p-4 shadow-xl">
            <div className="text-sm font-semibold">重命名档案</div>
            <Input
              ref={renameInputRef}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveRename();
                if (e.key === "Escape") cancelRename();
              }}
              maxLength={50}
              placeholder="给档案起个名字"
              className="mt-3"
              aria-label="档案新名称"
            />
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              最多 50 字;空名不允许保存(界面会显示「未命名档案」)
            </p>
            <div className="mt-3 flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={cancelRename}>
                取消
              </Button>
              <Button size="sm" onClick={() => void saveRename()} disabled={!renameValue.trim()}>
                保存
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Native dialog escapes the sidebar containing block and provides modal focus/Escape behavior. */}
      {archiveOpen && (
        <dialog ref={archiveDialog} className="gravity-profile-trash" aria-labelledby="profile-trash-title" onCancel={()=>setArchiveOpen(false)}>
          <header className="gravity-profile-trash-header">
            <div><h2 id="profile-trash-title"><Archive aria-hidden="true"/>回收站</h2><p>已归档工作空间 · {archived.length} 个</p></div>
            <Button size="sm" variant="ghost" onClick={()=>setArchiveOpen(false)}>关闭</Button>
          </header>
          <div className="gravity-profile-trash-body">
            <div className="gravity-profile-trash-memory"><ChatMemoryPanel key={current?.id ?? "none"} label="聊天归档（长期保留）"/><p>聊天原文单独保存，可在这里查看。</p></div>
            {archived.length === 0 ? <p className="gravity-profile-trash-empty">回收站是空的。归档的工作空间会显示在这里。</p> : <ul className="gravity-profile-trash-list">
              {archived.map(p=>{
                const name=p.name?.trim() || (p.kind==='product'?'未命名产品档案':'未命名起号档案');
                const days=Math.max(0,15-Math.floor((Date.now()-p.deletedAt)/86400_000));
                return <li key={p.id}>
                  <div className="gravity-profile-trash-item-heading"><span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full',p.kind==='product'?'bg-violet-500':'bg-orange-400')}/><h3>{name}</h3><span className="gravity-profile-trash-kind">{p.kind==='product'?'产品':'起号'}</span></div>
                  <p className="gravity-profile-trash-date"><History aria-hidden="true"/><time dateTime={new Date(p.deletedAt).toISOString()}>{new Date(p.deletedAt).toLocaleString('zh-CN')}</time><span>归档</span></p>
                  <div className="gravity-profile-trash-item-footer"><span className="gravity-profile-trash-retention">{days>0?`剩余 ${days} 天可还原`:'保留期已到，将自动清理'}</span><div className="gravity-profile-trash-buttons">
                    <Button size="sm" variant="outline" onClick={()=>void restoreArchived(p.id)} aria-label={`还原 ${name}`}><RotateCcw aria-hidden="true"/>还原</Button>
                    <Button size="sm" variant="ghost" className="gravity-profile-trash-delete" onClick={()=>void purgeArchived(p.id,name)} aria-label={`永久删除 ${name}`}><Trash2 aria-hidden="true"/>永久删除</Button>
                  </div></div>
                </li>;
              })}
            </ul>}
          </div>
          <footer className="gravity-profile-trash-note">归档保留 15 天，超过期限会在下次启动时自动清理。永久删除无法恢复。</footer>
        </dialog>
      )}
    </div>
  );
}
