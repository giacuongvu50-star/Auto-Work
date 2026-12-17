import DraftMaterialPrompt, { type DraftMaterialReply } from './DraftMaterialPrompt';
import { confirmDialog } from '@/lib/uiDialog';
import CreativeUnderstandingNotice from '../conversation/CreativeUnderstandingNotice';
import type { ContentGenerationResult } from '@gravity/core';
import TaskReferences, { type TaskReferencesHandle } from '../../video/reference/TaskReferences';
import MediaFormatChoice, { type MediaFormat } from "../../generation/MediaFormatChoice";
import { isTaskMedia, requiresTaskMedia } from "@gravity/core";
import { useWorkshopMemory } from "../tasks/useWorkshopMemory";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Asset, Channel, GeneratedContent, Plan, PlanTask } from "@gravity/core";
import { CHANNEL_LABELS, TASK_STATUS_LABELS, supportsMediaFormatChoice } from "@gravity/core";
import { ArrowRight, FolderOpen, Heading2, ListOrdered, Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import ChannelIcon from "@/components/layout/ChannelIcon";
import WorkshopTaskSelect from "../tasks/WorkshopTaskSelect";
import ContentDocument from "@/components/content/workspace/drafts/ContentDocument";
import { focusArticleSlot, useArticleImages } from "@/components/publish/useArticleImages";
import type { ZhihuImages } from "@/components/publish/ZhihuArticle";
import type { MaterialImageRequest } from "../../images/MaterialImageCreation";
import DraftHeadingDialog from "./DraftHeadingDialog";
import { insertHeading, insertNumberedItem, type EditorRange } from "./draftFormatting";

export default function WorkshopDraft({ independent = false, textModelMissing = false, onUnsavedChange, onBusyChange, memoryKey, contents, tasks, onSaved, onNavigate, onOpenTask, onCreateMaterialImage, onCreateTaskMedia, taskRequest, formatRequest }: {
  independent?: boolean;
  textModelMissing?: boolean;
  onUnsavedChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  memoryKey?: string;
  formatRequest?: { channel: Channel; format: MediaFormat; nonce: number } | null;
  taskRequest?: {taskId:string;nonce:number} | null;
  onCreateTaskMedia?: (task: PlanTask, kind: "image" | "video") => void;
  contents: GeneratedContent[];
  tasks: PlanTask[];
  onSaved: () => Promise<void>;
  onNavigate: (page: "review" | "calendar") => void;
  onOpenTask?: (taskId: string) => void;
  onCreateMaterialImage?: (request: MaterialImageRequest) => void;
}) {
  const [independentIntent,setIndependentIntent]=useState('');
  const [intentDirty,setIntentDirty]=useState(false);
  const [channel, setChannel] = useState<Channel | "all">("all");
  const [creationFormat, setCreationFormat] = useState<MediaFormat | "">("");
  const needsFormat = supportsMediaFormatChoice(channel) && !creationFormat;
  const filtered = tasks.filter(task => channel === "all" || task.channel === channel);
  const [selectedTaskId, setSelectedTaskId] = useWorkshopMemory(memoryKey ? `task:draft:${memoryKey}` : "task:draft");
  const task = filtered.find(item => item.id === selectedTaskId) ?? filtered[0];
  const selected = contents.find(content => content.id === task?.contentId && content.taskId === task?.id);
  const editable = task?.status === "review";
  useEffect(() => {
    if (task && task.id !== selectedTaskId) setSelectedTaskId(task.id);
  }, [task?.id, selectedTaskId, setSelectedTaskId]);
  const [variantMemory, rememberVariant] = useWorkshopMemory(`variant:draft:${task?.id ?? ""}`, "0");
  const variantIndex = Math.max(0, Number.parseInt(variantMemory, 10) || 0);
  const setVariantIndex = (index: number) => rememberVariant(String(index));
  const activeIndex = Math.min(variantIndex, Math.max(0, (selected?.variants.length ?? 1) - 1));
  const variant = selected?.variants[activeIndex];
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const draftKey = JSON.stringify([selected?.id, variant?.id]);
  const [bodyOrigin, setBodyOrigin] = useState("");
  const bodyEditor = useRef<HTMLTextAreaElement>(null);
  const selection = useRef<EditorRange | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const [headingInput, setHeadingInput] = useState<{ range: EditorRange; value: string } | null>(null);
  useLayoutEffect(() => {
    if (pendingCaret.current === null || headingInput || !bodyEditor.current) return;
    const caret = pendingCaret.current; pendingCaret.current = null;
    bodyEditor.current.focus(); bodyEditor.current.setSelectionRange(caret, caret);
  }, [body, headingInput]);
  const [articleImages, setArticleImages] = useArticleImages(variant ? { ...variant, body: bodyOrigin === draftKey ? body : variant.body } : undefined);
  const currentImages = useRef(articleImages);
  currentImages.current = articleImages;
  const origin = JSON.stringify([selected?.id, variant?.id, body]);
  const currentOrigin = useRef(origin);
  currentOrigin.current = origin;
  const [tagsText, setTagsText] = useState("");
  const hashtags = tagsText.split(/\s+/).map(tag => tag.replace(/^#+/, "")).filter(Boolean);
  const [coverAssetId, setCoverAssetId] = useState<string | undefined>();
  const [assetIds, setAssetIds] = useState<string[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [assetStatus, setAssetStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const referencesHandle=useRef<TaskReferencesHandle>(null);
  const [understood,setUnderstood]=useState<{taskId:string;result:ContentGenerationResult}>();
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!editable || busy) setHeadingInput(null); }, [editable, busy]);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  function editorRange() { return selection.current ?? { start: body.length, end: body.length }; }
  function commitInsertion(next: { body: string; caret: number }, feedback: string) {
    pendingCaret.current = next.caret; selection.current = { start: next.caret, end: next.caret };
    setBody(next.body); setMessage(feedback);
  }
  function openHeading() {
    if (!editable || busy) return;
    const range = editorRange();
    const selectedText = body.slice(range.start, range.end).trim();
    setHeadingInput({ range, value: selectedText.includes("\n") ? "" : selectedText.replace(/^#+\s*/, "").slice(0, 120) });
  }
  function addListItem() {
    if (!editable || busy) return;
    const next = insertNumberedItem(body, editorRange());
    commitInsertion(next, `已插入第 ${next.number} 项列表，请填写内容。`);
  }
  function attachImages(images: ZhihuImages) {
    setArticleImages(images);
    setAssetIds(ids => Array.from(new Set([...ids, ...images.flatMap(image => image ? [image.id] : [])])));
    setMessage("图片已补入正文，保存草稿后可用于审核和发布。");
  }
  function createImage(index: number, label: string) {
    if (!editable || !task || !variant || !onCreateMaterialImage) return;
    onCreateMaterialImage({ task, variant: { ...variant, title, body, hashtags }, label, onReturn: asset => {
      if (currentOrigin.current !== origin) throw new Error("来源文案或素材位置已变更，请返回文案重新选择素材链接。");
      const images = [...currentImages.current]; images[index] = asset; attachImages(images); focusArticleSlot(index);
    } });
  }
  function createCover() {
    if (!editable || !task || !variant || !onCreateMaterialImage) return;
    onCreateMaterialImage({ task, variant: { ...variant, title, body, hashtags }, label: "封面", purpose: "cover", onReturn: asset => {
      if (currentOrigin.current !== origin) throw new Error("来源文案已变更，请重新选择封面构思。");
      setCoverAssetId(asset.id); setAssetIds(ids => Array.from(new Set([...ids, asset.id])));
      setMessage("封面已补入预览，保存草稿后可用于审核和发布。");
    }});
  }
  useEffect(() => {
    setCoverAssetId(variant?.coverAssetId);
    setTitle(variant?.title ?? ""); setBody(variant?.body ?? "");
    setBodyOrigin(draftKey);
    setTagsText((variant?.hashtags ?? []).join(" ")); setAssetIds(selected?.usedAssetIds ?? []);
    setMessage(null); setConflict(false);
    selection.current = null; pendingCaret.current = null; setHeadingInput(null);
  }, [selected?.id, variant?.id]);

  const imageIds = Array.from({ length: articleImages.length }, (_, index) => articleImages[index]?.id ?? null);
  const imagesChanged = articleImages.some(Boolean) && JSON.stringify(imageIds) !== JSON.stringify(variant?.materialImages?.assetIds ?? []);
  const changed = editable && !!selected && !!variant && (coverAssetId !== variant.coverAssetId || imagesChanged || title !== variant.title || body !== variant.body || JSON.stringify(hashtags) !== JSON.stringify(variant.hashtags) || JSON.stringify(assetIds) !== JSON.stringify(selected.usedAssetIds));
  useEffect(()=>{onUnsavedChange?.(changed||intentDirty);},[changed,intentDirty,onUnsavedChange]);
  useEffect(()=>{onBusyChange?.(busy);},[busy,onBusyChange]);
  async function save(): Promise<boolean> {
    if (!editable || !selected || !variant || busy) return false;
    if (!title.trim()) { setMessage("请先填写标题。"); return false; }
    setBusy(true); setMessage(null);
    try {
      const fresh = independent ? {tasks:await window.gravity.creations.tasks()} : await window.gravity.plan.get() as { plan: Plan; tasks: PlanTask[] } | null;
      const latestTask = fresh?.tasks.find(item => item.id === selected.taskId);
      if (latestTask?.contentId !== selected.id || latestTask.status !== "review") {
        setMessage("这条内容的状态已变化，请刷新后再编辑。"); await onSaved(); return false;
      }
      const latest = ((await window.gravity.content.list()) as GeneratedContent[]).find(item => item.id === selected.id);
      const latestVariant = latest?.variants.find(item => item.id === variant.id);
      if (!latest || !latestVariant || JSON.stringify(latestVariant) !== JSON.stringify(variant) || JSON.stringify(latest.usedAssetIds) !== JSON.stringify(selected.usedAssetIds)) {
        setConflict(true); setMessage("内容已在其他位置更新。可复制当前修改后，载入最新版本。"); return false;
      }
      if (task && requiresTaskMedia(task.channel)) {
        const available = await window.gravity.assets.list() as Asset[];
        const ids = [...assetIds, ...(coverAssetId ? [coverAssetId] : []), ...imageIds.filter((id): id is string => !!id)];
        if (ids.some(id => !available.some(asset => asset.id === id && isTaskMedia(asset, task.id, task.channel)))) throw new Error("关联素材中包含非当前任务生成的内容，请取消这些素材后保存。");
      }
      const edited = { ...latestVariant, title: title.trim(), body, hashtags };
      if (coverAssetId) edited.coverAssetId = coverAssetId; else delete edited.coverAssetId;
      if (articleImages.some(Boolean)) edited.materialImages = { body, assetIds: imageIds };
      else if (edited.materialImages?.body !== body) delete edited.materialImages;
      delete edited.complianceGuidance;
      await window.gravity.content.update(selected.id, { expectedRevision: latest.revision, variants: latest.variants.map(item => item.id === edited.id ? edited : item), usedAssetIds: assetIds });
      setTitle(title.trim()); await onSaved();
      setMessage("草稿已保存。发布前请到审核中心确认。"); return true;
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); return false; }
    finally { setBusy(false); }
  }
  async function reloadLatest() {
    if (!selected || busy || !(await confirmDialog("载入最新版本会替换当前未保存的修改，是否继续？"))) return;
    setBusy(true);
    try {
      const latest = ((await window.gravity.content.list()) as GeneratedContent[]).find(item => item.id === selected.id);
      if (!latest?.variants.length) { setMessage("这条草稿已不可用，请重新进入内容工坊。"); return; }
      const index = Math.max(0, latest.variants.findIndex(item => item.id === variant?.id));
      const next = latest.variants[index];
      await onSaved(); setVariantIndex(index); setTitle(next.title); setBody(next.body);
      setCoverAssetId(next.coverAssetId); setTagsText(next.hashtags.join(" ")); setAssetIds(latest.usedAssetIds);
      setConflict(false); setMessage("已载入最新版本。");
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  async function leaveEditor(action: () => void) {
    if (busy) return;
    if (changed && !await save()) return;
    try { if (intentDirty) await referencesHandle.current?.saveIntent(); }
    catch (error) { setMessage(error instanceof Error ? error.message : '想法尚未保存，请重试。'); return; }
    action();
  }
  const handledRequest = useRef<object | null>(null);
  const handledFormat = useRef<object | null>(null);
  useEffect(() => {
    if (!formatRequest || handledFormat.current === formatRequest || busy) return;
    handledFormat.current = formatRequest;
    void leaveEditor(() => { setChannel(formatRequest.channel); setCreationFormat(formatRequest.format); setSelectedTaskId(""); });
  }, [formatRequest, busy]);
  useEffect(() => {
    if(!taskRequest || handledRequest.current === taskRequest || busy || !tasks.some(item => item.id === taskRequest.taskId)) return;
    handledRequest.current = taskRequest;
    void leaveEditor(() => {setChannel("all");setSelectedTaskId(taskRequest.taskId);});
  }, [taskRequest, tasks, busy]);
  const selectableAssets = assets.filter(asset => !task || !requiresTaskMedia(task.channel) || isTaskMedia(asset, task.id, task.channel));
  async function loadAssets() {
    setAssetStatus("loading");
    try { setAssets(await window.gravity.assets.list() as Asset[]); setAssetStatus("ready"); }
    catch { setAssetStatus("error"); }
  }
  const materialScope = JSON.stringify([task?.id,task?.contentId,task?.topic,creationFormat,independentIntent]);
  const [pendingMaterial,setPendingMaterial] = useState<{scope:string;question:string;instruction?:string}>();
  const material = pendingMaterial?.scope === materialScope ? pendingMaterial : undefined;
  async function generate(reply?: DraftMaterialReply) {
    if (!task || busy || !["todo", "review"].includes(task.status) || independent&&!independentIntent.trim()) return;
    setBusy(true); setMessage(null);setUnderstood(undefined);
    const requestedTaskId=task.id;
    try {
      await referencesHandle.current?.saveIntent();
      const format = requiresTaskMedia(task.channel) ? creationFormat || undefined : undefined;
      const result = reply ? await window.gravity.content.generate(task.id,format,undefined,reply) : await window.gravity.content.generate(task.id,format);
      if (result.materialQuestion) { setPendingMaterial({scope:materialScope,question:result.materialQuestion}); return; }
      if (result.ok || result.nextAction) setPendingMaterial(undefined);
      setUnderstood({taskId:requestedTaskId,result});
      if(result.nextAction)return;
      if (!result.ok) throw new Error(result.error || "生成失败，请重试");
      await onSaved();
    } catch (error) { setMessage(error instanceof Error ? error.message : "生成失败，请重试"); }
    finally { setBusy(false); }
  }
  async function changeStatus(status: "todo" | "review") {
    if (!task || busy) return;
    setBusy(true); setMessage(null);
    try {
      const fresh = independent ? {tasks:await window.gravity.creations.tasks()} : await window.gravity.plan.get() as { tasks: PlanTask[] } | null;
      const latest = fresh?.tasks.find(item => item.id === task.id);
      if (latest?.status !== task.status || latest.contentId !== task.contentId) throw new Error("任务状态已变化，请刷新后重试");
      await window.gravity.plan.updateTaskStatus(task.id, status);
      await onSaved();
    } catch (error) { setMessage(error instanceof Error ? error.message : "操作失败，请重试"); }
    finally { setBusy(false); }
  }
  const channels = Array.from(new Set(tasks.map(task => task.channel)));

  return <section className="space-y-4">
    {headingInput && <DraftHeadingDialog initialValue={headingInput.value} onClose={() => setHeadingInput(null)} onInsert={heading => { commitInsertion(insertHeading(body, headingInput.range, heading), `已插入小标题：${heading.trim()}`); setHeadingInput(null); }} />}
    <div className="gravity-draft-toolbar" hidden={independent}>
      <Segmented ariaLabel="草稿渠道" value={channel} onChange={next => void leaveEditor(() => { setChannel(next); setCreationFormat(""); setSelectedTaskId(""); })} options={[{key:"all",label:"全部渠道",count:tasks.length},...channels.map(c=>({key:c,label:CHANNEL_LABELS[c],icon:<ChannelIcon channel={c} size={24}/>,count:tasks.filter(d=>d.channel===c).length}))]}/>
      <Button variant="outline" onClick={() => void leaveEditor(() => onNavigate("calendar"))}>新建创作任务 <ArrowRight size={16}/></Button>
    </div>
    {channel !== "all" && supportsMediaFormatChoice(channel) && <MediaFormatChoice channel={channel} value={creationFormat} onChange={next => void leaveEditor(() => setCreationFormat(next))} disabled={busy} />}
    {!needsFormat && <>
    {task && creationFormat && selected && selected.format !== creationFormat && <div className="flex items-center justify-between gap-3"><p className="text-sm text-muted-foreground">当前保存的是{selected.format === "video_script" ? "视频脚本" : "图文"}，选择新的形式不会直接改写原稿。</p><Button disabled={busy || !["todo", "review"].includes(task.status)} onClick={() => void generate()}>生成{creationFormat === "note" ? "图文方案" : "视频脚本"}</Button></div>}
    <div className="gravity-draft-context"><div>{task && <ChannelIcon channel={task.channel} size={36}/>}<section><strong>{task?.topic ?? "暂无创作任务"}</strong><p>{task ? independent ? "填写想法、添加参考资料，然后生成和编辑作品" : `${CHANNEL_LABELS[task.channel]} · ${task.date} · ${TASK_STATUS_LABELS[task.status]}` : "在任务看板创建任务后，即可在这里选择"}</p></section></div><div className="gravity-draft-selectors"><WorkshopTaskSelect tasks={filtered} value={task?.id ?? ""} label="来源任务" ariaLabel="选择创作任务" disabled={busy} hint="与任务看板同步，包含全部状态的任务" onChange={taskId => void leaveEditor(() => setSelectedTaskId(taskId))}/>{selected && selected.variants.length > 1 && <label><span>内容方案</span><select aria-label="选择内容方案" value={activeIndex} disabled={busy} onChange={event => {const index=Number(event.target.value);void leaveEditor(()=>setVariantIndex(index));}}>{selected.variants.map((item,index)=><option key={item.id} value={index}>方案 {index+1} · {item.title}</option>)}</select></label>}</div></div>
    {task && onOpenTask && <Button size="sm" variant="outline" disabled={busy} onClick={() => void leaveEditor(() => onOpenTask(task.id))}>管理这条任务 · 换题或删除</Button>}
    {task && <TaskReferences ref={referencesHandle} task={task} disabled={busy} onDirtyChange={setIntentDirty} onIntentChange={setIndependentIntent}/>}
    {task && material && <DraftMaterialPrompt key={materialScope+material.question} question={material.question} busy={busy} onContinue={reply=>void generate(reply)}/>}
    {task&&understood?.taskId===task.id&&<CreativeUnderstandingNotice result={understood.result} hasDraft={!!selected} onReplica={window.gravity.replica&&task.format==='video_script'?()=>void referencesHandle.current?.openReplica().catch(e=>setMessage(e instanceof Error?e.message:'无法打开参考拆解')):undefined}/>}
    {task && !editable && !(independent&&task.status==='todo') && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-4"><p className="text-sm text-muted-foreground">{task.status === "published" ? "已发布内容仅供查看，保留原发布版本。后续操作可前往任务看板。" : task.status === "skipped" ? "该任务已跳过，可查看已有文案；恢复任务后继续创作。" : task.status === "ready" ? "该内容已审核通过。修改前需退回待审核，修改完成后重新审核。" : task.status === "generating" ? "正在生成文案，完成后刷新即可打开。" : variant ? "已有文案，可打开查看或进入编辑。" : "该任务尚未生成文案，可以直接开始生成。"}</p><div className="flex gap-2">
      {task.status === "skipped" && <Button disabled={busy} onClick={() => void changeStatus("todo")}>恢复任务</Button>}
      {(task.status === "ready" || task.status === "todo") && variant && <Button disabled={busy} onClick={() => void changeStatus("review")}>{task.status === "ready" ? "退回待审核并编辑" : "编辑已有文案"}</Button>}
      <Button variant="outline" disabled={busy} onClick={() => void onSaved()}>刷新任务</Button>
      {!independent && <Button variant="outline" disabled={busy} onClick={() => onNavigate("calendar")}>前往任务看板</Button>}
    </div></div>}
    {!selected || !variant ? <Card className="border-dashed"><CardContent className="flex flex-wrap items-center justify-between gap-4 pt-5"><div><strong>{task ? independent ? "准备创作" : "当前任务暂无可打开的文案" : "准备下一次创作"}</strong><p className="mt-2 text-sm text-muted-foreground">{task?.contentId ? "关联文案暂不可用，请刷新任务或到任务看板核对。" : task ? independent ? "按上方填写的想法和参考资料生成，完成后可继续修改。" : task.goal || "根据任务主题、目标与已有素材生成文案。" : "先在任务看板创建任务。"}</p>{message && <p role="status">{message}</p>}</div>{task && !material && !task.contentId && ["todo", "review"].includes(task.status) && <Button disabled={busy||textModelMissing||independent&&!independentIntent.trim()} title={textModelMissing ? "先在模型设置中配置文本模型" : undefined} onClick={() => void generate()}>{busy ? "正在生成并检查内容…" : independent && task.format === "video_script" ? "生成视频脚本" : "生成文案"}</Button>}</CardContent></Card> : <>
      {task && requiresTaskMedia(task.channel) && onCreateTaskMedia && !["published", "skipped", "generating"].includes(task.status) && <div className="flex items-center gap-3"><Button variant="outline" disabled={busy} onClick={() => void leaveEditor(() => onCreateTaskMedia(task, selected.format === "video_script" ? "video" : "image"))}>{selected.format === "video_script" ? "制作视频" : "制作配图"}</Button><p className="text-sm text-muted-foreground">生成结果会保存在当前作品中。</p></div>}
      <div className="gravity-editor-workspace grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card className="gravity-live-editor"><CardHeader><div className="flex items-center justify-between"><CardTitle>{selected.format === "video_script" ? "视频脚本与配文" : "图文正文"}</CardTitle><span className="text-xs text-muted-foreground">{CHANNEL_LABELS[selected.channel]} · 方案 {activeIndex + 1}</span></div></CardHeader><CardContent>
          <div className="gravity-editor-format"><button type="button" className="gravity-draft-format-button" aria-label="插入小标题" onMouseDown={event => event.preventDefault()} onClick={openHeading} disabled={busy || !editable}><Heading2 aria-hidden="true" size={17}/><span>小标题</span></button><button type="button" className="gravity-draft-format-button" aria-label="插入有序列表项" onMouseDown={event => event.preventDefault()} onClick={addListItem} disabled={busy || !editable}><ListOrdered aria-hidden="true" size={17}/><span>列表</span></button><span>{assetIds.length} 项素材已关联</span></div>
          <div className="gravity-editor-writing"><Input aria-label="作品标题" className="gravity-editor-title" value={title} readOnly={!editable} disabled={busy} onChange={event => setTitle(event.target.value)}/><Textarea ref={bodyEditor} aria-label="作品正文" className="gravity-editor-copy" value={body} readOnly={!editable} disabled={busy} onSelect={event => { selection.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd }; }} onChange={event => { selection.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd }; setBody(event.target.value); }}/>
            <label className="gravity-tag-editor"><span>内容标签</span><Input aria-label="内容标签，用空格分隔" value={tagsText} readOnly={!editable} disabled={busy} placeholder="用空格分隔标签" onChange={event => setTagsText(event.target.value)}/></label>
            <details className="gravity-draft-assets" onToggle={event => {if(event.currentTarget.open && assetStatus === "idle") void loadAssets();}}><summary><FolderOpen size={18}/><div><strong>关联素材</strong><small>{assetIds.length} 项已选择 · 点击管理封面与素材</small></div></summary><div className="gravity-draft-asset-options">{task && requiresTaskMedia(task.channel) && <><p>仅可选择当前任务生成的素材。</p>{assetIds.length > 0 && <Button variant="ghost" disabled={busy || !editable} onClick={() => {setAssetIds([]);setCoverAssetId(undefined);setArticleImages([]);}}>清除已关联素材</Button>}</>}{assetStatus === "loading" && <p>正在读取素材…</p>}{assetStatus === "error" && <button onClick={()=>void loadAssets()}>素材读取失败，点击重试</button>}{assetStatus === "ready" && !selectableAssets.length && <p>暂无可选素材，请先为当前任务生成素材。</p>}{selectableAssets.map(asset=><label key={asset.id}><input type="checkbox" checked={assetIds.includes(asset.id)} disabled={busy || !editable} onChange={event => setAssetIds(ids => event.target.checked ? [...ids,asset.id] : ids.filter(id=>id!==asset.id))}/><span>{asset.title}<small>{asset.type}</small></span></label>)}</div></details>
          </div>
          <footer className="gravity-editor-actions"><span role="status">{body.length} 字 · {message || (!editable ? "只读查看" : changed ? "尚未保存修改" : "已保存")}</span><div>{conflict && <Button variant="outline" disabled={busy} onClick={() => void reloadLatest()}>载入最新版本</Button>}{editable && <><Button variant="outline" onClick={() => void save()} disabled={busy || !title.trim()}>{busy ? <Loader2 className="size-4 animate-spin"/> : <Save className="size-4"/>}保存草稿</Button>{!independent && <Button onClick={() => void leaveEditor(() => onNavigate("review"))} disabled={busy}>前往审核 <ArrowRight className="size-4"/></Button>}</>}</div></footer>
        </CardContent></Card>
        <aside className="gravity-editor-preview-column"><Card className="gravity-live-preview"><CardHeader><CardTitle>平台内容预览</CardTitle><p className="text-sm text-muted-foreground">{CHANNEL_LABELS[selected.channel]} · {editable ? "当前编辑内容" : "已保存内容"}</p></CardHeader><CardContent><ContentDocument compact channel={selected.channel} variant={{...variant,title,body,hashtags,coverAssetId}} onCreateCover={editable && onCreateMaterialImage ? createCover : undefined} assetIds={assetIds} articleImages={articleImages} onArticleImagesChange={editable ? attachImages : undefined} onCreateImage={editable && onCreateMaterialImage ? createImage : undefined}/></CardContent></Card><Card className="gravity-writing-brief"><CardContent><h3>这条内容的表达重点</h3><dl><div><dt>选题</dt><dd>{task?.topic ?? title}</dd></div><div><dt>目标</dt><dd>{task?.goal || "尚未设置创作目标"}</dd></div><div><dt>角度</dt><dd>{task?.angle || "围绕已有材料展开表达"}</dd></div></dl></CardContent></Card></aside>
      </div>
    </>}
    </>}
  </section>;
}
