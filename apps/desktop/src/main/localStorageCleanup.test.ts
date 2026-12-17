import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  cleanupCanvasDiskDirectory,
  clearLocalTempCache,
  inspectLocalStorageStats,
} from "./localStorageCleanup";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("localStorageCleanup", () => {
  it("cleans orphan canvas files and filmstrips while strictly protecting referenced assets", async () => {
    const root = await mkdtemp(join(tmpdir(), "gravity-storage-test-"));
    tempDirs.push(root);
    const assetsRoot = join(root, "assets");
    const canvasDir = join(assetsRoot, "prof-1", "canvas", "cv-1");
    const filmstripDir = join(canvasDir, "filmstrip", "abc");
    await mkdir(filmstripDir, { recursive: true });

    const orphanClip = join(canvasDir, "draft_shot_1.mp4");
    const protectedFinal = join(canvasDir, "reel_final.mp4");
    const thumb = join(filmstripDir, "f_0.jpg");
    await writeFile(orphanClip, Buffer.alloc(4096, 1));
    await writeFile(protectedFinal, Buffer.alloc(8192, 2));
    await writeFile(thumb, Buffer.alloc(1024, 3));

    const res = await cleanupCanvasDiskDirectory({
      assetsRoot,
      profileId: "prof-1",
      canvasId: "cv-1",
      protectedPaths: [protectedFinal],
    });

    expect(res.removedFiles).toBe(2);
    expect(res.freedBytes).toBe(4096 + 1024);
    expect(existsSync(orphanClip)).toBe(false);
    expect(existsSync(thumb)).toBe(false);
    expect(existsSync(protectedFinal)).toBe(true);
  });

  it("inspects storage stats and clears only filmstrip & reel temp caches without touching real media", async () => {
    const userData = await mkdtemp(join(tmpdir(), "gravity-userdata-test-"));
    const tempRoot = await mkdtemp(join(tmpdir(), "gravity-tmp-test-"));
    tempDirs.push(userData, tempRoot);

    const canvasDir = join(userData, "assets", "prof-1", "canvas", "cv-2");
    const filmstripDir = join(canvasDir, "filmstrip", "k1");
    const reelTmp = join(tempRoot, "gravity-canvas-reel-stale");
    await mkdir(filmstripDir, { recursive: true });
    await mkdir(reelTmp, { recursive: true });

    const realVideo = join(canvasDir, "final.mp4");
    await writeFile(realVideo, Buffer.alloc(10_000, 1));
    await writeFile(join(filmstripDir, "f_0.jpg"), Buffer.alloc(2_000, 2));
    await writeFile(join(reelTmp, "seg-000.mp4"), Buffer.alloc(3_000, 3));

    const before = await inspectLocalStorageStats(userData, tempRoot);
    expect(before.assetsBytes).toBe(12_000);
    expect(before.canvasBytes).toBe(12_000);
    expect(before.cacheBytes).toBe(5_000);

    const cleaned = await clearLocalTempCache(userData, tempRoot);
    expect(cleaned.freedBytes).toBe(5_000);
    expect(existsSync(realVideo)).toBe(true);
    expect(existsSync(filmstripDir)).toBe(false);
    expect(existsSync(reelTmp)).toBe(false);

    const after = await inspectLocalStorageStats(userData, tempRoot);
    expect(after.cacheBytes).toBe(0);
    expect(after.assetsBytes).toBe(10_000);
  });
});
