import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { parseReleaseInput } from "@/lib/updates/registerInput";
import { registerRelease } from "@/lib/updates/repo";

export const runtime = "nodejs";

/**
 * CI 登记一个待下发的包(docs/29 §5.1:CI 负责把包送到服务器,管理员在控制台负责「下发」)。
 *
 * 鉴权用独立的 `RELEASE_TOKEN`(不是控制台的 cookie,也不是 CRON_SECRET —— 三者的
 * 使用场景与轮换节奏不同,混用一个 token 会让「轮换 cron 密钥」这种小事牵连发布链路)。
 *
 * Body: `{ version, platform, arch, filename, filePath }`
 * 返回: `{ ok, id, sizeBytes, sha512Prefix }`;`size` 与 `sha512` 由服务端读文件实测。
 */
function tokenOk(req: Request): boolean {
  const expected = process.env.RELEASE_TOKEN ?? "";
  if (!expected) return false;
  const got = req.headers.get("x-release-token") ?? "";
  const a = Buffer.from(got, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!process.env.RELEASE_TOKEN) {
    return NextResponse.json({ error: "服务端未配置 RELEASE_TOKEN" }, { status: 500 });
  }
  if (!tokenOk(req)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let input;
  try { input = parseReleaseInput(await req.json()); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "登记参数无效" }, { status: 400 }); }
  const result = await registerRelease(input);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  // result 成功分支已带 ok: true,不要再写一遍(会覆盖并触发 TS2783)
  return NextResponse.json({ ...result });
}
