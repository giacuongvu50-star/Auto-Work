import {isStyle,noteSlides,planNote,noteHtml,type NotePlan} from './notePlan';
import {renderCardDocument} from '../../media/images/imageCardRender';
import {assertNoGeneratedText} from '../../media/images/imageTextInspection';
import {assertUsableGeneratedImage} from '../../media/images/imageQuality';
import {createMiniMaxImageReviewer,visualReviewNotice} from '../../imageProviders/minimaxReview';
import {matchWebsiteReferences} from './websiteMatching';
import { syncDialogue } from './canvasLipSync';
import { performanceInputs } from './canvasPerformance';
import { canvasH3References } from './canvasH3References';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { app } from 'electron';
import {
  buildCanvasDirectorPrompt,
  buildComplianceReport,
  buildGraphFromDirectorPlan,
  buildPhotoCarouselGraphFromPlan,
  collectOrderedVideoClips,
  computeDownstreamNodeIds,
  computeExecutionLayers,
  createImageProvider,
  createVersionId,
  createVideoProvider,
  DEFAULT_CANVAS_RUN_STATE,
  fallbackDirectorPlan,
  getActiveNodeVersion,
  getNodeImageUrl,
  getNodeVideoUrl,
  resolveUpstreamInputs,
  type Asset,
  type CanvasDetail,
  type CanvasNodeData,
  type CanvasNodeRecord,
  type CanvasReelTransition,
  type CanvasRunState,
  type CanvasSubtitleStyle,
  type CanvasWorkflowMode,
  type DirectorPlan,
  type GeneratedContent,
  type ImageAspectRatio,
  type ImageModelId,
  resolveVideoModel,
  isH3Model,
} from '@gravity/core';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { emitToRenderer } from '../../events';
import { createMiniMaxImageProvider } from '../../imageProviders/minimax';
import { currentProvider, hasRealProvider } from '../../llmProvider';
import { generateReviewedImage } from '../../media/images/generateReviewedImage';
import { recordUsage } from '../../media/images/imageSettings';
import { getMiniMaxAccess } from '../../media/providers/minimaxAccess';
import { synthesizeNarration } from '../../media/video/explainerSpeech';
import { recordVideoUsage } from '../../media/video/videoSettings';
import {
  addAsset,
  createIndependentCreation,
  getActiveProfileId,
  listAssets,
  listProfiles,
  getPlanTask,
  saveContent,
  setTaskStatus,
} from '../../repo';
import { createRealVideoProvider } from '../../videoProviders';
import {
  extractCanvasFilmstrip,
  extractCanvasVideoFrame,
  renderCanvasReelMp4,
  renderPlaceholderImagePng,
  renderPlaceholderVideoMp4,
  renderSilentAudioMp3,
  type CanvasReelClipSpec,
} from './canvasReel';
import { listCanvasesRepo, createCanvasRepo, getCanvasRepo, updateCanvasRepo } from './canvasRepo';
import { formatCanvasMediaError } from './canvasErrorFormat';

export type CanvasEventPayload =
  | { type: 'run-state'; canvasId: string; runState: CanvasRunState }
  | { type: 'node-updated'; canvasId: string; nodeId: string; data: CanvasNodeData }
  | { type: 'reel-progress'; canvasId: string; percent: number; stage: string }
  | {
      type: 'reel-exported';
      canvasId: string;
      filePath: string;
      posterPath: string | null;
      durationSeconds: number;
      clipCount: number;
      finalNodeId: string | null;
      assetId: string;
    };

const activeRuns = new Map<string, AbortController>();
const activeReelExports = new Map<string, AbortController>();
const canvasLocks = new Map<string, Promise<void>>();

export function cancelCanvasReelExportAction(canvasId: string): { canceled: boolean } {
  const ctrl = activeReelExports.get(canvasId);
  if (!ctrl) return { canceled: false };
  ctrl.abort();
  activeReelExports.delete(canvasId);
  return { canceled: true };
}

function emitCanvasEvent(event: CanvasEventPayload): void {
  try {
    emitToRenderer('canvas:event', event);
  } catch {
    // 测试环境无 BrowserWindow 时忽略
  }
}

async function withCanvasLock<T>(canvasId: string, fn: () => Promise<T>): Promise<T> {
  const prev = canvasLocks.get(canvasId) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((r) => {
    release = r;
  });
  canvasLocks.set(canvasId, prev.then(() => next));
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

async function canvasMediaDir(profileId: string, canvasId: string): Promise<string> {
  const root = join(app.getPath('userData'), 'assets', profileId || 'default', 'canvas', canvasId);
  await mkdir(root, { recursive: true });
  return root;
}

async function fileToDataUrl(filePath: string): Promise<string | undefined> {
  try {
    if (filePath.startsWith('data:')) return filePath;
    const bytes = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();
    const mime =
      ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.webp'
          ? 'image/webp'
          : 'image/png';
    return `data:${mime};base64,${bytes.toString('base64')}`;
  } catch {
    return undefined;
  }
}

function normalizeImageAspect(ratio?: string): ImageAspectRatio {
  if (ratio === '1:1' || ratio === '3:4' || ratio === '4:3' || ratio === '16:9' || ratio === '9:16') return ratio;
  return '9:16';
}

function normalizeVideoRatio(ratio?: string): '16:9' | '9:16' {
  return ratio === '16:9' ? '16:9' : '9:16';
}



function normalizeImageModel(model?: string): ImageModelId {
  if (model === 'image-01' || model === 'image-01-live') return model;
  return 'image-01';
}

async function mutateNode(
  canvasId: string,
  nodeId: string,
  mutator: (node: CanvasNodeRecord) => void
): Promise<CanvasNodeData | null> {
  return withCanvasLock(canvasId, async () => {
    const canvas = await getCanvasRepo(canvasId);
    if (!canvas) return null;
    const nodes = structuredClone(canvas.nodes);
    const target = nodes.find((n) => n.id === nodeId);
    if (!target) return null;
    mutator(target);
    await updateCanvasRepo(canvasId, { nodes });
    emitCanvasEvent({ type: 'node-updated', canvasId, nodeId, data: target.data });
    return target.data;
  });
}

async function persistRunState(canvasId: string, state: CanvasRunState): Promise<void> {
  await withCanvasLock(canvasId, async () => {
    await updateCanvasRepo(canvasId, { runState: state });
  }).catch(() => {});
  emitCanvasEvent({ type: 'run-state', canvasId, runState: state });
}

/** 读画布时自动修复因应用重启而卡死的 running 节点态 */
export async function healStaleCanvasState(canvas: CanvasDetail): Promise<CanvasDetail> {
  if (activeRuns.has(canvas.id)) return canvas;
  let changed = false;
  const nodes = structuredClone(canvas.nodes);
  for (const node of nodes) {
    if (node.data?.task?.status === 'running' || node.data?.task?.status === 'queued') {
      node.data.task = {
        status: 'failed',
        error: '应用重启导致节点执行中断，可右键「从此节点向下游重跑」恢复',
      };
      changed = true;
    }
  }
  let runState = canvas.runState;
  if (runState?.status === 'running') {
    runState = {
      ...runState,
      status: 'idle',
      label: '上次执行因应用重启中断，已自动恢复状态',
      finishedAt: Date.now(),
    };
    changed = true;
  }
  if (!changed) return canvas;
  return updateCanvasRepo(canvas.id, { nodes, runState });
}

/** 使用 Gravity 自身 LLM (DeepSeek V4) 规划节点画布方案，未配置或超时自动降级兜底 */
export async function draftCanvasDirectorPlan(input: {
  brief: string;
  style?: string;
  shotCount?: number;
  profileContext?: string;
}): Promise<DirectorPlan> {
  const brief = input.brief.trim();
  const style = input.style?.trim() || '写实电影感';
  const shotCount = Math.min(8, Math.max(1, input.shotCount ?? 3));
  if (!brief) throw new Error('创意描述不能为空');

  if (!hasRealProvider()) {
    return fallbackDirectorPlan(brief, style, shotCount);
  }

  try {
    const llm = currentProvider();
    const { system, user } = buildCanvasDirectorPrompt({
      brief,
      style,
      shotCount,
      profileContext: input.profileContext,
    });
    const raw = await Promise.race([
      llm.complete({
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        tier: 'flash',
        temperature: 0.4,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('导演规划超时')), 25000)
      ),
    ]);
    const text = raw.content;
    const jsonText = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(jsonText) as Partial<DirectorPlan>;
    if (Array.isArray(parsed.shots) && parsed.shots.length > 0) {
      const fb = fallbackDirectorPlan(brief, style, shotCount);
      return {
        title: String(parsed.title || fb.title).slice(0, 24),
        characters:
          Array.isArray(parsed.characters) && parsed.characters.length > 0
            ? parsed.characters.slice(0, 3).map((c) => ({
                name: String(c.name || '主角'),
                prompt: String(c.prompt || brief),
              }))
            : fb.characters,
        scenes:
          Array.isArray(parsed.scenes) && parsed.scenes.length > 0
            ? parsed.scenes.slice(0, 2).map((s) => ({
                name: String(s.name || '主场景'),
                prompt: String(s.prompt || brief),
              }))
            : fb.scenes,
        shots: parsed.shots.slice(0, shotCount).map((sh, i) => ({
          title: String(sh.title || `镜 ${i + 1}`),
          duration_seconds:
            typeof sh.duration_seconds === 'number' && sh.duration_seconds >= 2
              ? Math.min(15, Math.round(sh.duration_seconds))
              : 5,
          image_prompt: String(sh.image_prompt || brief),
          video_prompt: String(sh.video_prompt || brief),
          cast: Array.isArray(sh.cast) ? sh.cast.filter(s => typeof s === 'string').slice(0, 3) : undefined,
          speaker: typeof sh.speaker === 'string' ? sh.speaker.trim().slice(0, 32) : undefined,
          voiceover: typeof sh.voiceover === 'boolean' ? sh.voiceover : undefined,
          dialogue: sh.dialogue ? String(sh.dialogue) : null,
        })),
        source: 'llm',
      };
    }
  } catch {
    // 静默回退结构化兜底方案
  }

  return fallbackDirectorPlan(brief, style, shotCount);
}

type NoteContext={plan:NotePlan;ids:string[];assets:Asset[];owner:string};
async function prepareNote(canvas:CanvasDetail,refresh=false):Promise<NoteContext|undefined>{
 const slides=noteSlides(canvas);
 if(!canvas.taskId||!slides.length||slides.some(n=>n.data.params?.aspect_ratio&&n.data.params.aspect_ratio!=='3:4'))return;
 const task=await getPlanTask(canvas.taskId);
 if(task?.channel!=='xiaohongshu'||task.format!=='note')return;
 const owner=getActiveProfileId();
 if(!owner||owner!==canvas.profileId||(task.profileId&&task.profileId!==owner))throw Error('任务工作空间已切换');
 const assets=(await listAssets('real')).filter(a=>a.profileId===owner&&!a.deletedAt&&a.id.startsWith('web_')&&a.tags.includes('官网素材'));
 const profile=(await listProfiles()).find(p=>p.id===owner);
 const brand=profile?.kind==='product'?profile.name.trim().slice(0,18):'';
 const intro=assets.find(a=>a.title==='官网产品介绍')?.body||'';
 const plan=await planNote(task,slides,intro,async prompt=>{
   if(!hasRealProvider())throw Error('请先配置文字模型，再生成小红书图文');
   const result=await Promise.race([currentProvider().complete({messages:[{role:'user',content:prompt}],tier:'flash',temperature:0.3}),new Promise<never>((_,reject)=>setTimeout(()=>reject(Error('图文策划超时，请重试')),60000))]);
   return result.content;
 },refresh,brand);
 return {plan,ids:slides.map(n=>n.id),assets,owner};
}

async function composeNote(ctx:NoteContext,canvas:CanvasDetail,node:CanvasNodeRecord,signal:AbortSignal){
 const index=ctx.ids.indexOf(node.id),page=ctx.plan.pages[index];
 const sources=new Set(canvas.edges.filter(e=>e.target===node.id&&e.targetHandle==='ref_images').map(e=>e.source));
 const direct=canvas.nodes.filter(n=>sources.has(n.id));
 for(const style of direct.filter(isStyle))for(const e of canvas.edges)if(e.target===style.id)sources.add(e.source);
 const linked=canvas.nodes.filter(n=>sources.has(n.id)&&n.data.websiteReference).map(n=>{
   const asset=ctx.assets.find(a=>a.id===n.data.ref_id);
   if(!asset?.filePath)throw Error('官网原图已失效，请重新关联');
   return asset;
 });
 const mark=(a:Asset)=>/标志|品牌图标|logo/i.test(a.title);
 const logo=linked.find(mark)??(linked.length&&!node.data.websiteMode?ctx.assets.find(mark):undefined);
 const screen=linked.find(a=>!mark(a)&&!/二维码|客服/.test(a.title));
 const safe=async(a:Asset)=>{
   const file=await checkedAssetPath(join(app.getPath('userData'),'assets',ctx.owner),a.filePath!,'media');
   const url=await fileToDataUrl(file);
   if(!url)throw Error('读取官网素材失败，请重新采集');
   return url;
 };
 const badge=logo?await safe(logo):'';
 let art:string,checks:string,model:string;
 if(screen){
   art=await safe(screen);model='官网原图';checks='官网原图已解码';
 }else{
   const access=getMiniMaxAccess();
   if(!access)throw Error('请先配置 MiniMax 图片服务');
   const modelId=normalizeImageModel(node.data.params?.model);
   model=modelId;
   const prompt='仅画一幅横向生活场景插画。暖白纸张质感，深青与橘色，主体居中，画面四周留白。'+page.scene+'。画面绝对无文字、数字、品牌、标识、界面、排版、海报、分栏、水印或人物肖像。';
   const review=createMiniMaxImageReviewer(access);
   try{
   const generated=await generateReviewedImage(createMiniMaxImageProvider(access),{modelId,prompt,aspectRatio:'4:3'},async bytes=>{
     assertUsableGeneratedImage(bytes);
     await assertNoGeneratedText(bytes,false);
   },async(bytes,mime,brief)=>{
     const verdict=await review(bytes,mime,brief);
     if(verdict.defects.some(d=>d.category==='relevance'))throw Error('配图偏离主题，请检查场景描述后重试');
     return verdict;
   },undefined,undefined,async()=>{if(signal.aborted||getActiveProfileId()!==ctx.owner)throw Error('已停止');recordUsage(modelId)});
   art='data:'+generated.mimeType+';base64,'+Buffer.from(generated.buffer).toString('base64');
   const warning=visualReviewNotice(generated.visualReview);
   checks=warning?'需复核 · '+warning:'配图已完成视觉检查';
   }catch(error){
     if(signal.aborted||!badge)throw error;
     const reason=formatCanvasMediaError(error,'image');
     if(!/主题|文字|检查|网络|超时|解析|画面|空白|读取|限流/.test(reason))throw error;
     art='';model='品牌文字卡';checks='需复核 · 改用品牌文字卡 · '+reason;
   }
 }
 if(signal.aborted||getActiveProfileId()!==ctx.owner)throw Error('已停止');
 const buffer=await renderCardDocument(noteHtml(ctx.plan,index,art,badge,!!screen),1080,1440,true);
 assertUsableGeneratedImage(buffer);
 return {buffer,mimeType:'image/png',checks:checks+' · 版面已检查，请核对文案',model,attempts:1};
}

async function executeImageNode(
  canvasId: string,
  nodeId: string,
  signal: AbortSignal,
  context?:NoteContext
): Promise<boolean> {
  const canvas = await getCanvasRepo(canvasId);
  if (!canvas || signal.aborted) return false;
  const node = canvas.nodes.find((n) => n.id === nodeId);
  if (!node) return false;

  const upstream = resolveUpstreamInputs(nodeId, canvas.nodes, canvas.edges);
  const params = node.data?.params ?? {};
  const rawPrompt = [...upstream.prompts, (params.prompt ?? '').trim()]
    .filter(Boolean)
    .join('，')
    .trim();

  if (!rawPrompt) {
    await mutateNode(canvasId, nodeId, (n) => {
      n.data.task = { status: 'failed', error: '缺少画面提示词' };
    });
    return false;
  }

  const prompt =
    node.type === 'SequenceGridNode'
      ? `2x2四宫格电影级连续分镜表，4格展示连续推进的画面，严格保持角色面部服装与场景光照一致，格子间细黑边分隔，无文字水印：${rawPrompt}`
      : rawPrompt;

  const modelId = normalizeImageModel(params.model);
  const aspectRatio = normalizeImageAspect(params.aspect_ratio);

  await mutateNode(canvasId, nodeId, (n) => {
    n.data.task = {
      status: 'running',
      label: 'Gravity 生图与质量复检中…',
      started_at: new Date().toISOString(),
    };
  });

  try {
    const access = getMiniMaxAccess();
    const provider = access ? createMiniMaxImageProvider(access) : createImageProvider('mock');
    const note=context?.ids.includes(nodeId)?context:undefined;
    const primaryRef = !note&&upstream.imageUrls[0] ? await fileToDataUrl(upstream.imageUrls[0]) : undefined;

    const generated = note ? await composeNote(note,canvas,node,signal) : await generateReviewedImage(
      provider,
      {
        prompt,
        modelId,
        aspectRatio,
        referenceImageDataUrl: primaryRef,
      },
      async () => {
        // 纯视觉画布节点允许跳过 OCR 严格阻断，保留模型质量复检通道
      }
    );

    if (signal.aborted || (note&&note.owner!==getActiveProfileId())) return false;

    const activeProfileId = await getActiveProfileId();
    const profileId = activeProfileId || canvas.profileId || 'default';
    const dir = await canvasMediaDir(profileId, canvasId);
    const ext = access && generated.mimeType.includes('jpeg') ? 'jpg' : 'png';
    const filename = `img_${nodeId.slice(-10)}_${Date.now()}.${ext}`;
    const filePath = join(dir, filename);
    if (access||note) {
      await writeFile(filePath, generated.buffer);
      try {
        if(!note)recordUsage(modelId);
      } catch {
        // 非关键记账不阻断主流程
      }
    } else {
      const renderedMock = await renderPlaceholderImagePng(
        filePath,
        aspectRatio,
        node.data?.snapshot?.name || '分镜画面',
        prompt,
        dir
      );
      if (!renderedMock) {
        await writeFile(filePath, generated.buffer);
      }
    }

    const assetId = `asset_${randomUUID().slice(0, 12)}`;
    const asset: Asset = {
      id: assetId,
      profileId: activeProfileId ?? null,
      kind: 'generated',
      type: 'image',
      title: node.data?.snapshot?.name || '画布生成画面',
      filePath,
      tags: ['canvas', `canvas:${canvasId}`, ...(access||note ? [] : ['placeholder'])],
      taskId: canvas.taskId ?? undefined,
      createdAt: Date.now(),
    };
    await addAsset(asset, { shared: !activeProfileId });

    const ver = {
      id: createVersionId(),
      url: filePath,
      asset_id: assetId,
      thumbnail_url: filePath,
      model: 'checks' in generated ? generated.model : access ? modelId : 'mock-placeholder',
      ...(note && 'checks' in generated ? {notePlan:note.plan,notePage:note.ids.indexOf(nodeId),checks:generated.checks}:{}),
      prompt: rawPrompt,
      aspect_ratio: aspectRatio,
      created_at: new Date().toISOString(),
    };

    await mutateNode(canvasId, nodeId, (n) => {
      const versions = [...(n.data.versions ?? []), ver];
      n.data.versions = versions;
      n.data.active_version_id = ver.id;
      n.data.snapshot = {
        ...n.data.snapshot,
        media_url: filePath,
        thumbnail_url: filePath,
        consistency_score: undefined,
        consistency_note: ver.checks,
      };
      n.data.task = { status: 'completed', progress: 100 };
    });
    return true;
  } catch (err) {
    const msg = formatCanvasMediaError(err, 'image');
    await mutateNode(canvasId, nodeId, (n) => {
      n.data.task = { status: 'failed', error: msg };
    });
    return false;
  }
}

async function executeVideoNode(
  canvasId: string,
  nodeId: string,
  signal: AbortSignal
): Promise<boolean> {
  const canvas = await getCanvasRepo(canvasId);
  if (!canvas || signal.aborted) return false;
  const node = canvas.nodes.find((n) => n.id === nodeId);
  if (!node) return false;

  const upstream = resolveUpstreamInputs(nodeId, canvas.nodes, canvas.edges);
  const params = node.data?.params ?? {};
  let prompt = [...upstream.prompts, (params.prompt ?? '').trim()].filter(Boolean).join('，').trim();

  if (!prompt) {
    await mutateNode(canvasId, nodeId, (n) => {
      n.data.task = { status: 'failed', error: '缺少视频提示词' };
    });
    return false;
  }

  const modelId = resolveVideoModel(params.model);
  const ratio = normalizeVideoRatio(params.aspect_ratio);
  let duration =
    typeof params.duration_seconds === 'number' && params.duration_seconds >= 4
      ? Math.min(15, Math.round(params.duration_seconds))
      : 6;

  await mutateNode(canvasId, nodeId, (n) => {
    n.data.task = {
      status: 'running',
      label: 'Gravity 提交视频生成中…',
      model: modelId,
      prompt,
      duration,
      started_at: new Date().toISOString(),
    };
  });

  try {
    const access = getMiniMaxAccess();
    let refSources = [upstream.firstFrameUrl, ...upstream.imageUrls].filter(
      (u): u is string => Boolean(u)
    );
    let voicePath: string | undefined;
    let isOff = false;
    let referenceAudioUrl: string | undefined;
    if (access && isH3Model(modelId)) {
      const owner = (await getActiveProfileId()) || canvas.profileId || 'default';
      const performance = await performanceInputs(canvas, nodeId, prompt, refSources, duration,
        join(app.getPath('userData'), 'assets', owner), canvasId);
      ({ prompt, duration, referenceAudioUrl, voicePath, isOff, refs: refSources } = performance);
      await mutateNode(canvasId, nodeId, n => {
        n.data.task = { ...n.data.task, status: 'running', prompt, duration };
      });
    }
    const provider = access
      ? createRealVideoProvider(modelId, access, { referenceAudioUrl })
      : createVideoProvider('mock');
    const refDataUrls = isH3Model(modelId) ? await canvasH3References(refSources) : [];
    if (!isH3Model(modelId)) {
      for (const src of refSources.slice(0, 3)) {
        const dataUrl = await fileToDataUrl(src);
        if (dataUrl) refDataUrls.push(dataUrl);
      }
    }

    if (signal.aborted) return false;
    const result = await provider.generate({
      prompt,
      modelId,
      ratio,
      duration,
      referenceImageDataUrls: refDataUrls.length > 0 ? refDataUrls : undefined,
      onProgress: (p) => {
        if (signal.aborted) return;
        const sec = Math.max(1, Math.round(p.elapsedMs / 1000));
        void mutateNode(canvasId, nodeId, (n) => {
          n.data.task = {
            ...n.data.task,
            status: 'running',
            label: `${p.status === 'queued' ? '排队中' : '视频生成中'} · 已等 ${sec}s`,
          };
        });
      },
    });

    if (signal.aborted) return false;

    const activeProfileId = await getActiveProfileId();
    const profileId = activeProfileId || canvas.profileId || 'default';
    const dir = await canvasMediaDir(profileId, canvasId);
    const ts = Date.now();
    const filename = `vid_${nodeId.slice(-10)}_${ts}.mp4`;
    let filePath = join(dir, filename);
    let lipSync;
    if (access) {
      await writeFile(filePath, result.buffer);
      if (voicePath) {
        const aligned = join(dir, 'sync_' + filename);
        lipSync = await syncDialogue(filePath, voicePath, aligned, duration, signal).catch(() => undefined);
        if (signal.aborted) return false;
        if (lipSync) filePath = aligned;
      }
      try {
        recordVideoUsage(modelId);
      } catch {
        // 非关键记账不阻断
      }
    } else {
      await renderPlaceholderVideoMp4(
        filePath,
        Math.min(duration, 3),
        ratio,
        upstream.firstFrameUrl || upstream.imageUrls[0] || null,
        dir
      );
    }

    // 自动抽取首帧（卡片封面预览）和尾帧（供下一镜连贯接续）
    const framesDir = join(dir, 'frames');
    const posterPath =
      (await extractCanvasVideoFrame(filePath, framesDir, `first_${nodeId.slice(-10)}_${ts}.jpg`, 'first')) ||
      upstream.firstFrameUrl ||
      null;
    const tailPath =
      (await extractCanvasVideoFrame(filePath, framesDir, `tail_${nodeId.slice(-10)}_${ts}.jpg`, 'last')) ||
      posterPath;

    const assetId = `asset_${randomUUID().slice(0, 12)}`;
    await addAsset(
      {
        id: assetId,
        profileId: activeProfileId ?? null,
        kind: 'generated',
        type: 'video',
        title: node.data?.snapshot?.name || '画布生成视频',
        filePath,
        tags: ['canvas', `canvas:${canvasId}`, ...(access ? [] : ['placeholder'])],
        taskId: canvas.taskId ?? undefined,
        createdAt: Date.now(),
      },
      { shared: !activeProfileId }
    ).catch(() => {});

    const ver = {
      id: createVersionId(),
      url: filePath,
      asset_id: assetId,
      thumbnail_url: posterPath,
      last_frame_url: tailPath,
      audioGuided: Boolean(referenceAudioUrl) || isOff,
      lipSyncAttempted: Boolean(voicePath),
      lipSync,
      model: access ? modelId : 'mock-placeholder',
      prompt,
      duration: lipSync ? duration : result.durationSec || duration,
      created_at: new Date().toISOString(),
    };

    await mutateNode(canvasId, nodeId, (n) => {
      const versions = [...(n.data.versions ?? []), ver];
      n.data.versions = versions;
      n.data.active_version_id = ver.id;
      n.data.snapshot = {
        ...n.data.snapshot,
        media_url: filePath,
        thumbnail_url: posterPath,
        first_frame_url: posterPath,
        last_frame_url: tailPath,
        duration: ver.duration,
        model: ver.model,
      };
      n.data.task = {
        status: 'completed',
        operation_id: result.taskId,
        progress: 100,
      };
    });
    return true;
  } catch (err) {
    const msg = formatCanvasMediaError(err, 'video');
    await mutateNode(canvasId, nodeId, (n) => {
      n.data.task = { status: 'failed', error: msg };
    });
    return false;
  }
}

export async function exportCanvasReelAction(
  canvasId: string,
  opts: {
    clipPaths?: string[];
    clips?: CanvasReelClipSpec[];
    audioPaths?: string[];
    aspectRatio?: string;
    transition?: CanvasReelTransition;
    transitionDuration?: number;
    burnSubtitles?: boolean;
    subtitleStyle?: CanvasSubtitleStyle;
    bgmVolume?: number;
    bgmDucking?: boolean;
    targetFinalNodeId?: string;
  } = {}
): Promise<{
  filePath: string;
  posterPath: string | null;
  durationSeconds: number;
  clipCount: number;
  aspectRatio: string;
  finalNodeId: string | null;
  assetId: string;
}> {
  const canvas = await getCanvasRepo(canvasId);
  if (!canvas) throw new Error('画布不存在');

  const orderedClips = collectOrderedVideoClips(canvas.nodes, undefined, canvas.edges);
  const clipSpecs: CanvasReelClipSpec[] =
    opts.clips && opts.clips.length > 0
      ? opts.clips
      : opts.clipPaths && opts.clipPaths.length > 0
        ? opts.clipPaths.map((p) => {
            const matched = orderedClips.find((c) => c.videoUrl === p);
            return {
              path: p,
              trimStart: matched?.trimStart,
              trimEnd: matched?.trimEnd,
              subtitle: matched?.subtitle,
              audioPath: matched?.audioUrl,
            };
          })
        : orderedClips.map((c) => ({
            path: c.videoUrl,
            trimStart: c.trimStart,
            trimEnd: c.trimEnd,
            subtitle: c.subtitle,
            audioPath: c.audioUrl,
          }));

  if (clipSpecs.length === 0) {
    throw new Error('画布中暂无可合并的视频镜头');
  }

  const activeProfileId = await getActiveProfileId();
  const profileId = activeProfileId || canvas.profileId || 'default';
  const dir = await canvasMediaDir(profileId, canvasId);
  const filename = `reel_${canvasId.slice(0, 8)}_${Date.now()}.mp4`;

  const prevExport = activeReelExports.get(canvasId);
  if (prevExport) prevExport.abort();
  const exportCtrl = new AbortController();
  activeReelExports.set(canvasId, exportCtrl);

  let rendered;
  try {
    rendered = await renderCanvasReelMp4({
      clips: clipSpecs.map(clip => ({
        ...clip,
        muteGeneratedVoice: canvas.nodes.some(n => {
          const version = getActiveNodeVersion(n);
          return version?.audioGuided && version.url === clip.path;
        }),
      })),
      audioPaths: opts.audioPaths,
      outputDir: dir,
      outputFilename: filename,
      aspectRatio: opts.aspectRatio || 'auto',
      transition: opts.transition ?? 'none',
      transitionDuration: opts.transitionDuration,
      burnSubtitles: opts.burnSubtitles,
      subtitleStyle: opts.subtitleStyle,
      bgmVolume: opts.bgmVolume,
      bgmDucking: opts.bgmDucking,
      signal: exportCtrl.signal,
      onProgress: ({ percent, stage }) => {
        emitCanvasEvent({ type: 'reel-progress', canvasId, percent, stage });
      },
    });
  } finally {
    if (activeReelExports.get(canvasId) === exportCtrl) {
      activeReelExports.delete(canvasId);
    }
  }

  const assetId = `asset_${randomUUID().slice(0, 12)}`;
  await addAsset(
    {
      id: assetId,
      profileId: activeProfileId ?? null,
      kind: 'generated',
      type: 'video',
      title: opts.clips && opts.clips.length > 0 ? `${canvas.name} · 精剪成片` : `${canvas.name} · 最终成片`,
      filePath: rendered.filePath,
      tags: [
        'canvas',
        'canvas-final-cut',
        `canvas:${canvasId}`,
        ...(rendered.posterPath ? [`poster:${rendered.posterPath}`] : []),
      ],
      taskId: canvas.taskId ?? undefined,
      createdAt: Date.now(),
    },
    { shared: !activeProfileId }
  ).catch(() => {});

  const ver = {
    id: createVersionId(),
    url: rendered.filePath,
    asset_id: assetId,
    thumbnail_url: rendered.posterPath,
    duration: rendered.durationSeconds,
    aspect_ratio: rendered.aspectRatio,
    created_at: new Date().toISOString(),
  };

  let finalNodeId: string | null = null;
  await withCanvasLock(canvasId, async () => {
    const fresh = await getCanvasRepo(canvasId);
    if (!fresh) return;
    const nodes = structuredClone(fresh.nodes);
    const edges = structuredClone(fresh.edges);
    let finalNode =
      (opts.targetFinalNodeId ? nodes.find((n) => n.id === opts.targetFinalNodeId) : null) ??
      nodes.find((n) => n.type === 'FinalCutNode') ??
      null;

    if (!finalNode) {
      const vidNodes = nodes.filter(
        (n) => (n.type === 'VideoGenNode' || n.type === 'VideoCard') && getNodeVideoUrl(n)
      );
      const maxX = vidNodes.reduce((acc, n) => Math.max(acc, n.position.x), 880);
      const avgY =
        vidNodes.length > 0
          ? vidNodes.reduce((acc, n) => acc + n.position.y, 0) / vidNodes.length
          : 120;
      finalNode = {
        id: `node_final_cut_${Date.now().toString(36)}`,
        type: 'FinalCutNode',
        position: { x: Math.round(maxX + 440), y: Math.round(avgY) },
        data: {
          snapshot: { name: `${fresh.name} · 最终成片` },
          params: { aspect_ratio: rendered.aspectRatio },
          versions: [],
        },
      };
      nodes.push(finalNode);
      for (const vn of vidNodes) {
        edges.push({
          id: `e_${vn.id}_${finalNode.id}`,
          source: vn.id,
          target: finalNode.id,
          sourceHandle: 'video',
          targetHandle: 'clips',
          type: 'default',
          style: { stroke: '#10b981', strokeWidth: 2 },
          data: { portType: 'video', role: 'reference' },
        });
      }
    }

    finalNodeId = finalNode.id;
    finalNode.data.versions = [...(finalNode.data.versions ?? []), ver];
    finalNode.data.active_version_id = ver.id;
    finalNode.data.snapshot = {
      ...finalNode.data.snapshot,
      media_url: rendered.filePath,
      thumbnail_url: rendered.posterPath,
      duration: rendered.durationSeconds,
      clip_count: rendered.clipCount,
      aspect_ratio: rendered.aspectRatio,
    };
    finalNode.data.task = { status: 'completed', progress: 100 };

    await updateCanvasRepo(canvasId, { nodes, edges, finalAssetId: assetId });
    emitCanvasEvent({
      type: 'node-updated',
      canvasId,
      nodeId: finalNode.id,
      data: finalNode.data,
    });
  });

  emitCanvasEvent({
    type: 'reel-exported',
    canvasId,
    filePath: rendered.filePath,
    posterPath: rendered.posterPath,
    durationSeconds: rendered.durationSeconds,
    clipCount: rendered.clipCount,
    finalNodeId,
    assetId,
  });

  return {
    ...rendered,
    finalNodeId,
    assetId,
  };
}

async function executeFinalCutNode(
  canvasId: string,
  nodeId: string,
  signal: AbortSignal
): Promise<boolean> {
  const canvas = await getCanvasRepo(canvasId);
  if (!canvas || signal.aborted) return false;
  const node = canvas.nodes.find((n) => n.id === nodeId);
  if (!node) return false;

  const upstream = resolveUpstreamInputs(nodeId, canvas.nodes, canvas.edges);
  await mutateNode(canvasId, nodeId, (n) => {
    n.data.task = {
      status: 'running',
      label: 'FFmpeg 合并最终成片中…',
      progress: 40,
      started_at: new Date().toISOString(),
    };
  });

  try {
    const params = node.data?.params ?? {};
    const inputs = new Set(canvas.edges.filter(edge => edge.target === nodeId).map(edge => edge.source));
    const missing = canvas.nodes.filter(n => inputs.has(n.id) &&
      (n.type === 'VideoGenNode' || n.type === 'VideoCard') && !getNodeVideoUrl(n));
    if (missing.length) throw Error('还有 ' + missing.length + ' 段视频未完成，请补齐后再合成');
    await exportCanvasReelAction(canvasId, {
      clipPaths: upstream.videoUrls,
      audioPaths: upstream.audioUrls,
      aspectRatio: params.aspect_ratio || 'auto',
      transition: params.transition ?? 'none',
      transitionDuration: params.transition_duration,
      burnSubtitles: params.burn_subtitles !== false,
      targetFinalNodeId: nodeId,
    });
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '成片合并失败';
    await mutateNode(canvasId, nodeId, (n) => {
      n.data.task = { status: 'failed', error: msg.slice(0, 220) };
    });
    return false;
  }
}

async function executeAudioNode(canvasId: string, nodeId: string): Promise<boolean> {
  const canvas = await getCanvasRepo(canvasId);
  if (!canvas) return false;
  const node = canvas.nodes.find((n) => n.id === nodeId);
  if (!node) return false;

  const upstream = resolveUpstreamInputs(nodeId, canvas.nodes, canvas.edges);
  const rawText = [node.data?.text?.trim(), ...upstream.prompts]
    .filter(Boolean)
    .join('。')
    .trim();

  if (!rawText) {
    if (node.data?.snapshot?.media_url) {
      await mutateNode(canvasId, nodeId, (n) => {
        n.data.task = { status: 'completed', label: '已就绪（本地音频）', progress: 100 };
      });
      return true;
    }
    await mutateNode(canvasId, nodeId, (n) => {
      n.data.task = { status: 'failed', error: '请先输入配音台词或导入本地音频' };
    });
    return false;
  }

  const voice = node.data?.params?.voice === 'male' ? 'male' : 'female';
  await mutateNode(canvasId, nodeId, (n) => {
    n.data.task = {
      status: 'running',
      label: `Gravity 合成${voice === 'male' ? '男声' : '女声'}配音中…`,
      started_at: new Date().toISOString(),
    };
  });

  try {
    const profileId = (await getActiveProfileId()) || canvas.profileId || 'default';
    const dir = await canvasMediaDir(profileId, canvasId);
    const filename = `tts_${randomUUID()}.mp3`;
    const filePath = join(dir, filename);

    const access = getMiniMaxAccess();
    let duration = Math.max(1.5, Math.min(20, Math.round((rawText.length / 4.2) * 10) / 10));
    let modelName = 'speech-2.6-turbo';

    if (access) {
      const speech = await synthesizeNarration(access, rawText.slice(0, 360), voice);
      await writeFile(filePath, speech.audio);
      duration = Math.round(speech.duration * 100) / 100;
    } else {
      modelName = 'mock-tts';
      await renderSilentAudioMp3(filePath, duration, dir);
    }

    const ver = {
      id: createVersionId(),
      url: filePath,
      model: modelName,
      prompt: rawText,
      duration,
      created_at: new Date().toISOString(),
    };

    await mutateNode(canvasId, nodeId, (n) => {
      const versions = [...(n.data.versions ?? []), ver];
      n.data.versions = versions;
      n.data.active_version_id = ver.id;
      n.data.snapshot = {
        ...n.data.snapshot,
        media_url: filePath,
        duration,
        model: modelName,
      };
      n.data.task = {
        status: 'completed',
        label: access ? `配音完成（${duration}s）` : `占位音轨已就绪（${duration}s）`,
        progress: 100,
      };
    });
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '配音合成失败';
    await mutateNode(canvasId, nodeId, (n) => {
      n.data.task = { status: 'failed', error: msg.slice(0, 220) };
    });
    return false;
  }
}

export async function extractCanvasClipFilmstripAction(
  canvasId: string,
  videoPath: string,
  count = 5
): Promise<{ frames: Array<{ time: number; path: string }>; duration: number }> {
  const profileId = (await getActiveProfileId()) || 'default';
  const root = join(app.getPath('userData'), 'assets', profileId);
  const safePath = await checkedAssetPath(root, videoPath, 'media');
  const cacheDir = join(root, 'canvas', canvasId);
  return extractCanvasFilmstrip(safePath, cacheDir, count);
}

/** 成片轻剪辑弹窗内单镜一键合成口播配音，并持久化回写到对应视频节点 */
export async function synthesizeCanvasClipTtsAction(
  canvasId: string,
  input: { nodeId: string; text: string; voice?: 'male' | 'female' }
): Promise<{ filePath: string; duration: number; voice: 'male' | 'female' }> {
  const cleaned = (input.text || '').trim();
  if (!cleaned) {
    throw new Error('请先为该镜头填写字幕或口播文案');
  }

  const canvas = await getCanvasRepo(canvasId);
  if (!canvas) throw new Error('画布不存在');

  const voice: 'male' | 'female' = input.voice === 'male' ? 'male' : 'female';
  const profileId = (await getActiveProfileId()) || canvas.profileId || 'default';
  const dir = await canvasMediaDir(profileId, canvasId);
  const filename = `tts_clip_${randomUUID()}.mp3`;
  const filePath = join(dir, filename);

  const access = getMiniMaxAccess();
  let duration = Math.max(1.5, Math.min(20, Math.round((cleaned.length / 4.2) * 10) / 10));
  if (access) {
    const speech = await synthesizeNarration(access, cleaned.slice(0, 360), voice);
    await writeFile(filePath, speech.audio);
    duration = Math.round(speech.duration * 100) / 100;
  } else {
    await renderSilentAudioMp3(filePath, duration, dir);
  }

  await mutateNode(canvasId, input.nodeId, (n) => {
    n.data.params = {
      ...n.data.params,
      subtitle: cleaned,
      audio_url: filePath,
      voice,
    };
  });

  return { filePath, duration, voice };
}

export function emitCanvasNodeUpdated(canvasId: string, nodeId: string, data: CanvasNodeData): void {
  emitCanvasEvent({ type: 'node-updated', canvasId, nodeId, data });
}

export async function runSingleCanvasNode(canvasId: string, nodeId: string): Promise<boolean> {
  const canvas = await getCanvasRepo(canvasId);
  if (!canvas) throw new Error('画布不存在');
  const node = canvas.nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error('节点不存在');

  const controller = new AbortController();
  if (node.type === 'VideoGenNode') return executeVideoNode(canvasId, nodeId, controller.signal);
  if (node.type === 'FinalCutNode') return executeFinalCutNode(canvasId, nodeId, controller.signal);
  if (node.type === 'AudioCard') return executeAudioNode(canvasId, nodeId);
  return executeImageNode(canvasId, nodeId, controller.signal,await prepareNote(canvas));
}

/** 异步执行整张画布或从指定节点起向下游重跑（支持按节点白名单分阶段执行） */
export async function startCanvasDagRun(
  canvasId: string,
  opts: { forceRerun?: boolean; fromNodeId?: string; onlyNodeIds?: string[] } = {}
): Promise<{ affectedNodeIds: string[]; runState: CanvasRunState }> {
  const existing = activeRuns.get(canvasId);
  if (existing && !existing.signal.aborted) {
    const cur = await getCanvasRepo(canvasId);
    return {
      affectedNodeIds: [],
      runState: cur?.runState ?? { ...DEFAULT_CANVAS_RUN_STATE, status: 'running', label: '执行中…' },
    };
  }

  const saved = await getCanvasRepo(canvasId);
  if (!saved) throw new Error('画布不存在');
  const canvas=await connectExistingWebsite(saved);

  let targetNodeIds: Set<string> | undefined = opts.fromNodeId
    ? computeDownstreamNodeIds(opts.fromNodeId, canvas.nodes, canvas.edges)
    : undefined;
  if (Array.isArray(opts.onlyNodeIds) && opts.onlyNodeIds.length > 0) {
    const allowed = new Set(opts.onlyNodeIds);
    targetNodeIds = targetNodeIds
      ? new Set(Array.from(targetNodeIds).filter((id) => allowed.has(id)))
      : allowed;
  }

  const layers = computeExecutionLayers(canvas.nodes, canvas.edges, {
    forceRerun: Boolean(opts.forceRerun || opts.fromNodeId),
    targetNodeIds,
  });
  const totalCount = layers.reduce((sum, l) => sum + l.nodeIds.length, 0);
  const affectedNodeIds = layers.flatMap((l) => l.nodeIds);

  if (totalCount === 0) {
    const doneState: CanvasRunState = {
      status: 'completed',
      currentLayer: 0,
      totalLayers: 0,
      completedCount: 0,
      failedCount: 0,
      totalCount: 0,
      label: '所有目标节点均已完成',
      startedAt: Date.now(),
      finishedAt: Date.now(),
    };
    await persistRunState(canvasId, doneState);
    return { affectedNodeIds: [], runState: doneState };
  }

  const controller = new AbortController();
  activeRuns.set(canvasId, controller);

  const initialState: CanvasRunState = {
    status: 'running',
    currentLayer: 1,
    totalLayers: layers.length,
    completedCount: 0,
    failedCount: 0,
    totalCount,
    label: layers[0].label,
    startedAt: Date.now(),
    finishedAt: null,
  };
  await persistRunState(canvasId, initialState);

  const nodeTypeMap = new Map(canvas.nodes.map((n) => [n.id, n.type]));

  void (async () => {
    let completedCount = 0;
    let failedCount = 0;
    try {
      let context:NoteContext|undefined;
      try{
        if(canvas.taskId&&noteSlides(canvas).length){
          await persistRunState(canvasId,{...initialState,label:'正在策划图文与笔记文案…'});
          context=await prepareNote(canvas,!!opts.forceRerun&& !targetNodeIds);
        }
      }catch(error){
        const message=error instanceof Error?error.message:'图文策划失败';
        if(!controller.signal.aborted){
          for(const id of affectedNodeIds)await mutateNode(canvasId,id,n=>{n.data.task={status:'failed',error:message}});
          await persistRunState(canvasId,{...initialState,status:'failed',failedCount:totalCount,label:message,finishedAt:Date.now()});
          return;
        }
      }
      for (let i = 0; i < layers.length; i += 1) {
        if (controller.signal.aborted) break;
        const layer = layers[i];
        await persistRunState(canvasId, {
          ...initialState,
          currentLayer: i + 1,
          completedCount,
          failedCount,
          label: layer.label,
        });

        const results = await Promise.all(
          layer.nodeIds.map(async (nid) => {
            const ntype = nodeTypeMap.get(nid);
            let ok = false;
            if (ntype === 'VideoGenNode') {
              ok = await executeVideoNode(canvasId, nid, controller.signal);
            } else if (ntype === 'FinalCutNode') {
              ok = await executeFinalCutNode(canvasId, nid, controller.signal);
            } else if (ntype === 'AudioCard') {
              ok = await executeAudioNode(canvasId, nid);
            } else {
              ok = await executeImageNode(canvasId, nid, controller.signal,context);
            }
            if (!controller.signal.aborted) {
              if (ok) completedCount += 1;
              else failedCount += 1;
              await persistRunState(canvasId, {
                ...initialState,
                currentLayer: i + 1,
                completedCount,
                failedCount,
                label: layer.label,
              });
            }
            return ok;
          })
        );

        const layerTypes = new Set(layer.nodeIds.map((nid) => nodeTypeMap.get(nid)));
        if (!results.some(Boolean) && !(layerTypes.size === 1 && layerTypes.has('AudioCard')) && i < layers.length - 1) {
          break;
        }
      }

      if (controller.signal.aborted) {
        await persistRunState(canvasId, {
          ...initialState,
          status: 'idle',
          completedCount,
          failedCount,
          label: '已手动停止执行',
          finishedAt: Date.now(),
        });
        return;
      }

      const finalStatus = failedCount > 0 && completedCount === 0 ? 'failed' : 'completed';
      await persistRunState(canvasId, {
        ...initialState,
        status: finalStatus,
        currentLayer: layers.length,
        completedCount,
        failedCount,
        label:
          failedCount === 0
            ? `Gravity 全自动执行完成（${completedCount}/${totalCount}）`
            : `自动执行结束：成功 ${completedCount} · 失败 ${failedCount}`,
        finishedAt: Date.now(),
      });
    } finally {
      if (activeRuns.get(canvasId) === controller) {
        activeRuns.delete(canvasId);
      }
    }
  })();

  return { affectedNodeIds, runState: initialState };
}

export async function stopCanvasDagRun(canvasId: string): Promise<CanvasRunState> {
  const controller = activeRuns.get(canvasId);
  if (controller) {
    controller.abort();
    activeRuns.delete(canvasId);
  }
  const next: CanvasRunState = {
    ...DEFAULT_CANVAS_RUN_STATE,
    status: 'idle',
    label: '已停止自动执行',
    finishedAt: Date.now(),
  };
  await persistRunState(canvasId, next);
  return next;
}

/** 一键创建画布并由 Gravity 主进程直接自生成（自动支持短视频 4 分区与多图图文 2 分区骨架） */
async function autoConnectWebsite(graph:Pick<CanvasDetail,'nodes'|'edges'>,taskId:string,profileId:string){
  if(!taskId||profileId!==getActiveProfileId())return false;
  const task=await getPlanTask(taskId);
  if(!task||(task.profileId&&task.profileId!==profileId))return false;
  const root=join(app.getPath('userData'),'assets',profileId);
  const assets=(await listAssets('real')).filter(a=>a.profileId===profileId&&a.id.startsWith('web_')&&a.tags.includes('官网素材'));
  if(!assets.length)return false;
  const verified=await Promise.all(assets.map(async a=>{
    if(a.type!=='image'||!a.filePath)return a;
    const safePath=await checkedAssetPath(root,a.filePath,'media').catch(()=>undefined);
    return {...a,filePath:safePath};
  }));
  return matchWebsiteReferences(graph,task,verified,profileId);
}

export async function connectExistingWebsite(canvas:CanvasDetail):Promise<CanvasDetail>{
  if(!canvas.taskId||canvas.isTemplate||activeRuns.has(canvas.id)||canvas.runState?.status==='running')return canvas;
  const graph=structuredClone({nodes:canvas.nodes,edges:canvas.edges});
  if(!await autoConnectWebsite(graph,canvas.taskId,canvas.profileId).catch(()=>false))return canvas;
  const current=await getCanvasRepo(canvas.id);
  if(!current||current.profileId!==getActiveProfileId())throw Error('工作空间已切换');
  if(current.updatedAt!==canvas.updatedAt||current.taskId!==canvas.taskId||activeRuns.has(canvas.id))return current;
  return updateCanvasRepo(canvas.id,graph);
}

const dispatching = new Set<string>();
export async function dispatchAndRunCanvas(input: Parameters<typeof createProduction>[0]){
  if(!input.taskId||!input.reuseTask)return createProduction(input);
  const taskId=input.taskId;
  const profileId=getActiveProfileId();
  const key=profileId+'|'+taskId;
  if(dispatching.has(key))throw Error('正在为此任务建立画布，请稍后打开');
  dispatching.add(key);
  try{
    const task=await getPlanTask(taskId);
    if(!profileId||!task||(task.profileId&&task.profileId!==profileId))throw Error('请先切换到任务所属档案');
    const current=(await listCanvasesRepo({taskId})).filter(c=>!c.isTemplate&&c.profileId===profileId&&c.taskId===taskId).sort((a,b)=>b.updatedAt-a.updatedAt)[0];
    if(current){
      const canvas=await getCanvasRepo(current.id);
      if(canvas&&canvas.profileId===profileId&&canvas.taskId===taskId)return {canvas:await connectExistingWebsite(canvas),plan:null,runState:canvas.runState??DEFAULT_CANVAS_RUN_STATE};
      throw Error('请刷新后重新打开任务');
    }
    return await createProduction(input,profileId);
  }finally{dispatching.delete(key)}
}
async function createProduction(input: {
  websiteImageId?:string;reuseTask?:boolean;
  brief: string;
  mode?: CanvasWorkflowMode;
  style?: string;
  shotCount?: number;
  aspectRatio?: string;
  continuityChain?: boolean;
  name?: string;
  taskId?: string | null;
  autoRun?: boolean;
  plan?: DirectorPlan;
},profileId?:string): Promise<{ canvas: CanvasDetail; plan: DirectorPlan; runState: CanvasRunState }> {
  const boundTask = input.taskId ? await getPlanTask(input.taskId).catch(() => null) : null;
  const resolvedMode: CanvasWorkflowMode =
    input.mode ??
    (input.aspectRatio === '3:4' || boundTask?.format === 'note' ? 'photo_carousel' : 'video');

  const plan =
    input.plan ??
    (await draftCanvasDirectorPlan({
      brief: input.brief,
      style: input.style,
      shotCount: input.shotCount ?? (resolvedMode === 'photo_carousel' ? 4 : 3),
    }));

  const graph =
    resolvedMode === 'photo_carousel'
      ? buildPhotoCarouselGraphFromPlan(plan, { x: 80, y: 110 }, {
          aspectRatio: input.aspectRatio || '3:4',
        })
      : buildGraphFromDirectorPlan(plan, { x: 80, y: 110 }, {
          aspectRatio: input.aspectRatio || '9:16',
          continuityChain: Boolean(input.continuityChain),
        });

  if(input.taskId&&boundTask&&input.websiteImageId!=='none'&&(!input.websiteImageId||input.websiteImageId==='auto')){
    const owner=profileId??getActiveProfileId();
    if(owner){
      await autoConnectWebsite(graph,input.taskId,owner).catch(()=>false);
      if(owner!==getActiveProfileId())throw Error('工作空间已切换，已取消建图');
    }
  }else if(profileId&&input.websiteImageId&&input.websiteImageId!=='none'){

    const asset=(await listAssets('real')).find(a=>a.id===input.websiteImageId&&a.profileId===profileId&&a.id.startsWith('web_')&&a.type==='image'&&a.tags.includes('官网素材'));
    if(!asset?.filePath)throw Error('官网参考图已失效，请重新选择');
    const path=await checkedAssetPath(join(app.getPath('userData'),'assets',profileId),asset.filePath,'media');
    const id='website_'+randomUUID();
    const roots=graph.nodes.filter(n=>n.type==='ImageGenNode'&&!graph.edges.some(e=>e.target===n.id&&e.targetHandle==='ref_images'));
    if(!roots.length)throw Error('当前方案没有可连接的生图节点');
    graph.nodes.push({id,type:'AssetCard',position:{x:-360,y:110},data:{websiteReference:true,ref_type:'asset',ref_id:asset.id,snapshot:{name:asset.title,media_url:path,thumbnail_url:path}}});
    for(const n of roots)graph.edges.push({id:id+'_'+n.id,source:id,target:n.id,sourceHandle:'image',targetHandle:'ref_images',data:{portType:'image',role:'reference'}});
  }
  if(input.websiteImageId&&input.websiteImageId!=='auto'){
    for(const n of graph.nodes)n.data.websiteMode='off';
  }
  if(profileId&&getActiveProfileId()!==profileId)throw Error('工作空间已切换，已取消建图');
  const canvas = await createCanvasRepo({
    name: input.name?.trim() || plan.title,
    taskId: input.taskId ?? null,
    nodes: graph.nodes,
    edges: graph.edges,
  });

  if (input.autoRun === false) {
    return { canvas, plan, runState: DEFAULT_CANVAS_RUN_STATE };
  }

  const { runState } = await startCanvasDagRun(canvas.id);
  const latest = (await getCanvasRepo(canvas.id)) ?? canvas;
  return { canvas: latest, plan, runState };
}

/** 将画布最终成片（MP4 视频或纯图套图）登记为 Gravity 内容草稿，进入审核中心与发布台账 */
export async function deliverCanvasFinalCutToReview(
  canvasId: string,
  opts: {
    title?: string;
    channel?: GeneratedContent['channel'];
    body?: string;
    hashtags?: string[];
  } = {}
): Promise<{ contentId: string; assetId: string; filePath: string }> {
  const canvas = await getCanvasRepo(canvasId);
  if (!canvas) throw new Error('画布不存在');

  const finalNode = canvas.nodes.find((n) => n.type === 'FinalCutNode');
  const finalVideoPath = finalNode ? getNodeVideoUrl(finalNode) : null;

  const IMAGE_NODE_TYPES = new Set(['ImageGenNode', 'SequenceGridNode', 'ImageCard', 'AssetCard']);
  const imageCandidates = canvas.nodes
    .filter((n) => !n.data.websiteReference && IMAGE_NODE_TYPES.has(n.type))
    .map((node) => ({ node, url: getNodeImageUrl(node) }))
    .filter((item): item is { node: CanvasNodeRecord; url: string } => Boolean(item.url));

  const isVideoDelivery = Boolean(finalVideoPath);
  if (!isVideoDelivery && imageCandidates.length === 0) {
    throw new Error('请先在画布中生成图片或合并生成最终成片 MP4');
  }

  const activeProfileId = await getActiveProfileId();
  const profileId = activeProfileId || canvas.profileId || 'default';
  const resolvedChannel: GeneratedContent['channel'] = opts.channel || 'xiaohongshu';
  let boundTask = canvas.taskId ? await getPlanTask(canvas.taskId).catch(() => null) : null;
  const contentId = `content_${randomUUID().slice(0, 12)}`;
  const now = Date.now();
  const slides=noteSlides(canvas);
  const planned=slides.map(n=>getActiveNodeVersion(n));
  const copy=planned.find(v=>v?.notePlan)?.notePlan;
  if(copy&&(slides.length!==copy.pages.length||planned.some((v,i)=>v?.notePage!==i||JSON.stringify(v.notePlan)!==JSON.stringify(copy)||slides[i].data.task?.status==='failed')))throw Error('套图缺页或版本不一致，请先完成全部页面');
  const title = opts.title?.trim() || copy?.title || boundTask?.topic || canvas.name;

  if (!boundTask) {
    boundTask = await createIndependentCreation({
      profileId,
      topic: title,
      goal: isVideoDelivery ? '画布成片送审' : '画布图文套图送审',
      channel: resolvedChannel,
      format: isVideoDelivery ? 'video_script' : 'note',
    }).catch(() => null);
    if (boundTask) {
      await updateCanvasRepo(canvasId, { taskId: boundTask.id }).catch(() => {});
    }
  }

  const effectiveChannel: GeneratedContent['channel'] = boundTask?.channel || resolvedChannel;

  if (!isVideoDelivery) {
    // 若画布存在「参考图 -> 输出图」连线，优先把输出套图排在封面首位，并按从上到下、从左到右排序
    const refSourceIds = new Set(
      canvas.edges
        .filter((e) => e.targetHandle === 'ref_images' || e.data?.role === 'reference')
        .map((e) => e.source)
    );
    const orderedImages = imageCandidates.filter(({node})=>(!slides.length||!isStyle(node))&&(!copy||slides.some(n=>n.id===node.id))).sort((a, b) => {
      const aIsPureRef = refSourceIds.has(a.node.id) && !canvas.edges.some((e) => e.target === a.node.id);
      const bIsPureRef = refSourceIds.has(b.node.id) && !canvas.edges.some((e) => e.target === b.node.id);
      if (aIsPureRef !== bIsPureRef) return aIsPureRef ? 1 : -1;
      const dy = (a.node.position?.y ?? 0) - (b.node.position?.y ?? 0);
      if (Math.abs(dy) > 120) return dy;
      return (a.node.position?.x ?? 0) - (b.node.position?.x ?? 0);
    });

    if(copy&&orderedImages.length!==copy.pages.length)throw Error('套图包含空白页，请先重新生成');
    if(!orderedImages.length)throw Error('请先完成图文内页');
    const assetIds: string[] = [];
    for (let idx = 0; idx < orderedImages.length; idx += 1) {
      const { node, url } = orderedImages[idx];
      const activeVer = getActiveNodeVersion(node);
      let imgAssetId = activeVer?.asset_id || node.data?.ref_id || '';
      if (!imgAssetId) {
        imgAssetId = `asset_${randomUUID().slice(0, 12)}`;
        const createdAsset: Asset = {
          id: imgAssetId,
          profileId: activeProfileId ?? null,
          kind: node.type === 'ImageCard' || node.type === 'AssetCard' ? 'real' : 'generated',
          type: 'image',
          title: node.data?.snapshot?.name || `${title} · 图 ${idx + 1}`,
          filePath: url,
          channel: effectiveChannel,
          tags: ['canvas', `canvas:${canvasId}`, idx === 0 ? '封面' : `配图${idx + 1}`],
          taskId: boundTask?.id ?? canvas.taskId ?? undefined,
          createdAt: now + idx,
        };
        await addAsset(createdAsset, { shared: !activeProfileId }).catch(() => {});
      }
      if (!assetIds.includes(imgAssetId)) assetIds.push(imgAssetId);
    }

    const coverAssetId = assetIds[0];
    const primaryFilePath = orderedImages[0].url;
    const mediaPlan = orderedImages.map(
      ({ node }, idx) =>
        `${node.data?.snapshot?.name || `图 ${idx + 1}`}：${(node.data?.params?.prompt || '').trim() || '画布配图'}`
    );
    const defaultNoteBody = `围绕「${title}」在创作画布中完成了一组 ${orderedImages.length} 张风格统一的图文配图，发布前可结合实际体验补充细节与互动提问。`;
    const defaultNoteTags: Record<GeneratedContent['channel'], string[]> = {
      xiaohongshu: ['图文笔记', '好物分享', '实用干货'],
      douyin: ['图文种草', '日常分享', '实用推荐'],
      bilibili: ['图文动态', '经验分享'],
      zhihu: ['经验分享', '实用工具'],
    };
    const body = opts.body?.trim() || copy?.body || defaultNoteBody;
    const hashtags =
      opts.hashtags && opts.hashtags.length > 0
        ? opts.hashtags
        : copy?.hashtags ?? defaultNoteTags[effectiveChannel] ?? ['图文笔记'];
    const variants: GeneratedContent['variants'] = [
      {
        id: `var_${randomUUID().slice(0, 8)}`,
        title,
        body,
        hashtags,
        mediaKind: 'images',
        coverAssetId,
        mediaPlan,
      },
    ];
    const content: GeneratedContent = {
      id: contentId,
      profileId,
      taskId: boundTask?.id || canvas.taskId || `canvas:${canvas.id}`,
      channel: effectiveChannel,
      format: 'note',
      variants,
      usedAssetIds: assetIds,
      compliance: buildComplianceReport(variants, effectiveChannel),
      createdAt: now,
    };

    await saveContent(content);
    if (boundTask) {
      await setTaskStatus(boundTask.id, 'review', contentId).catch(() => {});
    }
    emitToRenderer('plan:event', { type: 'changed', taskId: content.taskId });
    emitToRenderer('chat:event', { type: 'state-changed' });
    return { contentId, assetId: coverAssetId, filePath: primaryFilePath };
  }

  const assetId = canvas.finalAssetId || `asset_${randomUUID().slice(0, 12)}`;

  // 自动从画布分镜字幕 / 提示词汇总平台发布正文与话题标签（允许调用方显式覆盖）
  const shotSubtitles = canvas.nodes
    .filter((n) => n.type === 'VideoGenNode' || n.type === 'VideoCard')
    .map((n) => (n.data?.params?.subtitle || '').trim())
    .filter(Boolean);
  const defaultBody =
    shotSubtitles.length > 0
      ? shotSubtitles.join('\n')
      : `围绕「${title}」完成的多镜头短视频成片，欢迎在评论区聊聊你的使用体验。`;
  const defaultTags: Record<GeneratedContent['channel'], string[]> = {
    xiaohongshu: ['好物分享', '短视频成片', '日常种草'],
    douyin: ['短视频成片', '好物推荐', '种草'],
    bilibili: ['原创视频', '产品体验', '短视频'],
    zhihu: ['经验分享', '视频创作'],
  };
  const body = opts.body?.trim() || defaultBody;
  const hashtags =
    opts.hashtags && opts.hashtags.length > 0
      ? opts.hashtags
      : defaultTags[effectiveChannel] ?? ['短视频成片'];

  const videoVariants: GeneratedContent['variants'] = [
    {
      id: `var_${randomUUID().slice(0, 8)}`,
      title,
      body,
      hashtags,
      mediaKind: 'video',
      coverAssetId: assetId,
    },
  ];
  const content: GeneratedContent = {
    id: contentId,
    profileId,
    taskId: boundTask?.id || canvas.taskId || `canvas:${canvas.id}`,
    channel: effectiveChannel,
    format: 'video_script',
    variants: videoVariants,
    usedAssetIds: [assetId],
    compliance: buildComplianceReport(videoVariants, effectiveChannel),
    createdAt: now,
  };

  await saveContent(content);
  if (boundTask) {
    await setTaskStatus(boundTask.id, 'review', contentId).catch(() => {});
  }
  emitToRenderer('plan:event', { type: 'changed', taskId: content.taskId });
  emitToRenderer('chat:event', { type: 'state-changed' });
  return { contentId, assetId, filePath: finalVideoPath! };
}
