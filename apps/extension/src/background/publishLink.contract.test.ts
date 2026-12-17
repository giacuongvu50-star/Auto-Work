/**
 * 护栏:**能力位说「这个渠道能插件直发」时,那条链路必须真的接得上。**
 *
 * ## 这条测试是为什么存在的
 *
 * 2026-09-28 查出来:抖音的 `extensionPublish` 是 `true`,任务详情与评审中心都给得出
 * 「通过插件发布」入口,而链路**第一步就断** —— `CREATOR_SITES` 里没有抖音条目,
 * `openCreatorWorkspace` 第一行就抛「当前渠道没有可打开的创作者后台页面」。
 * 用户点得到,而且必然失败。`pnpm test` 当时是**全绿**的。
 *
 * 同一类问题此前已经出现三次(`docs/39` §5.2:`c4d0dd9` / `625f5bd` / 发布面板写死小红书),
 * 每次的共同点都是「能力表改了,测试盯着能力表,但没人盯着**能力背后那条链路**」。
 *
 * ## 判据:发一条内容要用到的三件事,一件都不能少
 *
 * | # | 缺了会怎样 | 出处 |
 * | --- | --- | --- |
 * | 创作页入口 | `openCreatorWorkspace` 直接抛,后面的闸门根本执行不到 | `CREATOR_SITES`(`creatorTab.ts`) |
 * | manifest 覆盖发布页 | 内容脚本**不注入**,表现是 `ready()` 超时后报「页面脚本未连接」 | `manifest.json` 的 `host_permissions` + 承载 `PUBLISH_PAGE` 的 `content.js` |
 * | 发布页上的 MAIN world 身份脚本 | `ctx.creatorId()` 恒为 null,`prepare` 的硬闸门必然停下 | `manifest.json` 里 `world: "MAIN"` 的那几条 |
 *
 * 身份这一件为什么用 manifest 判、而不是去读 `content/publishing.ts` 里那个闭包:
 * **机制比写法稳**。身份值只可能来自注入在发布页上的 MAIN world 脚本(页面 JS 上下文里的
 * 全局变量,隔离世界读不到),所以「发布页有没有 MAIN world 脚本」就是这件事的充要条件,
 * 而且它是**声明式数据**,不会因为有人把那个闭包重构成别的形状就失效。
 *
 * ## 反方向同样要钉 —— 但锚点是「验过了」,不是「链路接完了」
 *
 * 只钉「缺 ⟹ 要登记」的话,`EXTENSION_PUBLISH_UNVERIFIED` 里的登记会永久留在代码里:
 * 实测早就做完了,「待实测」还挂在用户界面上。
 *
 * 2026-09-28 把删除的锚点从「链路齐」换成了 `EXTENSION_PUBLISH_VERIFIED_AT`:
 * 链路(上面那三件)**机械可查**,而「填表选择器在真实页面上对不对」**查不出来** ——
 * 只能真发一条。抖音正卡在这段中间(链路接得上,`DOUYIN` 常量块全是猜的),
 * 按旧规则就得删掉告知,界面于是等于说「这条路能用了」。于是三条一起钉:
 *
 * - 链路不齐 ⟹ 必须有告知;
 * - 链路齐但没登记实测日期 ⟹ **仍然必须**有告知;
 * - 登记了实测日期 ⟹ 必须**没有**告知(而登记日期这个动作,只有真发过一条的人做得出来)。
 *
 * 跑:`pnpm vitest run apps/extension/src/background/publishLink.contract.test.ts`
 */

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { creatorUrl } from "./creatorTab";
import { EXTENSION_PUBLISH_UNVERIFIED, EXTENSION_PUBLISH_VERIFIED_AT, extensionPublishNotice, extensionPublishVerifiedAt, hasCapability } from "../../../../packages/core/src/platforms/registry";
import { CHANNELS, type Channel } from "../../../../packages/core/src/types";

interface Manifest {
  host_permissions?: string[];
  content_scripts?: { matches?: string[]; js?: string[]; world?: string }[];
}

const manifest = JSON.parse(
  readFileSync(new URL("../../manifest.json", import.meta.url), "utf8"),
) as Manifest;

/**
 * 某渠道的发布链路,逐件算一遍;返回**缺了什么**的人话清单(空 = 齐了)。
 *
 * ⚠️ 匹配模式按**字面**比对 `${origin}/*`,不实现 match pattern 的通配语义。
 * 这是有意的:真有人写成 `https://*.douyin.com/*`,这里会判成「没覆盖」而红,
 * 逼他来扩这个比对;而一个半对的通配匹配器只会**静默放行**它没想到的形状 ——
 * 那正是这条护栏要防的东西。
 */
function missingLinks(channel: Channel): string[] {
  const publishUrl = creatorUrl(channel, "publish");
  if (!publishUrl) return [`创作页入口(CREATOR_SITES.${channel} 没有 publish 条目)`];
  const pattern = `${new URL(publishUrl).origin}/*`;
  const scripts = manifest.content_scripts ?? [];
  return [
    !(manifest.host_permissions ?? []).includes(pattern) && `manifest 的 host_permissions 不覆盖 ${pattern}`,
    !scripts.some((s) => s.js?.includes("content.js") && s.matches?.includes(pattern)) && `manifest 的 content.js 不注入 ${pattern}`,
    !scripts.some((s) => s.world === "MAIN" && s.matches?.includes(pattern)) && `${pattern} 上没有 MAIN world 身份脚本(ctx.creatorId() 会恒为 null)`,
  ].filter((v): v is string => typeof v === "string");
}

it("链路不齐的渠道:必须登记「待实测」告知", () => {
  for (const channel of CHANNELS) {
    if (!hasCapability(channel, "extensionPublish")) continue;
    const missing = missingLinks(channel);
    if (!missing.length) continue;
    expect(
      extensionPublishNotice(channel),
      `${channel}: extensionPublish 开着,但链路缺 [${missing.join(" / ")}]。` +
        "要么把链路接上,要么在 EXTENSION_PUBLISH_UNVERIFIED 里登记告知 —— " +
        "两件都不做的话,用户点得到一个必然失败的入口,而这里是绿的",
    ).toBeTruthy();
  }
});

/**
 * **驱动删除告知的是「验过了」,不是「链路接完了」**(2026-09-28 改)。
 *
 * 原先写的是「链路齐 ⟹ 强制删登记」,那把两件事当成了一件:链路(入口 / manifest /
 * MAIN world 脚本)**机械可查**,而「填表选择器在真实页面上对不对」**查不出来**,
 * 只能真发一条。抖音正卡在这段中间 —— 链路接得上,选择器全是猜的。
 * 按旧规则就得删掉告知,界面于是等于说「这条路能用了」,而它多半会在填表那步失败。
 */
it("链路齐但没验过 —— 告知仍然必须在(界面不许暗示「能用了」)", () => {
  for (const channel of CHANNELS) {
    if (!hasCapability(channel, "extensionPublish")) continue;
    if (missingLinks(channel).length || extensionPublishVerifiedAt(channel)) continue;
    expect(
      extensionPublishNotice(channel),
      `${channel}: 链路是齐的,但 EXTENSION_PUBLISH_VERIFIED_AT 里没有它 —— ` +
        "要么真机跑一条并登记日期,要么保留「待实测」告知。两件都不做 = 界面在说能用",
    ).toBeTruthy();
  }
});

it("验过了 ⟹ 告知必须删掉(告知不许比事实活得久)", () => {
  // 这条是「『待实测』这种标记不加约束就会永久住下来」的保证:删除由**显式记下实测日期**
  // 驱动,而登记日期这个动作只有真发过一条的人做得出来。
  for (const channel of CHANNELS) {
    const at = extensionPublishVerifiedAt(channel);
    if (!at) continue;
    expect(
      extensionPublishNotice(channel),
      `${channel}: 已登记实测日期 ${at},却还挂着「待实测」告知 —— 界面在撒谎`,
    ).toBeNull();
  }
});

it("登记表与实测表互斥,而且都不许指向不能插件直发的渠道", () => {
  for (const channel of Object.keys(EXTENSION_PUBLISH_UNVERIFIED) as Channel[]) {
    expect(
      extensionPublishVerifiedAt(channel),
      `${channel}: 既登记着「待实测」又登记了实测日期 —— 两者互斥`,
    ).toBeNull();
  }
  for (const channel of Object.keys(EXTENSION_PUBLISH_VERIFIED_AT) as Channel[]) {
    expect(
      hasCapability(channel, "extensionPublish"),
      `${channel}: 登记了插件直发的实测日期,但它根本不支持插件直发`,
    ).toBe(true);
  }
});
