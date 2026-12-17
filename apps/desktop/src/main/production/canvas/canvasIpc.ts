import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { app, dialog, shell } from 'electron';
import { checkedAssetPath } from '../../assets/library/assetOpen';
import { secureHandle } from '../../ipcSecurity';
import { addAsset, getActiveProfileId } from '../../repo';
import { runSessionWork } from '../../sessionWork';
import {
  cancelCanvasReelExportAction,
  deliverCanvasFinalCutToReview,
  dispatchAndRunCanvas,
  connectExistingWebsite,
  draftCanvasDirectorPlan,
  exportCanvasReelAction,
  extractCanvasClipFilmstripAction,
  healStaleCanvasState,
  runSingleCanvasNode,
  startCanvasDagRun,
  stopCanvasDagRun,
  synthesizeCanvasClipTtsAction,
} from './canvasExecutor';
import {
  deliverCanvasMultiPlatformReviewAction,
  generateCanvasCopyPackAction,
  type CopyPackChannel,
} from './canvasCopyPack';
import {
  chatWithCanvasAgent,
  clearCanvasAgentHistory,
  getCanvasAgentHistory,
  markCanvasAgentMessageApplied,
} from './canvasAgent';
import {
  createCanvasTitleCardAction,
  cropCanvasVideoAction,
  extractCanvasAudioAction,
  trimCanvasVideoAction,
  type CanvasCropRatio,
  type CanvasTitleCardTheme,
} from './canvasMediaTools';
import type { CanvasReelClipSpec } from './canvasReel';
import type { CanvasAgentChatRequest, CanvasReelTransition, CanvasSubtitleStyle, DirectorPlan } from '@gravity/core';
import {
  createCanvasRepo,
  deleteCanvasRepo,
  duplicateCanvasRepo,
  getCanvasRepo,
  instantiateCanvasFromTemplateRepo,
  listCanvasesRepo,
  saveCanvasAsTemplateRepo,
  updateCanvasRepo,
  type CreateCanvasRepoInput,
  type UpdateCanvasRepoPatch,
} from './canvasRepo';

const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

/** 清洗导出文件名，避免 Windows 非法字符（<>:"/\|?*）、尾随点空格或保留设备名导致保存失败 */
export function sanitizeCanvasExportFilename(rawName: string, fallback = 'canvas_export.mp4'): string {
  const clean = (name: string) => name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  const cleaned = clean(rawName) || clean(fallback) || 'canvas_export.mp4';
  if (WINDOWS_RESERVED_NAME.test(cleaned)) return `_${cleaned}`;
  return cleaned;
}

export function registerCanvasIpc(): void {
  secureHandle('canvas:list', (_e, opts?: { taskId?: string; templatesOnly?: boolean }) =>
    runSessionWork(() => listCanvasesRepo(opts))
  );

  secureHandle('canvas:get', (_e, id: string) =>
    runSessionWork(async () => {
      const canvas = await getCanvasRepo(id);
      if (!canvas) throw new Error('画布不存在');
      return connectExistingWebsite(await healStaleCanvasState(canvas));
    })
  );

  secureHandle('canvas:create', (_e, input?: CreateCanvasRepoInput) =>
    runSessionWork(() => createCanvasRepo(input).then(connectExistingWebsite))
  );

  secureHandle('canvas:update', (_e, id: string, patch: UpdateCanvasRepoPatch) =>
    runSessionWork(() => updateCanvasRepo(id, patch))
  );

  secureHandle('canvas:duplicate', (_e, id: string) =>
    runSessionWork(() => duplicateCanvasRepo(id))
  );

  secureHandle('canvas:save-template', (_e, id: string, name?: string) =>
    runSessionWork(() => saveCanvasAsTemplateRepo(id, name))
  );

  secureHandle(
    'canvas:from-template',
    (_e, templateId: string, opts?: { taskId?: string | null; name?: string }) =>
      runSessionWork(() => instantiateCanvasFromTemplateRepo(templateId, opts).then(connectExistingWebsite))
  );

  secureHandle('canvas:delete', (_e, id: string) =>
    runSessionWork(async () => {
      await deleteCanvasRepo(id);
      return { ok: true };
    })
  );

  secureHandle(
    'canvas:director-plan',
    (_e, input: { brief: string; style?: string; shotCount?: number }) =>
      runSessionWork(() => draftCanvasDirectorPlan(input))
  );

  secureHandle('canvas:agent-history', (_e, canvasId: string) =>
    runSessionWork(() => getCanvasAgentHistory(canvasId))
  );

  secureHandle('canvas:agent-chat', (_e, input: CanvasAgentChatRequest) =>
    runSessionWork(() => chatWithCanvasAgent(input))
  );

  secureHandle('canvas:agent-clear', (_e, canvasId: string) =>
    runSessionWork(() => clearCanvasAgentHistory(canvasId))
  );

  secureHandle(
    'canvas:agent-mark-applied',
    (_e, canvasId: string, messageId: string, summary?: string) =>
      runSessionWork(() => markCanvasAgentMessageApplied(canvasId, messageId, summary))
  );

  secureHandle(
    'canvas:dispatch-run',
    (
      _e,
      input: {
        reuseTask?: boolean; websiteImageId?: string;
        brief: string;
        mode?: 'video' | 'photo_carousel';
        style?: string;
        shotCount?: number;
        aspectRatio?: string;
        continuityChain?: boolean;
        name?: string;
        taskId?: string | null;
        autoRun?: boolean;
        plan?: DirectorPlan;
      }
    ) => runSessionWork(() => dispatchAndRunCanvas(input))
  );

  secureHandle(
    'canvas:run-all',
    (_e, canvasId: string, opts?: { forceRerun?: boolean; onlyNodeIds?: string[] }) =>
      runSessionWork(() =>
        startCanvasDagRun(canvasId, {
          forceRerun: opts?.forceRerun,
          onlyNodeIds: opts?.onlyNodeIds,
        })
      )
  );

  secureHandle('canvas:run-from-node', (_e, canvasId: string, nodeId: string) =>
    runSessionWork(() => startCanvasDagRun(canvasId, { fromNodeId: nodeId, forceRerun: true }))
  );

  secureHandle('canvas:run-node', (_e, canvasId: string, nodeId: string) =>
    runSessionWork(async () => {
      const ok = await runSingleCanvasNode(canvasId, nodeId);
      return { ok };
    })
  );

  secureHandle('canvas:stop-run', (_e, canvasId: string) =>
    runSessionWork(() => stopCanvasDagRun(canvasId))
  );

  secureHandle(
    'canvas:export-reel',
    (
      _e,
      canvasId: string,
      opts?: {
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
      }
    ) => runSessionWork(() => exportCanvasReelAction(canvasId, opts))
  );

  secureHandle('canvas:cancel-export-reel', (_e, canvasId: string) =>
    cancelCanvasReelExportAction(canvasId)
  );

  secureHandle(
    'canvas:synthesize-clip-tts',
    (_e, canvasId: string, input: { nodeId: string; text: string; voice?: 'male' | 'female' }) =>
      runSessionWork(() => synthesizeCanvasClipTtsAction(canvasId, input))
  );

  secureHandle('canvas:pick-audio-file', (_e, canvasId: string) =>
    runSessionWork(async () => {
      const res = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: '背景音乐 / 音频', extensions: ['mp3', 'wav', 'm4a'] }],
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      const src = res.filePaths[0];
      const ext = extname(src).toLowerCase() || '.mp3';
      const profileId = (await getActiveProfileId()) || 'default';
      const dir = join(app.getPath('userData'), 'assets', profileId, 'canvas', canvasId, 'uploads');
      await mkdir(dir, { recursive: true });
      const dest = join(dir, `bgm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}${ext}`);
      await copyFile(src, dest);
      return { filePath: dest, name: basename(src, ext) };
    })
  );

  secureHandle(
    'canvas:clip-filmstrip',
    (_e, canvasId: string, videoPath: string, count?: number) =>
      runSessionWork(() => extractCanvasClipFilmstripAction(canvasId, videoPath, count))
  );

  secureHandle(
    'canvas:video-trim',
    (
      _e,
      canvasId: string,
      input: { videoPath: string; startSeconds: number; endSeconds: number; title?: string }
    ) => runSessionWork(() => trimCanvasVideoAction(canvasId, input))
  );

  secureHandle(
    'canvas:video-crop',
    (
      _e,
      canvasId: string,
      input: { videoPath: string; aspectRatio: CanvasCropRatio; title?: string }
    ) => runSessionWork(() => cropCanvasVideoAction(canvasId, input))
  );

  secureHandle(
    'canvas:extract-audio',
    (_e, canvasId: string, input: { videoPath: string }) =>
      runSessionWork(() => extractCanvasAudioAction(canvasId, input))
  );

  secureHandle(
    'canvas:create-title-card',
    (
      _e,
      canvasId: string,
      input: {
        title: string;
        subtitle?: string;
        badge?: string;
        theme?: CanvasTitleCardTheme;
        aspectRatio?: '9:16' | '16:9' | '1:1';
        durationSeconds?: number;
      }
    ) => runSessionWork(() => createCanvasTitleCardAction(canvasId, input))
  );

  secureHandle(
    'canvas:deliver-review',
    (
      _e,
      canvasId: string,
      opts?: { title?: string; channel?: 'xiaohongshu' | 'douyin' | 'bilibili' | 'zhihu'; body?: string; hashtags?: string[] }
    ) => runSessionWork(() => deliverCanvasFinalCutToReview(canvasId, opts))
  );

  secureHandle('canvas:open-media', (_e, filePath: string) =>
    runSessionWork(async () => {
      const profileId = (await getActiveProfileId()) || 'default';
      const root = join(app.getPath('userData'), 'assets', profileId);
      const safePath = await checkedAssetPath(root, filePath, 'media');
      const err = await shell.openPath(safePath);
      if (err) throw new Error(`打开文件失败：${err}`);
      return { ok: true };
    })
  );

  secureHandle('canvas:export-file', (_e, filePath: string, defaultName?: string) =>
    runSessionWork(async () => {
      const profileId = (await getActiveProfileId()) || 'default';
      const root = join(app.getPath('userData'), 'assets', profileId);
      const safePath = await checkedAssetPath(root, filePath, 'media');
      const res = await dialog.showSaveDialog({
        defaultPath: sanitizeCanvasExportFilename(defaultName || basename(safePath), basename(safePath)),
        filters: [{ name: '视频 / 图片 / 音频', extensions: ['mp4', 'png', 'jpg', 'jpeg', 'mp3', 'wav'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      await copyFile(safePath, res.filePath);
      return { canceled: false, savedPath: res.filePath };
    })
  );

  secureHandle(
    'canvas:save-text-file',
    (_e, content: string, defaultName: string, kind: 'srt' | 'json' = 'json') =>
      runSessionWork(async () => {
        if (typeof content !== 'string') throw new Error('导出内容无效');
        const ext = kind === 'srt' ? 'srt' : 'json';
        const fallback = kind === 'srt' ? 'subtitles.srt' : 'gravity-workflow.json';
        const safeName = sanitizeCanvasExportFilename(defaultName || fallback, fallback);
        const withExt = safeName.toLowerCase().endsWith(`.${ext}`) ? safeName : `${safeName}.${ext}`;
        const res = await dialog.showSaveDialog({
          defaultPath: withExt,
          filters: [
            kind === 'srt'
              ? { name: 'SRT 字幕文件', extensions: ['srt'] }
              : { name: 'Gravity 画布工作流 JSON', extensions: ['json'] },
          ],
        });
        if (res.canceled || !res.filePath) return { canceled: true };
        const payload = kind === 'srt' && !content.startsWith('\uFEFF') ? `\uFEFF${content}` : content;
        await writeFile(res.filePath, payload, 'utf8');
        return { canceled: false, savedPath: res.filePath };
      })
  );

  secureHandle('canvas:pick-json-file', () =>
    runSessionWork(async () => {
      const res = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'Gravity 画布工作流 JSON', extensions: ['json'] }],
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      const src = res.filePaths[0];
      const info = await stat(src);
      if (info.size > 5 * 1024 * 1024) {
        throw new Error('工作流文件超过 5 MB 限制，无法导入');
      }
      const content = await readFile(src, 'utf8');
      return { fileName: basename(src, extname(src)), content };
    })
  );

  const ALLOWED_LOCAL_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.mp4', '.mov', '.webm', '.mp3', '.wav', '.m4a']);

  const importLocalFilesToCanvas = async (
    canvasId: string,
    filePaths: string[]
  ): Promise<Array<{ filePath: string; name: string; mediaKind: 'image' | 'video' | 'audio' }>> => {
    const validPaths = filePaths
      .filter((p) => typeof p === 'string' && p.trim().length > 0)
      .filter((p) => ALLOWED_LOCAL_EXTS.has(extname(p).toLowerCase()))
      .slice(0, 20);
    if (validPaths.length === 0) return [];

    const activeProfileId = await getActiveProfileId();
    const profileId = activeProfileId || 'default';
    const dir = join(app.getPath('userData'), 'assets', profileId, 'canvas', canvasId, 'uploads');
    await mkdir(dir, { recursive: true });

    const imported: Array<{ filePath: string; name: string; mediaKind: 'image' | 'video' | 'audio' }> = [];
    for (const src of validPaths) {
      const ext = extname(src).toLowerCase();
      const mediaKind: 'image' | 'video' | 'audio' = ['.mp4', '.mov', '.webm'].includes(ext)
        ? 'video'
        : ['.mp3', '.wav', '.m4a'].includes(ext)
          ? 'audio'
          : 'image';
      const destName = `upload_${Date.now()}_${Math.random().toString(36).slice(2, 6)}${ext}`;
      const dest = join(dir, destName);
      await copyFile(src, dest);
      const displayName = sanitizeCanvasExportFilename(basename(src, ext), '本地素材');
      if (mediaKind !== 'audio') {
        await addAsset(
          {
            id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            profileId: activeProfileId ?? null,
            kind: 'real',
            type: mediaKind,
            title: displayName,
            filePath: dest,
            tags: ['canvas', `canvas:${canvasId}`],
            createdAt: Date.now(),
          },
          { shared: !activeProfileId }
        ).catch(() => {});
      }
      imported.push({ filePath: dest, name: displayName, mediaKind });
    }
    return imported;
  };

  secureHandle('canvas:pick-local-media', (_e, canvasId: string) =>
    runSessionWork(async () => {
      const res = await dialog.showOpenDialog({
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: '媒体素材',
            extensions: ['png', 'jpg', 'jpeg', 'webp', 'mp4', 'mov', 'webm', 'mp3', 'wav'],
          },
        ],
      });
      if (res.canceled || res.filePaths.length === 0) return [];
      return importLocalFilesToCanvas(canvasId, res.filePaths);
    })
  );

  secureHandle('canvas:import-local-paths', (_e, canvasId: string, filePaths: string[]) =>
    runSessionWork(() => importLocalFilesToCanvas(canvasId, Array.isArray(filePaths) ? filePaths : []))
  );

  secureHandle(
    'canvas:save-rendered-image',
    (
      _e,
      canvasId: string,
      input: { dataUrl: string; title?: string; saveAs?: boolean }
    ) =>
      runSessionWork(async () => {
        if (!input || typeof input.dataUrl !== 'string') {
          throw new Error('图片数据无效');
        }
        const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(input.dataUrl.trim());
        if (!match) {
          throw new Error('仅支持 PNG/JPEG/WebP 渲染图保存');
        }
        const ext = match[1] === 'jpeg' ? '.jpg' : `.${match[1]}`;
        const buf = Buffer.from(match[2], 'base64');
        if (buf.byteLength === 0 || buf.byteLength > 15 * 1024 * 1024) {
          throw new Error('图片体积超出限制（最大 15 MB）');
        }
        const safeTitle = sanitizeCanvasExportFilename(input.title || '封面排版', '封面排版');
        if (input.saveAs) {
          const res = await dialog.showSaveDialog({
            defaultPath: safeTitle.toLowerCase().endsWith(ext) ? safeTitle : `${safeTitle}${ext}`,
            filters: [{ name: '高清封面图片', extensions: [ext.slice(1)] }],
          });
          if (res.canceled || !res.filePath) return { canceled: true };
          await writeFile(res.filePath, buf);
          return { canceled: false, filePath: res.filePath };
        }
        const activeProfileId = await getActiveProfileId();
        const profileId = activeProfileId || 'default';
        const dir = join(app.getPath('userData'), 'assets', profileId, 'canvas', canvasId);
        await mkdir(dir, { recursive: true });
        const dest = join(dir, `cover_${Date.now()}_${Math.random().toString(36).slice(2, 6)}${ext}`);
        await writeFile(dest, buf);
        const assetId = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await addAsset(
          {
            id: assetId,
            profileId: activeProfileId ?? null,
            kind: 'generated',
            type: 'image',
            title: `${safeTitle} · 封面排版`,
            filePath: dest,
            tags: ['canvas', `canvas:${canvasId}`, 'cover-typography'],
            createdAt: Date.now(),
          },
          { shared: !activeProfileId }
        ).catch(() => {});
        return { canceled: false, filePath: dest, assetId };
      })
  );

  secureHandle('canvas:generate-copy-pack', (_e, canvasId: string) =>
    runSessionWork(() => generateCanvasCopyPackAction(canvasId))
  );

  secureHandle(
    'canvas:deliver-multi-review',
    (
      _e,
      canvasId: string,
      variants: Array<{ channel: CopyPackChannel; title: string; body: string; hashtags: string[] }>
    ) => runSessionWork(() => deliverCanvasMultiPlatformReviewAction(canvasId, Array.isArray(variants) ? variants : []))
  );
}
