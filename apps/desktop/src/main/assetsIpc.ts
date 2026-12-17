import { syncWebsite } from './research/product/websiteAssets';
import { app, dialog } from "electron";
import { copyFileSync, mkdirSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import type { Asset, AssetKind } from "@gravity/core";
import { genId } from "@gravity/core";
import { apiBaseUrl, apiV1 } from "./apiClient";
import { exportAssetsToDirectory, exportImageAsset } from "./assets/library/assetExport";
import { assetLibraryPage } from "./assets/library/assetLibraryPage";
import { documentExtensions, importDocumentAssets } from "./creative/materials/documentAssets";
import { secureHandle } from "./ipcSecurity";
import { trackGeneration } from "./media/usage/generationActivity";
import {
  addAsset,
  deleteAsset,
  getActiveProfileId,
  listAssets,
  purgeAsset,
  restoreAsset,
} from "./repo";
import { assertSessionWork, runSessionWork } from "./sessionWork";

const DROP_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const DROP_VIDEO_EXTS = new Set([".mp4", ".mov", ".webm"]);
const MAX_DROP_BYTES = 200 * 1024 * 1024;

/**
 * 注册素材库相关 IPC（列表、分页、增删、回收站、导出、文档与拖拽导入）。
 */
export function registerAssetsIpc(workerDir: string): void {
  secureHandle("assets:sync-website",(_e,id:string)=>runSessionWork(()=>syncWebsite(id)));
  secureHandle("assets:list", (_e, kind?: AssetKind) => listAssets(kind));

  secureHandle("assets:export-image", (_e, id: unknown) =>
    runSessionWork(async () => {
      const profileId = getActiveProfileId();
      if (!profileId) throw Error("请先选择工作空间，再下载图片。");
      return exportImageAsset(id, {
        assetRoot: join(app.getPath("userData"), "assets"),
        downloadsPath: app.getPath("downloads"),
        readAssets: () => listAssets(),
        assertContext: () => {
          assertSessionWork();
          if (getActiveProfileId() !== profileId) throw Error("工作空间已切换，请重新打开图片后下载。");
        },
        chooseDestination: (options) => dialog.showSaveDialog(options),
      });
    }),
  );

  secureHandle("assets:export-batch", (_e, ids: unknown) =>
    runSessionWork(async () => {
      const profileId = getActiveProfileId();
      if (!profileId) throw Error("请先选择工作空间，再批量导出素材。");
      return exportAssetsToDirectory(ids, {
        assetRoot: join(app.getPath("userData"), "assets"),
        downloadsPath: app.getPath("downloads"),
        readAssets: () => listAssets(),
        assertContext: () => {
          assertSessionWork();
          if (getActiveProfileId() !== profileId) throw Error("工作空间已切换，请重新选择素材后导出。");
        },
        chooseDirectory: (options) =>
          dialog.showOpenDialog({
            title: options.title,
            defaultPath: options.defaultPath,
            properties: ["openDirectory", "createDirectory"],
          }),
      });
    }),
  );

  secureHandle(
    "assets:page",
    async (_e, options: { kind?: AssetKind; query?: string; type?: string; libraryOnly?: string; cursor?: string } = {}) => {
      if (apiBaseUrl() && options.libraryOnly !== "1") return apiV1.listAssetPage(options);
      // 经现有档案隔离的读取接口兼容已部署服务端，内部记录过滤后再计算分页。
      return assetLibraryPage(await listAssets(options.kind), options);
    },
  );

  secureHandle(
    "assets:add",
    async (
      _e,
      payload: { type: Asset["type"]; title: string; body?: string; channel?: Asset["channel"]; tags?: string[]; shared?: boolean },
    ) => {
      if (!payload.title?.trim()) throw new Error("素材标题不能为空");
      await addAsset(
        {
          id: genId("asset"),
          kind: "real",
          type: payload.type,
          title: payload.title.trim(),
          body: payload.body?.trim() || undefined,
          channel: payload.channel,
          tags: payload.tags ?? [],
          createdAt: Date.now(),
        },
        { shared: payload.shared },
      );
      return listAssets();
    },
  );

  secureHandle(
    "assets:import-documents",
    trackGeneration(async () => {
      const profileId = getActiveProfileId();
      if (!profileId) throw Error("请先选择工作空间再导入文档。");
      const res = await dialog.showOpenDialog({
        title: "导入文档素材",
        properties: ["openFile", "multiSelections"],
        filters: [{ name: "文档（PPTX、DOCX、PDF、TXT、Markdown）", extensions: documentExtensions }],
      });
      if (res.canceled) return [];
      return importDocumentAssets(
        res.filePaths,
        join(app.getPath("userData"), "assets", profileId),
        join(workerDir, "document-text-worker.cjs"),
        (asset) => addAsset(asset),
        () => {
          assertSessionWork();
          if (getActiveProfileId() !== profileId) throw Error("工作空间已变化，请重新导入。");
        },
      );
    }),
  );

  secureHandle("assets:add-file", async (_e, options?: { single?: boolean }) => {
    const res = await dialog.showOpenDialog({
      title: "选择图片素材",
      properties: options?.single ? ["openFile"] : ["openFile", "multiSelections"],
      // 逐处选图直接进入知乎发布；插件只接受 PNG/JPEG/WebP，避免选 GIF 后才在发布阶段失败。
      filters: [
        {
          name: "图片",
          extensions: options?.single ? ["png", "jpg", "jpeg", "webp"] : ["png", "jpg", "jpeg", "webp", "gif"],
        },
      ],
    });
    if (res.canceled || !res.filePaths.length) return listAssets();
    const profileId = getActiveProfileId() ?? "_orphan";
    const dir = join(app.getPath("userData"), "assets", profileId);
    mkdirSync(dir, { recursive: true });
    for (const src of res.filePaths) {
      const id = genId("asset");
      const dest = join(dir, `${id}${extname(src)}`);
      copyFileSync(src, dest);
      await addAsset({
        id,
        kind: "real",
        type: "screenshot",
        title: basename(src),
        filePath: dest,
        tags: [],
        createdAt: Date.now(),
      });
    }
    return listAssets();
  });

  secureHandle(
    "assets:import-paths",
    async (_e, rawPaths: unknown): Promise<{ imported: number; skipped: number }> => {
      const paths = Array.isArray(rawPaths)
        ? rawPaths.filter((p): p is string => typeof p === "string" && p.trim().length > 0).slice(0, 20)
        : [];
      if (!paths.length) return { imported: 0, skipped: 0 };
      const profileId = getActiveProfileId() ?? "_orphan";
      const dir = join(app.getPath("userData"), "assets", profileId);
      mkdirSync(dir, { recursive: true });
      let imported = 0;
      let skipped = 0;
      for (const src of paths) {
        try {
          const ext = extname(src).toLowerCase();
          const isImage = DROP_IMAGE_EXTS.has(ext);
          const isVideo = DROP_VIDEO_EXTS.has(ext);
          if (!isImage && !isVideo) {
            skipped += 1;
            continue;
          }
          const st = statSync(src);
          if (!st.isFile() || st.size <= 0 || st.size > MAX_DROP_BYTES) {
            skipped += 1;
            continue;
          }
          const id = genId("asset");
          const dest = join(dir, `${id}${ext}`);
          copyFileSync(src, dest);
          await addAsset({
            id,
            kind: "real",
            type: isVideo ? "video" : "screenshot",
            title: basename(src),
            filePath: dest,
            tags: [],
            createdAt: Date.now(),
          });
          imported += 1;
        } catch {
          skipped += 1;
        }
      }
      return { imported, skipped };
    },
  );

  secureHandle("assets:delete", async (_e, id: string) => {
    await deleteAsset(id);
    return listAssets();
  });

  secureHandle("assets:trash", () => listAssets(undefined, { trash: true }));

  secureHandle("assets:restore", async (_e, id: string) => {
    await restoreAsset(id);
    return listAssets(undefined, { trash: true });
  });

  secureHandle("assets:purge", async (_e, id: string) => {
    await purgeAsset(id);
    return listAssets(undefined, { trash: true });
  });
}
