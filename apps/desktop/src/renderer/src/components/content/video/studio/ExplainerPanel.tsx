import VideoScriptAssistant from './VideoScriptAssistant';
import SequenceVideoPanel from "./SequenceVideoPanel";
import GenerationBudgetControl from "../../generation/GenerationBudgetControl";
import MediaProgress from "../../generation/MediaProgress";
import MediaJobHistory from "../../generation/MediaJobHistory";
import { useMediaJobs, mediaJobBusy } from "../../generation/useMediaJobs";
import type { MediaFormat } from "../../generation/MediaFormatChoice";
import { useWorkshopMemory } from "../../workspace/tasks/useWorkshopMemory";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import type { ContentVariant, PlanTask, Channel } from "@gravity/core";
import { CHANNEL_LABELS, TASK_STATUS_LABELS } from "@gravity/core";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Check, ImagePlus, Loader2, Mic, Play, Video } from "lucide-react";
import OpenInPlayer from "../../generation/OpenInPlayer";
import StudioPanel from "./StudioPanel";
import RetainedView from "@/components/layout/RetainedView";
import ChannelIcon from "@/components/layout/ChannelIcon";
import "../../generation/generation.css";
import WorkshopTaskSelect from "../../workspace/tasks/WorkshopTaskSelect";

import WorkshopTaskToolbar from "../../workspace/tasks/WorkshopTaskToolbar";

export function PresenterPanel({ onChooseCreation, onNavigate, tasks, sourceVariant, onClose, onGenerated, onUseMedia }: {
  onChooseCreation?: (channel: Channel, format: MediaFormat) => void;
  onNavigate?: (page:"calendar")=>void;
  tasks: PlanTask[]; sourceVariant?: ContentVariant; onClose: () => void;
  onUseMedia?: (paths:string[],kind:"image"|"video")=>void;
  onGenerated?: (info: { filePath: string; mimeType: string }) => void;
}) {
  const [choosingFormat, setChoosingFormat] = useState(false);
  const [channel,setChannel]=useState<Channel|"all">("all");
  const videoTasks = tasks.filter(task => task.format === "video_script");
  const available = videoTasks.filter(task=>channel==="all" || task.channel===channel);
  const [previousTaskId] = useWorkshopMemory("task:explainer");
  const [pickedTaskId, setTaskId] = useWorkshopMemory("task:video", previousTaskId);
  const taskId = available.some(task => task.id === pickedTaskId) ? pickedTaskId : available[0]?.id ?? "";
  const task = available.find(t => t.id === taskId);
  const readOnlyTask=task?.status==="published" || task?.status==="skipped" || task?.status==="generating";
  useEffect(() => {
    if (taskId && taskId !== pickedTaskId) setTaskId(taskId);
  }, [taskId, pickedTaskId, setTaskId]);
  const [script, setScript] = useState("");
  const [loadedVariantId,setLoadedVariantId]=useState('default');
  const [,rememberScript]=useWorkshopMemory(`video-draft:presenter:${taskId}:${loadedVariantId}`);
  const editScript=(value:string)=>{setScript(value);rememberScript(value);};
  const [title, setTitle] = useState("");
  const targetSeconds = 120;
  const [savedQuality, setQuality] = useWorkshopMemory(`presenter-quality:${taskId}`, "standard", ["standard", "ultra"]);
  const quality = savedQuality as "standard" | "ultra";
  const [voice, setVoice] = useState<"male" | "female">("male");
  const [presenter, setPresenter] = useState<"generic" | "self">("generic");
  const [portrait, setPortrait] = useState<{ id: string; name: string } | null>(null);
  const [cutaways, setCutaways] = useState<{ id: string; name: string }[]>([]);
  const [previewToken, setPreviewToken] = useState<string>();
  const [reviewed, setReviewed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [localBusy, setBusy] = useState(false);
  const {jobs,refresh:refreshJobs,error:queueError}=useMediaJobs();
  const remoteJob=[...jobs].reverse().find(job=>job.taskId===taskId&&job.kind==='explain'&&!!job.pages[0]?.input.presenter&&(!sourceVariant||job.variantId===sourceVariant.id));
  const busy=localBusy||mediaJobBusy(remoteJob);
  const hydratedJob=useRef('');
  const notifiedJob=useRef('');
  const [stage, setStage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ filePath: string; durationSec?: number } | null>(null);
  const [clips, setClips] = useState(false);
  useEffect(() => {
    let disposed = false;
    setScript(""); setTitle(task?.topic ?? ""); setError(null); setResult(null);
    setLoading(true);
    async function load() {
      try {
        const variant = sourceVariant ?? (task?.contentId ? (await window.gravity.content.get(task.contentId))?.variants[0] : undefined);
        if (!disposed) {
          setLoadedVariantId(variant?.id??'default');
          let saved:string|null=null;try{saved=localStorage.getItem(`gravity:workshop:video-draft:presenter:${taskId}:${variant?.id??'default'}`);}catch{}
          setScript(saved??variant?.body??'');setTitle(variant?.title??task?.topic??'');
        }
      } catch (e) { if (!disposed) setError(e instanceof Error ? e.message : "文案加载失败"); }
      finally { if (!disposed) setLoading(false); }
    }
    void load(); return () => { disposed = true; };
  }, [taskId, task?.contentId, sourceVariant?.id]);
  useEffect(() => window.gravity.video.onExplainProgress?.(p => setStage(p.stage)), []);
  useEffect(() => { setPreviewToken(undefined); setReviewed(false); setResult(null); }, [script, voice, presenter, portrait, cutaways, targetSeconds, taskId, quality]);
  useEffect(()=>{
    if(!remoteJob||loading||hydratedJob.current===remoteJob.id)return;
    const input=remoteJob.pages[0]?.input;
    if(!input)return;
    hydratedJob.current=remoteJob.id;
    let hasSavedScript=false;try{hasSavedScript=localStorage.getItem(`gravity:workshop:video-draft:presenter:${taskId}:${loadedVariantId}`)!==null;}catch{}
    if(mediaJobBusy(remoteJob)||!hasSavedScript)setScript(String(input.script??''));setTitle(String(input.title??''));
    setVoice(input.voice==='female'?'female':'male');
    const settings=input.presenter as {kind?:string;portraitId?:string;cutawayIds?:string[];quality?:string}|undefined;
    let hasSavedQuality = false;
    try { hasSavedQuality = localStorage.getItem(`gravity:workshop:presenter-quality:${taskId}`) !== null; } catch { /* Memory-only preferences remain usable. */ }
    if (mediaJobBusy(remoteJob) || !hasSavedQuality) setQuality(settings?.quality==='ultra'?'ultra':'standard');
    setPresenter(settings?.kind==='self'?'self':'generic');
    setPortrait(settings?.portraitId?{id:settings.portraitId,name:'已选肖像'}:null);
    setCutaways((settings?.cutawayIds??[]).map((id,index)=>({id,name:`案例素材 ${index+1}`})));
  },[remoteJob?.id,loading]);
  useEffect(()=>{
    if(!remoteJob||loading)return;
    const page=remoteJob.pages[0], input=page?.input;
    const settings=input?.presenter as {kind?:string;portraitId?:string;cutawayIds?:string[];quality?:string}|undefined;
    if(quality!==(settings?.quality??'standard') || script!==input?.script || voice!==input?.voice || presenter!==settings?.kind || (portrait?.id??'')!==(settings?.portraitId??'') || JSON.stringify(cutaways.map(f=>f.id))!==JSON.stringify(settings?.cutawayIds??[]))return;
    setStage(remoteJob.message??'后台生成中');
    if(page?.result?.filePath){setResult({filePath:page.result.filePath,durationSec:page.result.durationSec});setPreviewToken(page.result.previewToken);
      if(notifiedJob.current!==remoteJob.id){notifiedJob.current=remoteJob.id;onGenerated?.({filePath:page.result.filePath,mimeType:'video/mp4'});}
    }
    if(page?.state==='failed'||page?.state==='interrupted')setError(page.result?.error??'上次执行中断，请核对素材后继续');
  },[remoteJob?.id,remoteJob?.updatedAt,loading,script,voice,presenter,portrait,cutaways,quality]);
  async function pick(purpose: "portrait" | "cutaway") {
    try {
      const res = await window.gravity.video.pickPresenterMedia(purpose);
      if (!res.ok) throw new Error(res.error ?? "素材选择失败");
      if (res.files.length) purpose === "portrait" ? setPortrait(res.files[0]) : setCutaways(res.files);
    } catch (e) { setError(e instanceof Error ? e.message : "素材选择失败"); }
  }
  async function generate(preview: boolean) {
    if(readOnlyTask || !task || task.format !== "video_script")return;
    if (preview) { setPreviewToken(undefined); setReviewed(false); }
    setBusy(true); setStage("整理已有口播分段"); setError(null); setResult(null);
    try {
      if(window.gravity.mediaJobs){
        await window.gravity.mediaJobs.start({taskId,variantId:sourceVariant?.id??'default',kind:'explain',pages:[{index:0,input:{taskId,script,title,targetSeconds,voice,presenter:{quality,kind:presenter,portraitId:presenter==='self'?portrait?.id:undefined,cutawayIds:cutaways.map(f=>f.id),preview},previewToken:preview?undefined:previewToken}}]});
        await refreshJobs();return;
      }
      const res = await window.gravity.video.explain({ taskId, script, title, targetSeconds, voice,
        presenter: { quality, kind: presenter, portraitId: presenter === "self" ? portrait?.id : undefined, cutawayIds: cutaways.map(f => f.id), preview }, previewToken: preview ? undefined : previewToken });
      if (!res.ok || !res.filePath) throw new Error(res.error ?? "未获得完整成片");
      setResult({ filePath: res.filePath, durationSec: res.durationSec });
      if (preview) { setPreviewToken(res.previewToken); setReviewed(false); }
      onGenerated?.({ filePath: res.filePath, mimeType: "video/mp4" });
    } catch (e) { setError(e instanceof Error ? e.message : "视频生成失败"); }
    finally { setBusy(false); }
  }
  const selectClass = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
  return <>
    <section className="generation-workspace generation-document" aria-label="视频创作">
      <WorkshopTaskToolbar onChooseCreation={onChooseCreation} onChoosing={setChoosingFormat} tasks={videoTasks} channel={channel} onChannelChange={next=>{setChannel(next);setTaskId("");}} onCreate={onNavigate ? ()=>onNavigate("calendar") : undefined} disabled={busy} label="视频创作渠道"/>
      <div hidden={choosingFormat}>
      <div className="gravity-draft-context generation-context">
        <div>{task ? <ChannelIcon channel={task.channel} size={36}/> : <Video aria-hidden="true" className="generation-context-icon"/>}<section><strong>{title || task?.topic || "文案生成讲解视频"}</strong><p>{task ? `${CHANNEL_LABELS[task.channel]} · ${task.date} · ${TASK_STATUS_LABELS[task.status]}` : "视频创作"} · 人物讲解视频 · MP4</p></section></div>
        <div className="gravity-draft-selectors"><WorkshopTaskSelect tasks={available} value={taskId} onChange={setTaskId} label="来源任务" disabled={busy}
          hint={available.length ? "仅显示视频脚本任务；已有脚本自动载入" : "当前没有视频脚本任务，请先在任务看板创建视频脚本"} />
<Button variant="ghost" size="sm" disabled={localBusy} onClick={onClose}>关闭</Button></div>
      </div>
      {taskId && <GenerationBudgetControl key={taskId} taskId={taskId}/>}
      {queueError && <p role="alert">{queueError}</p>}
      {remoteJob && <div className="flex flex-wrap gap-2 text-sm" aria-label="后台视频状态"><span>{mediaJobBusy(remoteJob)?'后台视频制作中，可切换页面':remoteJob.state==='succeeded'?'本批视频已完成':remoteJob.message??'本批视频需处理；结果不明的请求重试可能再次计费'}</span>{!busy&&!['succeeded','cancelled'].includes(remoteJob.state)&&<Button variant="outline" disabled={readOnlyTask} onClick={()=>void window.gravity.mediaJobs.resume(remoteJob.id).then(refreshJobs).catch(e=>setError(String(e)))}>核对后重试未完成视频</Button>}{!['succeeded','cancelled'].includes(remoteJob.state)&&<Button variant="outline" onClick={()=>void window.gravity.mediaJobs.cancel(remoteJob.id).then(refreshJobs).catch(e=>setError(String(e)))}>结束后续制作，保留已完成素材</Button>}</div>}
      <MediaJobHistory jobs={jobs.filter(job=>job.taskId===taskId&&job.kind==='explain'&&!!job.pages[0]?.input.presenter&&(!sourceVariant||job.variantId===sourceVariant.id))} disabled={busy||!!readOnlyTask} onUseMedia={onUseMedia}/>
      {readOnlyTask && <p role="status" className="rounded-xl border border-border bg-muted/30 p-4 text-sm text-muted-foreground">{task?.status==="published" ? "已发布任务仅供查看，保留原发布版本。" : task?.status==="skipped" ? "该任务已跳过，请在任务看板恢复后继续创作。" : "该任务正在生成文案，请完成后继续创作。"}</p>}
      <div className="gravity-editor-workspace generation-document-workspace">
        <Card className="gravity-live-editor generation-document-editor">
          <CardHeader><div className="generation-header"><CardTitle>视频脚本与讲解文案</CardTitle><span className="text-sm text-muted-foreground">人物口播与字幕</span></div></CardHeader>
          <CardContent>
            <div className="gravity-editor-format generation-flow-toolbar">      <ol className="generation-video-flow" aria-label="视频制作流程">
        <li data-active={!previewToken} aria-current={!previewToken ? "step" : undefined}><span>准备文案与人物</span></li>
        <li data-active={!!previewToken && !reviewed} aria-current={previewToken && !reviewed ? "step" : undefined}><span>观看并确认试片</span></li>
        <li data-active={reviewed} aria-current={reviewed ? "step" : undefined}><span>生成完整视频</span></li>
      </ol></div>
            <div className="gravity-editor-writing">
              <h2 className="generation-document-title">{title || task?.topic || "写下你想讲述的内容"}</h2>
        <div className="generation-description-field"><div className="generation-prompt-heading"><label htmlFor="explainer-script">讲解文案</label><span>{script.length.toLocaleString("zh-CN")} / 12,000 字</span></div>
          <VideoScriptAssistant taskId={taskId} variantId={loadedVariantId} type="presenter" duration={targetSeconds} currentDraft={script} disabled={readOnlyTask||loading||busy} onApply={draft=>editScript(draft.script)}/>
          <Textarea id="explainer-script" className="gravity-editor-copy generation-document-copy" value={script} disabled={readOnlyTask || loading || busy} maxLength={12000} onChange={e => editScript(e.target.value)} placeholder="输入要通过视频讲述的内容，或选择已有文案的任务…" />
          <p className="text-xs text-muted-foreground">{loading ? "正在载入已有文案…" : "直接使用已有口播，省略拍摄指令和待补素材，不重复改写。每段自动拆为短镜头；实际时长由口播长度决定。"}</p></div>
        {remoteJob && <MediaProgress job={remoteJob}/>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <section className="generation-cutaways"><div className="generation-prompt-heading"><div><h3>补充画面</h3><p>用真实截图，呈现你的操作与案例。</p></div><ImagePlus aria-hidden="true" size={20}/></div>
          <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={readOnlyTask || busy} onClick={() => void pick("cutaway")}>选择操作界面与案例截图</Button>
            {!!cutaways.length && <Button variant="ghost" disabled={readOnlyTask || busy} onClick={() => setCutaways([])}>清空</Button>}</div>
          {cutaways.length ? <ul className="generation-media-list">{cutaways.map(f => <li key={f.id}><ImagePlus aria-hidden="true" size={16}/><span>{f.name}</span></li>)}</ul> : null}
          <p className="text-sm text-muted-foreground">可选，最多 8 张。按选择顺序穿插在中间口播段，开场和收尾保持人物出镜；未提供时为纯人物讲述。</p>
        </section>
        <div className="generation-clips"><Button variant="outline" disabled={readOnlyTask || busy} aria-expanded={clips} onClick={() => setClips(v => !v)}>{clips ? "收起补充画面" : "制作补充画面片段"}</Button><p>也可以单独生成短视频画面，用于后续剪辑。</p></div>
            </div>
            <footer className="gravity-editor-actions"><span role="status">{script.length.toLocaleString("zh-CN")} 字 · {busy ? stage : reviewed ? "试片已确认" : "先试片，再生成完整视频"}</span>        <div className="generation-video-actions">
          <Button variant={reviewed ? "outline" : "default"} disabled={readOnlyTask || busy || loading || !script.trim() || !taskId || (presenter === "self" && !portrait)} onClick={() => void generate(true)}><Play aria-hidden="true" className="mr-2 size-4"/>{busy ? "正在生成…" : "生成人物口播试片"}</Button>
          <Button variant={reviewed ? "default" : "outline"} disabled={readOnlyTask || busy || loading || !previewToken || !reviewed} onClick={() => void generate(false)}><Video aria-hidden="true" className="mr-2 size-4"/>生成完整人物视频</Button>
        </div>
</footer>
          </CardContent>
        </Card>
        <aside className="gravity-editor-preview-column generation-document-side">
          <Card className="gravity-live-preview generation-document-preview"><CardContent>        <section className="generation-preview" aria-label="试片与成片"><div className="generation-preview-heading"><h3>试片与成片</h3><span>{busy ? "制作中" : result ? "已生成" : "等待试片"}</span></div>
        {busy ? <div className="generation-preview-empty" role="status"><Loader2 aria-hidden="true" className="animate-spin" size={28}/><strong>{stage}</strong><p>完成后会自动加入素材库，可切换页面，返回查看进度。</p></div> : result ? <div className="generation-video-result"><div className="generation-result-symbol"><Check aria-hidden="true" size={28}/></div><p className="text-sm">视频已生成{result.durationSec ? ` · ${Math.round(result.durationSec)} 秒` : ""}，已加入素材库。</p><OpenInPlayer filePath={result.filePath} />
          {onUseMedia && !previewToken && !(remoteJob?.pages[0]?.input.presenter as {preview?:boolean}|undefined)?.preview && <Button variant="outline" onClick={()=>onUseMedia([result.filePath],"video")}>使用成片准备发布</Button>}
          {previewToken && <label className="generation-review"><input type="checkbox" checked={reviewed} disabled={readOnlyTask || busy} onChange={e => setReviewed(e.target.checked)} /><span>我已观看试片，确认实际台词、人物外貌、口型和声音效果可以用于完整视频</span></label>}
        </div> : <div className="generation-preview-empty"><Play aria-hidden="true" size={30}/><strong>先用试片确认效果</strong><p>检查台词、人物、口型和声音，再生成完整视频。</p></div>}
        </section><p className="generation-footnote">修改文案、人物、配音或案例素材后，需要重新试片。</p></CardContent></Card>
          <Card className="gravity-writing-brief generation-document-settings"><CardContent>        <section className="generation-settings" aria-label="人物与配音"><h3>人物与配音</h3>
          <label htmlFor="explainer-presenter" className="text-sm font-medium">出镜人物</label>
          <select id="explainer-presenter" className={selectClass} value={presenter} disabled={readOnlyTask || busy} onChange={e => setPresenter(e.target.value as "generic" | "self")}>
            <option value="generic">通用 AI 主持人</option><option value="self">使用自己的肖像</option>
          </select>
          {presenter === "self" ? <div className="space-y-2"><Button variant="outline" disabled={readOnlyTask || busy} onClick={() => void pick("portrait")}>{portrait ? "更换肖像" : "选择肖像照片"}</Button>
            <p className="text-xs text-muted-foreground">{portrait?.name ?? "选择清晰、正面、无遮挡的单人照片。"} 生成时照片会提交至 MiniMax，仅复用外貌，声音由人物视频模型生成，以下配音用于声音参考。</p></div>
            : <p className="text-xs text-muted-foreground">自动创建虚构的真人风格主持人，试片与完整视频复用同一张人物参考图。</p>}
          <div className="space-y-2"><label htmlFor="explainer-quality" className="text-sm">生成质量</label><select id="explainer-quality" className={selectClass} value={quality} disabled={readOnlyTask || busy} onChange={e => setQuality(e.target.value)}><option value="standard">标准</option><option value="ultra">高清</option></select><p className="text-xs text-muted-foreground">{quality === 'ultra' ? 'H3 Lite · 768P，耗时与消耗更高。' : 'H3 Lite · 480P，适合先确认人物、口型与声音。'}系统自动匹配支持人物口播的生成方案。更改质量后需重新试片。</p></div>
          <div className="space-y-2"><label htmlFor="explainer-voice" className="flex items-center gap-2 text-sm"><Mic aria-hidden="true" size={16}/>普通话声音参考</label><select id="explainer-voice" className={selectClass} value={voice} disabled={readOnlyTask || busy} onChange={e => setVoice(e.target.value as "male" | "female")}>
            <option value="male">沉稳男声</option><option value="female">清晰女声</option></select></div>
          <div className="generation-output-spec"><Video aria-hidden="true" size={16}/><span>{task?.channel === "douyin" ? "抖音竖屏" : "横屏"} · 人物口播 · 字幕 · MP4</span></div>
        </section>        <p className="generation-footnote">先生成短口播检查人物和口型效果。修改文案、人物、配音或案例素材后，需要重新试片。</p>
        <details className="generation-billing"><summary>生成用量说明</summary><p>人物生成使用 H3 按量服务（不包含在海螺视频资源包中），另计人物参考图与配音用量。试片和完整成片各计入 1 条视频额度。</p></details>
</CardContent></Card>
        </aside>
      </div>
      </div>
    </section>
    <RetainedView active={clips}><StudioPanel kind="video" tasks={task ? [task] : []} onNavigate={onNavigate} onClose={() => setClips(false)} onGenerated={onGenerated} /></RetainedView>
  </>;
}

/** Video creation starts with the intended format, not an assumed presenter. */
export default function VideoCreationPanel(props: ComponentProps<typeof PresenterPanel>) {
  const [mode, setMode] = useWorkshopMemory("video-creation-mode", "visual", ["visual", "narrated", "story", "presenter"]);
  return <div className="generation-video-workspace">
    <section className="generation-video-choice" aria-label="视频形式">
      <div className="generation-video-choice-heading"><h2>你想制作怎样的视频？</h2><p>按内容选择形式，再设置生成质量。</p></div>
      <div className="generation-video-choice-options" role="group" aria-label="选择视频形式">
        <button type="button" aria-pressed={mode === "visual"} onClick={() => setMode("visual")}><Video size={20} aria-hidden="true"/><span><strong>画面视频</strong><small>产品展示、场景演绎、动画与创意短片</small></span></button>
        <button type="button" aria-pressed={mode === "narrated"} onClick={() => setMode("narrated")}><Mic size={20} aria-hidden="true"/><span><strong>配音解说</strong><small>图文卡片与配音，无人物出镜</small></span></button>
        <button type="button" aria-pressed={mode === "story"} onClick={() => setMode("story")}><Video size={20} aria-hidden="true"/><span><strong>分镜故事</strong><small>逐镜头创作，完成后按顺序拼接</small></span></button>
        <button type="button" aria-pressed={mode === "presenter"} onClick={() => setMode("presenter")}><Mic size={20} aria-hidden="true"/><span><strong>人物口播</strong><small>主持人出镜讲述，可穿插案例画面</small></span></button>
      </div>
      <p className="generation-video-choice-note">{mode === "visual" ? "围绕主体、动作与镜头生成短片，可直接描述画面。每次制作一个片段；多镜头长片需要后续剪辑。" : mode === "narrated" ? "以解说内容为主线，自动整理图文卡片和配音，适合知识分享、流程讲解。" : mode === "story" ? "先写统一设定和各镜头画面，逐段生成并保存；检查各镜头后拼接成片。" : "先检查人物、台词、口型与声音，再生成完整人物视频。"}</p>
    </section>
    <RetainedView active={mode === "visual"}><StudioPanel {...props} kind="video" sourceVariantId={props.sourceVariant?.id}/></RetainedView>
    <RetainedView active={mode === "narrated"}><SequenceVideoPanel {...props} mode="narrated"/></RetainedView>
    <RetainedView active={mode === "story"}><SequenceVideoPanel {...props} mode="story"/></RetainedView>
    <RetainedView active={mode === "presenter"}><PresenterPanel {...props}/></RetainedView>
  </div>;
}
