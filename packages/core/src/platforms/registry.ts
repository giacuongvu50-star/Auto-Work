// 引力场 Gravity · 平台适配器注册表(契约层,实现不在此处)
//
// 本期(评审 #177):仅小红书(xhs)在 apps/desktop/src/main/platforms/xiaohongshu.ts
// 有真实实现;其余平台以 stub 返回 "未实现",UI 在 AccountsCenter 显示「即将开放」。
// (2026-09-18 收敛:公众号 / 视频号 / 微博 三条渠道已移出范围,见 docs/27。)
//
// 后续接入:在 packages/core/src/platforms/<channel>.ts 加 stub,
// 然后在 desktop 端 packages/desktop/src/main/platforms/registry.ts
// 把 channel 与具体 adapter class 拼起来。

import type { PlatformAdapter } from "./adapter";
import type { Channel } from "../types";

/**
 * 抽象注册表类型:返回 Adapter 的 channel 信息与「是否真实现」。
 * 真实现的 Adapter 由 desktop 端覆盖;core 端只持有 stub。
 *
 * 避免循环依赖:core 不导入 desktop,所以这里只暴露 PlatformAdapter 形态
 * (实现由 desktop 端 `apps/desktop/src/main/platforms/registry.ts` 提供)。
 */
export interface PlatformAdapterInfo {
  channel: Channel;
  label: string;
  /** 是否已实现(根据 desktop 端 registry 的覆盖) */
  implemented: boolean;
  /** 未实现时的「即将开放」副标题 */
  comingSoonNote?: string;
}

/**
 * 渠道的两种能力,**互相独立**。
 *
 * 拆开之前这里是一个布尔值(`isChannelImplemented`),后果是「能不能采集」被绑死在
 * 「能不能自动化发布」上 —— 抖音/B站的采集本来可以先落地(插件只是在用户已登录的浏览器里
 * 读他自己打开的页面),却因为发布没实现而连账号都绑不上,采集没有入口。
 *
 * - `adapter` —— 桌面端 playwright 驱动 Chrome:登录绑定 / 辅助预填发布 / 读账号指标 / 读评论
 * - `collection` —— 扩展读用户当前打开页面的**可见 DOM**:单作品累计互动指标
 */
export type ChannelCapability = "adapter" | "browserLogin" | "accountStats" | "collection" | "autoPublishAdapter" | "autoPublishExtension" | "extensionPublish";

export interface ChannelCapabilities {
  /** 桌面端 playwright 适配器是否可用 */
  adapter: boolean;
  /**
   * **能不能走「拉起 Chromium + 扫码登录 + cookie 落盘」那条绑定流程**(`adapter.loginAndBind`)。
   *
   * 与 `adapter` 拆开的理由(2026-09-28,抖音接通扫码绑定时暴露):`adapter` 的语义是
   * **整个 playwright 适配器可用** —— 登录绑定 / 预填发布 / 读账号指标 / 读评论。而「能登录」
   * 只是其中第一项,它**不依赖**其余任何一项:登录要的只是「把用户送到登录页、等他登完、
   * 把 cookie 落盘」。
   *
   * 混在一起的后果是真实发生过的:抖音的 `loginAndBind` 明明可以实现(它的门槛与「官方 API
   * 需要企业资质」毫无关系),却因为 `adapter: false` 而**连账号都绑不上**,只能手填主页链接。
   * 而手填的链接是发布时 `expectedAccountId` 的唯一来源,填错一个字符就会在真机上报
   * 「账号不一致」—— 没人会想到问题出在几天前的绑定表单里。
   *
   * 不变量:`adapter ⟹ browserLogin`(有完整适配器必然能登录),反之不成立。
   *
   * ⚠️ **先有实现,再开位**:`loginAndBind` 还是 stub 的渠道,这一位必须是 false ——
   * 否则用户点「绑定」会弹出一个浏览器,然后拿到一句「即将开放」。
   */
  browserLogin: boolean;
  /** 已实现读取账号累计数据；独立于发布、评论等适配器功能。 */
  accountStats: boolean;
  /** 扩展可见页采集是否可用 */
  collection: boolean;
  /**
   * **全自动**发布是否可用(填表 + 点发布,无人值守)。
   *
   * 与 `adapter` 拆开是因为它们**不是一回事**:知乎的 adapter 是通的(能绑定、能读账号
   * 指标、能半自动预填),但全自动发布是**有意不做**的 —— `docs/03-Roadmap.md` 决策 5:
   * 合规必须人工复核,用户在平台上发违禁内容会封号。
   *
   * 拆之前设置页按 `adapter` 渲染自动发布开关,于是知乎也长出了一个「启用知乎自动发布」。
   * 打开它会发生什么:调度器走 `publishNote` → 立刻拿到 stub 的 NOT_READY → `onFailure`
   * 累加 `consecutiveFailures` → **到阈值把账号 `autoDisabled`**。一个跟账号毫无关系的
   * 原因,却按「平台风控」的处置逻辑把账号停用了。
   */
  autoPublishAdapter: boolean;
  /**
   * **插件路径的无人值守发布**是否可用 —— 在**用户自己的浏览器里**代提交(真实指纹、真实登录态、
   * 真实 IP),由调度器到点发起,过程中没有人。
   *
   * 为什么与 `autoPublishAdapter` 分开:执行器不同、失败面不同、**风控特征不同**。合成一位的
   * 后果就是上面那段记着的坑 —— 开关打开了却没有实现,账号被停用。
   *
   * ⚠️ **先有实现,再开位**:实现落地并**真机验过**之后才把它置 true(docs/41 §3.5)。
   * 位为 true 而执行器没接通时,任务会撞在没实现的路径上、累加失败,最后 `autoDisabled`。
   */
  autoPublishExtension: boolean;
  /**
   * **插件直发**是否可用:用户在 Gravity 上核对并点确认,之后由扩展在**用户自己的
   * 浏览器**里填表、上传、提交。
   *
   * 与 `autoPublish` 的区别不是实现细节,而是**把关点在哪**(PRD v0.5:把关前移到审核,
   * 自动化只发生在审核之后):
   * - `autoPublish` —— 审核通过即入队,`publisher.ts` 的 tick 无人值守地跑(playwright)
   * - `extensionPublish` —— 每次发布都要**用户点一次确认按钮**,扩展随后代提交
   *
   * 两者也不能互相推导:小红书两条都通;知乎**只有**后者(它的 `publishNote` 是 stub,
   * 而插件那条只需要一套填表逻辑)。
   *
   * ⚠️ 与 `PUBLISH_CONSTRAINTS`(协议层)是**同一件事的两面** —— 那边给校验用,这边给 UI 看。
   * `registry.test.ts` 有一条盯着两者一致;不一致会让「界面能点、服务端 400」。
   */
  extensionPublish: boolean;
  /** 逐能力的「为什么还不能用」;某能力为 `true` 时对应项应为空 */
  note: { adapter?: string; browserLogin?: string; collection?: string; autoPublishAdapter?: string; autoPublishExtension?: string; extensionPublish?: string };
}

/**
 * 「哪些渠道能做什么」的**唯一出处** —— 别在页面里再写一份 `channel === "xiaohongshu"`
 * 之类的判断(那种写法每接一个渠道就要改一处,必漏)。
 *
 * 2026-09-21:知乎接通(绑定 / 账号指标 / 单条指标 / 评论 / 想法与文章的辅助预填),
 * 两种能力都通。**注意「回答」形态仍未支持**(需要先定「目标问题从哪来」)。
 * 2026-09-22:抖音/B站接通**采集**,适配器仍未实现 —— 所以是 `collection: true, adapter: false`。
 */
export const CHANNEL_CAPABILITIES: Record<Channel, ChannelCapabilities> = {
  xiaohongshu: {
    adapter: true,
    browserLogin: true,
    accountStats: true,
    collection: true,
    autoPublishAdapter: true,
    // 插件路径的队列化发布(无人值守)接通
    autoPublishExtension: true,
    extensionPublish: true,
    note: {},
  },
  zhihu: {
    adapter: true,
    browserLogin: true,
    accountStats: true,
    collection: true,
    // 队列化的无人值守发布:知乎的 publishNote 是 stub,这条路暂时不通。
    // (注意别拿「合规必须人工复核」当理由 —— 那条口径已被 PRD v0.5 反转,见 docs/27)
    autoPublishAdapter: false,
    // 队列化的无人值守发布**走插件路径**:在用户自己的浏览器里代提交(2026-09-24 接通)。
    // playwright 那条是 stub,按「先有实现再开位」,它的位保持 false。
    autoPublishExtension: true,
    // 插件直发:**通**。用户在面板上核对并点确认,扩展在用户自己的浏览器里代提交。
    extensionPublish: true,
    note: {
      autoPublishAdapter: "知乎的 publishNote 是 stub,这条路不通",
    },
  },
  bilibili: {
    adapter: false,
    // 扫码绑定已获得真实账号记录和本地登录档案；账号累计数据读取独立开放。
    browserLogin: true,
    accountStats: true,
    collection: true,
    autoPublishAdapter: false,
    // 真实提交仍被平台验证拦截；完成端到端验收前只开放交互发布。
    autoPublishExtension: false,
    extensionPublish: true,
    note: {
      adapter: "B站视频上传链路长(分片 + 转码),需要单独实现视频上传步骤",
      autoPublishExtension: "支持插件辅助发布；无人值守尚未通过完整验收，暂不开放自动发布。平台可能要求本人验证。",
    },
  },
  douyin: {
    adapter: false,
    // 扫码绑定 2026-09-28 接通(实机:未登录 `/` 出二维码 → 登录后跳 `/creator-micro/home`)。
    // `adapter` 仍为 false:预填发布 / 读评论还是 stub；账号累计数据用独立能力位。
    browserLogin: true,
    accountStats: true,
    collection: true,
    autoPublishAdapter: false,
    autoPublishExtension: false,
    // 插件直发:**只覆盖图文**(2026-09-22,docs/39 P1-t)。视频那条要扩发布载荷
    // (现在是图文形状),见 docs/39 的 A5/A6 —— 那之前不要把它当成「抖音能发了」。
    extensionPublish: true,
    note: {
      adapter: "抖音的预填发布 / 读评论还没接;扫码绑定和账号累计数据读取已通。发布走「通过插件发布」(图文)",
      autoPublishExtension: "支持插件辅助发布；无人值守尚未通过完整验收，暂不开放自动发布。平台可能要求本人验证。",
    },
  },
};

/**
 * 某个渠道的某项能力是否可用(UI 用它决定能不能绑定 / 发布 / 采集)。
 *
 * 未知渠道**返回 false**(fail-closed)—— 渠道值来自数据库,理论上不该有表外的值,
 * 但这里判成「能用」的代价是用户点进一个必然报错的流程,判成「不能用」只是少显示个入口。
 */
export function hasCapability(channel: Channel, cap: ChannelCapability): boolean {
  return CHANNEL_CAPABILITIES[channel]?.[cap] === true;
}

/**
 * **`extensionPublish` 位开了、链路还没接完**的渠道 —— 值是**给用户看的那句告知**。
 *
 * ## 为什么要有这张表
 *
 * 2026-09-28 查出来的事实(`docs/39` 文首那条订正):抖音的 `extensionPublish` 是 `true`,
 * 于是任务详情与评审中心都给得出「通过插件发布」入口,而链路**第一步就断** ——
 * 创作页入口没登记(扩展的 `CREATOR_SITES` 里没有抖音)、manifest 不覆盖 `creator.douyin.com`、
 * 登录身份的读法不存在。用户点得到,而且**必然失败**。
 *
 * 能力位与链路不一致这件事本仓库已经犯过三次(`docs/39` §5.2 那三个 commit,都在采集面板),
 * 每次的共同点都是「能力表改了,没人盯着 UI 有没有真按能力走」。这次换到了发布面板,
 * 而且更隐蔽:**位是对的,缺的是位背后那条链路**。
 *
 * ## 为什么不是把位关掉
 *
 * 2026-09-28 Owner 决定:位留着,在面板上明示。理由是 `prepare` 那道身份闸门是**失败安全**的
 * (读不到身份就停,不会乱发),所以留着的代价只是「点了会停」;而关位要连带摘掉
 * `PUBLISH_CONSTRAINTS.douyin`(`registry.test.ts` 盯着两张表一致),改动更大。
 * **代价是用户会看到一个点得到、必然停下的入口 —— 所以这句告知是那个决定的前提,不是附赠。**
 *
 * ## 这张表会自己过期
 *
 * 护栏测试(`apps/extension/src/background/publishLink.contract.test.ts`)是**双向**的,
 * 而驱动删除的是 `EXTENSION_PUBLISH_VERIFIED_AT`,**不是**「链路接完了没有」:
 *
 * - 位为 true 而链路不齐 ⟹ 这里**必须**有登记;
 * - 链路齐了但还没实测 ⟹ 这里**仍然必须**有登记(界面不许暗示「能用了」);
 * - 登记过实测日期 ⟹ 这里**必须没有**登记(验过了还挂告知 = 界面在撒谎)。
 *
 * 最后那条是「告知不会永久住下来」的保证。**2026-09-28 改成这样**:原先第二条写的是
 * 「链路齐了就强制删登记」,而那把两件事当成了一件 —— 抖音的创作页入口与身份读法接通之后
 * 链路就算齐,可 `douyin-publish.ts` 里的**填表选择器仍然全是猜的**(文件头自己写着)。
 * 按旧规则就得删掉告知,于是界面等于说「这条路能用了」,而它多半会在填表那步失败。
 * 「链路接得上」与「真机上跑通过」是两件事,拆开之后各自锚在自己的证据上。
 *
 * ⚠️ **文案只有这一处**。面板直接渲染它,不要在 UI 里另写一遍(两处各写一遍必漂,
 * 漂了就是界面在撒谎)。
 */
export const EXTENSION_PUBLISH_UNVERIFIED: Partial<Record<Channel, string>> = {
  bilibili: "B站视频上传与投稿表单已按真实页面接入，提交和回执仍在验证中。请先核对视频、分区与创作声明。",
  // 2026-09-28 订正:创作页入口与登录身份的读法**都已经接上并实机取证**,所以失败点
  // 不再是「打不开创作页」,而是**填表那一步** —— `douyin-publish.ts` 的选择器仍是推测。
  // 文案跟着事实走:说错失败点会让用户去查一个已经不存在的问题。
  douyin:
    "抖音这条插件直发还没真机发成过一条:能打开创作页、能核对登录账号,但**填表用的选择器**" +
    "仍是推测。点发布会在填写或核对那一步停下并说清原因,不会把错内容发出去 —— " +
    "现在要发请在浏览器里手动发布,再用下方「手动发布与链接补录」登记链接。",
};

/**
 * 这条插件直发**在真机上跑通过**的日期(`YYYY-MM-DD`);没验过的渠道不出现在表里。
 *
 * 它是 `EXTENSION_PUBLISH_UNVERIFIED` 的**反面**,两者互斥 —— 护栏钉着:登记了实测日期
 * 就必须删掉「待实测」告知,反之亦然。
 *
 * ## 为什么要单独记,而不是用「链路接完了」代替
 *
 * 链路(创作页入口 / manifest 覆盖 / MAIN world 身份脚本)是**机械可查**的,而
 * 「填表选择器在真实页面上对不对」**查不出来** —— 只能真发一条。两者拉开的那段时间里
 * (抖音 2026-09-28 正处在这里:链路接得上,选择器全是猜的),界面必须仍然说实话。
 *
 * ## 记的是什么
 *
 * 「用这条路**真的发出去过一条**」。不是「打开了创作页」,也不是「填表没报错」——
 * 那两件都可能在内容错位的情况下成立(`check` 逐字核对就是为这个),而这条日期的意思是
 * **有一条真作品因此出现在平台上**。
 */
export const EXTENSION_PUBLISH_VERIFIED_AT: Partial<Record<Channel, string>> = {
  // 小红书:插件直发是最早跑通的一条
  xiaohongshu: "2026-09-22",
  // 知乎:2026-09-23 首次发出,2026-09-24 无人值守整条跑通(docs/41 §8.2/§8.4)
  zhihu: "2026-09-23",
};

/** 这条插件直发真机验过没有(验过返日期,没验过返 null;未知渠道同样 null) */
export function extensionPublishVerifiedAt(channel: Channel): string | null {
  const at = Object.hasOwn(EXTENSION_PUBLISH_VERIFIED_AT, channel)
    ? EXTENSION_PUBLISH_VERIFIED_AT[channel]
    : undefined;
  return typeof at === "string" && at ? at : null;
}

/**
 * 该渠道的插件直发要不要挂「待实测」告知;不需要则返 null。
 *
 * 用 `Object.hasOwn` 而不是直接索引:渠道值来自数据库,`__proto__` 这种键直接索引会
 * 拿到 `Object.prototype`(一个**真值**),于是面板会挂出一条 `[object Object]` 的告知。
 * 与 `hasCapability` 的 fail-closed 是同一个理由。
 */
export function extensionPublishNotice(channel: Channel): string | null {
  const notice = Object.hasOwn(EXTENSION_PUBLISH_UNVERIFIED, channel)
    ? EXTENSION_PUBLISH_UNVERIFIED[channel]
    : undefined;
  return typeof notice === "string" && notice ? notice : null;
}

/**
 * 某渠道的自动发布**是否真的该跑** —— 能力闸门与设置值的合取。
 *
 * 放 core 而不是让调用点各写一遍,是因为它有**三个消费者**(publisher 的调度 tick、
 * ipc 的设置回读、healthCheck 的全局开关),而且判据必须一致 —— 一处说「开着」、
 * 另一处实际不跑,就是界面在撒谎。
 *
 * **闸门排在设置之前**:设置键可能是历史遗留(用户在前端还能看到那个开关时打开过),
 * 「用户开过」不等于「这个渠道支持」。少了这道闸,排队的任务会一次次撞在 `publishNote`
 * 的 stub 上,`onFailure` 累加失败次数,最终把一个完全正常的账号自动停用掉 ——
 * 而失败原因和账号本身毫无关系。
 *
 * 设置值用 `string | null | undefined` 而不是布尔:调用方直接把它从设置表里读出来的
 * 原始字符串传进来,免得每个调用点自己写一遍 `=== "1"`(写错一处就静默不生效)。
 */
export function autoPublishAllowed(
  channel: Channel,
  settingValue: string | null | undefined,
): boolean {
  return adapterAutoPublishAllowed(channel, settingValue);
}

/**
 * **桌面 playwright** 那条无人值守发布该不该跑(能力位 + **该渠道**的开关)。
 *
 * 名字带上执行器是有意的:上一版叫 `autoPublishAllowed`,而它其实只判其中一条路 ——
 * 加插件路径时若沿用这个名字,「哪条路」就会在调用点悄悄变得含糊(已把唯一入口拆开)。
 */
export function adapterAutoPublishAllowed(
  channel: Channel,
  settingValue: string | null | undefined,
): boolean {
  return hasCapability(channel, "autoPublishAdapter") && settingValue === "1";
}

/**
 * **插件路径**那条无人值守发布该不该跑(能力位 + 该渠道的开关)。
 *
 * 开关与同意记录都是**逐渠道**共用同一份(`auto_publish_<渠道>` / `risk_consent_<渠道>`):
 * 用户同意的是「这个渠道可以无人值守发」,不该因为换了个执行器就再问一遍。
 */
export function extensionAutoPublishAllowed(
  channel: Channel,
  settingValue: string | null | undefined,
): boolean {
  return hasCapability(channel, "autoPublishExtension") && settingValue === "1";
}

/**
 * 这个渠道的无人值守发布**开着没有** —— 不问走哪条路,两条任一可用即算。
 *
 * 给**界面**用:开关该显示成开还是关、徽章该不该亮。用 `adapterAutoPublishAllowed` 回答
 * 这个问题是错的 —— 知乎的 adapter 位是 `false`(那条是 stub),于是「自动发布」页上
 * 知乎的开关**永远显示成关着**:用户打开它、设置里确实写进了 `auto_publish_zhihu=1`、
 * 调度器也真的在发,而界面 5 秒后把开关弹回「关」。**界面在撒谎,而且撒的是反向的谎**
 * (2026-09-24 实机:知乎无人值守发成功,同一时刻页面显示它没开)。
 *
 * 执行器层面的判据仍然各归各的(`adapterAutoPublishAllowed` / `extensionAutoPublishAllowed`)
 * —— 调度器要知道走哪条路,界面不需要。
 */
export function unattendedAutoPublishAllowed(
  channel: Channel,
  settingValue: string | null | undefined,
): boolean {
  return unattendedExecutorOf(channel) !== null && settingValue === "1";
}

/**
 * 这个渠道的无人值守发布**走哪个执行器**;没有可用实现时返 `null`(调度器就不该拣它)。
 *
 * 两者都可用时优先插件：与交互发布复用用户浏览器的登录会话和回执链路。
 * 仅影响新入队任务；已保存任务仍按 payload.dispatch 执行，不自动迁移或重投。
 */
export function unattendedExecutorOf(channel: Channel): "adapter" | "extension" | null {
  if (hasCapability(channel, "autoPublishExtension")) return "extension";
  if (hasCapability(channel, "autoPublishAdapter")) return "adapter";
  return null;
}

/** core 端只暴露契约类型;具体 Adapter 实例由 desktop 端 getAdapter(channel) 注入 */
export type CorePlatformAdapters = Record<Channel, PlatformAdapter | null>;
