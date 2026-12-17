import { buildLatestYml, parsePlatform, PLATFORM_MANIFEST } from "@/lib/updates/manifest";
import { getActiveReleaseRows, toManifestFiles } from "@/lib/updates/repo";

export const runtime = "nodejs";
// 客户端每次启动都会问这个地址,而「暂停 / 回滚」必须立刻生效 —— 一律现算,不缓存
export const dynamic = "force-dynamic";

/**
 * electron-updater 的更新清单(generic provider 按固定文件名取):
 *   /updates/mac/latest-mac.yml · /updates/win/latest.yml · /updates/linux/latest-linux.yml
 *
 * 公开无鉴权(客户端更新前没有登录态);包体本身不经过这里 —— 由 Caddy 直接托管
 * `/downloads/<version>/<platform>/`(见 docs/29 §4 + deploy/caddy/Caddyfile)。
 *
 * 这样切分的理由:清单要按数据库状态实时渲染(暂停 / 回滚立即生效),而几十上百 MB 的
 * 包体交给静态文件服务器最省事(支持 Range、不用过 Node)。
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ platform: string; file: string }> },
) {
  const { platform: rawPlatform, file } = await ctx.params;
  const platform = parsePlatform(rawPlatform);
  if (!platform) {
    return new Response("unknown platform\n", { status: 404 });
  }
  // 只认该平台的清单文件名;别的一律 404,避免把这里变成任意文件读取
  if (file !== PLATFORM_MANIFEST[platform]) {
    return new Response("not found\n", { status: 404 });
  }

  const rows = await getActiveReleaseRows(platform);
  // 包体地址按当前请求的 origin 推(本地是 localhost:3000,线上是域名)—— 不写死域名:
  // 域名还没买,而写死会让换域名时清单指向错的地方。
  const downloadBaseUrl = `${new URL(req.url).origin}/downloads`;
  const yml = buildLatestYml({
    version: rows[0]?.version ?? "",
    files: toManifestFiles(rows, downloadBaseUrl),
    // 发布时刻取最近一次下发时间;没有就退回创建时间(客户端只拿它展示,不参与比较)
    releaseDate: rows[0]?.releasedAt ?? rows[0]?.createdAt ?? new Date(),
  });
  if (!yml) {
    // 没有已下发的版本:404 让客户端按「暂无更新」处理(electron-updater 对 404 是安全的)
    return new Response("no active release\n", { status: 404 });
  }

  return new Response(yml, {
    headers: {
      "content-type": "text/yaml; charset=utf-8",
      // 禁止任何中间层缓存:暂停 / 回滚要立刻生效
      "cache-control": "no-store, no-cache, must-revalidate",
    },
  });
}
