import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Asset } from "@gravity/core";
import { exportAssetsToDirectory } from "./assetExport";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => {});
  }
});

describe("exportAssetsToDirectory", () => {
  it("exports selected assets with Windows-safe sanitized filenames and collision deduping", async () => {
    const assetRoot = await mkdtemp(join(tmpdir(), "gravity-asset-root-"));
    const outDir = await mkdtemp(join(tmpdir(), "gravity-export-out-"));
    tempDirs.push(assetRoot, outDir);

    const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const MP4_BYTES = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    const f1 = join(assetRoot, "a.png");
    const f2 = join(assetRoot, "b.png");
    const f3 = join(assetRoot, "c.mp4");
    await writeFile(f1, PNG_BYTES);
    await writeFile(f2, PNG_BYTES);
    await writeFile(f3, MP4_BYTES);

    const assets: Asset[] = [
      { id: "1", profileId: "p1", kind: "real", type: "image", title: '咖啡:特写*"01"', filePath: f1, tags: [], createdAt: 1 },
      { id: "2", profileId: "p1", kind: "real", type: "image", title: '咖啡:特写*"01"', filePath: f2, tags: [], createdAt: 2 },
      { id: "3", profileId: "p1", kind: "generated", type: "video", title: "CON", filePath: f3, tags: [], createdAt: 3 },
    ];

    const res = await exportAssetsToDirectory(["1", "2", "3"], {
      assetRoot,
      downloadsPath: outDir,
      readAssets: async () => assets,
      assertContext: () => {},
      chooseDirectory: async () => ({ canceled: false, filePaths: [outDir] }),
    });

    expect(res.canceled).toBe(false);
    expect(res.exportedCount).toBe(3);
    expect(res.skippedCount).toBe(0);
    expect(existsSync(join(outDir, "咖啡_特写__01_.png"))).toBe(true);
    expect(existsSync(join(outDir, "咖啡_特写__01_ (1).png"))).toBe(true);
    expect(existsSync(join(outDir, "Gravity素材.mp4"))).toBe(true);
  });

  it("rejects exporting into a subdirectory of assetRoot", async () => {
    const assetRoot = await mkdtemp(join(tmpdir(), "gravity-asset-root-"));
    tempDirs.push(assetRoot);
    const subDir = join(assetRoot, "nested");
    await mkdir(subDir, { recursive: true });
    const f1 = join(assetRoot, "a.png");
    await writeFile(f1, Buffer.from("img-1"));

    await expect(
      exportAssetsToDirectory(["1"], {
        assetRoot,
        downloadsPath: assetRoot,
        readAssets: async () => [
          { id: "1", profileId: "p1", kind: "real", type: "image", title: "测试图", filePath: f1, tags: [], createdAt: 1 },
        ],
        assertContext: () => {},
        chooseDirectory: async () => ({ canceled: false, filePaths: [subDir] }),
      }),
    ).rejects.toThrow("请选择素材库目录以外的文件夹");
  });
});
