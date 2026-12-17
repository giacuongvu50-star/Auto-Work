import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { COLLECTION_EXTENSION_NAME, COLLECTION_HOST_NAME } from "../../packages/core/src/collection/accounts/collection";

/**
 * 插件 manifest 与桌面端之间的**两条硬约定**。
 *
 * 它们平时没人会去核对,而错了都是静默的:
 * - 显示名:Windows 的「一键连接浏览器」要在浏览器用户目录里按名字认出 Gravity 插件的
 *   扩展 ID(ID 每台机器不同,注册表里却必须写死)。改名之后的表现是「说找不到插件」,
 *   而插件明明装着;
 * - 宿主名:扩展 `connectNative()` 的参数、宿主 manifest 的 `name`、注册表键名要是同一个串,
 *   对不上就是「连不上」,浏览器不会告诉你为什么。
 *
 * 路径按仓库根目录解析(与 `apps/native-host/macos.test.ts` 同一约定:`pnpm test` 在根跑)。
 */
describe("扩展 manifest 与桌面端的约定", () => {
  const manifest = JSON.parse(
    readFileSync(resolve("apps/extension/manifest.json"), "utf8"),
  ) as { name: string; permissions: string[]; host_permissions: string[]; content_scripts: { matches: string[]; js: string[] }[] };

  it("显示名与 core 的常量一致(桌面端靠它探测扩展 ID)", () => {
    expect(manifest.name).toBe(COLLECTION_EXTENSION_NAME);
  });

  it("声明了 nativeMessaging 权限(宿主注册才有意义)", () => {
    expect(manifest.permissions).toContain("nativeMessaging");
  });

  it("背景层连的宿主名与常量一致", () => {
    const source = readFileSync(resolve("apps/extension/src/background/connection.ts"), "utf8");
    expect(source).toContain(`connectNative("${COLLECTION_HOST_NAME}")`);
  });

  it("B 站创作中心已注入页面脚本", () => {
    const pattern = "https://member.bilibili.com/*";
    expect(manifest.permissions).toContain("cookies");
    expect(manifest.host_permissions).toContain(pattern);
    expect(manifest.content_scripts.some(script => script.matches.includes(pattern) && script.js.includes("content.js"))).toBe(true);
  });
  it('B站视频采集脚本在 DOM 完成时注入一次，不等待播放器和广告进入 idle', () => {
    const scripts = manifest.content_scripts.filter(script => script.matches.includes('https://www.bilibili.com/*') && script.js.includes('content.js'));
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toMatchObject({ run_at: 'document_end' });
  });

  it("抖音公开视频页能在页面请求发出前观察本人身份", () => {
    const script = manifest.content_scripts.find(entry => entry.js.includes("douyin-identity.js"));
    expect(script?.matches).toContain("https://www.douyin.com/*");
    expect(script).toMatchObject({ run_at: "document_start", world: "MAIN" });
  });

  it("抖音创作者后台请求可由扩展后台观察", () => {
    expect(manifest.permissions).toContain("webRequest");
    expect(manifest.host_permissions).toContain("https://creator.douyin.com/*");
  });
});
