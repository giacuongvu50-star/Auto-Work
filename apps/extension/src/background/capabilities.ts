/**
 * 发布协议版本协商 —— **取双方都懂的最高版本**,没有共同版本返 0。
 *
 * 之所以从高往低挑而不是让桌面直接报「它支持的最高版本」:桌面与扩展**分开分发**,
 * 版本组合是双向的。桌面会把 `publish-v1` 与 `publish-v2` 一起报出来
 * (见 `collectorBridge` 的注释:漏了 v1 的话,只认字面量 "publish-v1" 的**老扩展**就协商不上),
 * 扩展这边也从高往低认 —— 两个方向各自兜住,四种组合都不会错。
 *
 * v2 增加描述符 `kind`,v3 增加 64 KiB 的桌面媒体分块，v4 支持知乎正文图片位置。
 * 老扩展不认识 `kind`,会拿一个 mp4 去填图片框,所以视频至少要求 v2。
 */
export function pickPublishVersion(capabilities: readonly string[] | undefined): 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 {
  if (capabilities?.includes("publish-v8")) return 8;
  if (capabilities?.includes("publish-v7")) return 7;
  if (capabilities?.includes("publish-v6")) return 6;
  if (capabilities?.includes("publish-v5")) return 5;
  if (capabilities?.includes("publish-v4")) return 4;
  if (capabilities?.includes("publish-v3")) return 3;
  if (capabilities?.includes("publish-v2")) return 2;
  if (capabilities?.includes("publish-v1")) return 1;
  return 0;
}
