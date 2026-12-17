import { describe, expect, it } from "vitest";
import { CHANNEL_CAPABILITIES, EXTENSION_PUBLISH_UNVERIFIED, adapterAutoPublishAllowed, extensionPublishNotice, hasCapability, unattendedAutoPublishAllowed, unattendedExecutorOf } from "./registry";
import { canExtensionPublish } from "../publishing/schedule/extension-publish";
import { CHANNELS, type Channel } from "../types";

describe("渠道能力表", () => {
  it("四个渠道都有条目(漏一个 = 能力判断静默返 false)", () => {
    for (const c of CHANNELS) {
      expect(CHANNEL_CAPABILITIES[c], `${c} 缺能力条目`).toBeTruthy();
    }
  });

  /**
   * 不变量:**能全自动发布 ⇒ 必须先有适配器**。
   *
   * 没有适配器就没有 `publishNote` 可调,自动发布只能是空转。这条挡的是「有人给某个
   * stub 渠道把 autoPublish 打开」——那会让排队任务撞在 stub 上,把账号推过失败阈值停用。
   */
  it("autoPublishAdapter 为真的渠道,adapter 必须也为真", () => {
    for (const c of CHANNELS) {
      if (CHANNEL_CAPABILITIES[c].autoPublishAdapter) {
        expect(CHANNEL_CAPABILITIES[c].adapter, `${c} 没有适配器却开了全自动发布`).toBe(true);
      }
    }
  });

  it("抖音 / B站:能采集,但 playwright 适配器都还没实现(拆轴的初衷)", () => {
    for (const c of ["douyin", "bilibili"] as const) {
      expect(hasCapability(c, "collection"), `${c} 应当能采集`).toBe(true);
      expect(hasCapability(c, "adapter"), `${c} 的适配器还没实现`).toBe(false);
    }
  });

  /**
   * 「能登录」与「适配器可用」是两件事(2026-09-28 拆开)。
   *
   * 抖音是这条拆分的由来:它的 `loginAndBind` 已经实现(实机验过登录形态),而预填发布 /
   * 读账号指标 / 读评论都还是 stub。合在一位上的后果是它**连账号都绑不上**,只能手填主页
   * 链接 —— 而那个链接是发布时 `expectedAccountId` 的唯一来源,填错一个字符就会在真机上
   * 报「账号不一致」。
   */
  it("browserLogin 与 adapter 分开:抖音和 B站可尝试扫码绑定,完整适配器仍未实现", () => {
    expect(hasCapability("douyin", "browserLogin"), "抖音的扫码绑定已接通").toBe(true);
    expect(hasCapability("douyin", "adapter"), "预填 / 读指标 / 读评论仍是 stub").toBe(false);
    expect(hasCapability("bilibili", "browserLogin")).toBe(true);
    expect(hasCapability("bilibili", "adapter")).toBe(false);
  });

  it("不变量:adapter 为真 ⟹ browserLogin 必为真(有完整适配器必然能登录)", () => {
    for (const c of CHANNELS) {
      if (CHANNEL_CAPABILITIES[c].adapter) {
        expect(CHANNEL_CAPABILITIES[c].browserLogin, `${c} 有适配器却说不能登录`).toBe(true);
      }
    }
  });

  /**
   * `extensionPublish` 与协议层的 `PUBLISH_CONSTRAINTS` 是**同一件事的两面**:
   * 一个给 UI 判断「要不要渲染发布面板」,一个给校验判断「按哪套规则」。
   *
   * 两边不一致的表现是**界面能点、服务端 400** —— 用户看到的是一句和按钮对不上的报错,
   * 而且不会有人立刻意识到是两张表漂了。这条测试就是防那个。
   */
  it("extensionPublish 与协议层的约束表一致", () => {
    for (const c of CHANNELS) {
      expect(
        hasCapability(c, "extensionPublish"),
        `${c}: 能力位与 PUBLISH_CONSTRAINTS 不一致 —— 界面能点但服务端会拒`,
      ).toBe(canExtensionPublish(c));
    }
  });

  /**
   * 「位开了但链路没接完」的登记**只对能插件直发的渠道有意义**。
   *
   * 给一个 `extensionPublish: false` 的渠道登记告知,等于给一个根本不存在的入口配文案:
   * 它永远不会被渲染,而下一个人读到它会以为那条路快通了。
   *
   * ⚠️ 这条**不管链路到底齐不齐** —— 那要读扩展的 `CREATOR_SITES` 与 manifest,core 读不到
   * (也不该反向依赖扩展)。那半边在 `apps/extension/src/background/publishLink.contract.test.ts`,
   * 而且是**双向**的:链路齐了会强制删掉这里的登记。
   */
  it("未验证登记只出现在能插件直发的渠道上", () => {
    for (const c of Object.keys(EXTENSION_PUBLISH_UNVERIFIED) as Channel[]) {
      expect(
        hasCapability(c, "extensionPublish"),
        `${c} 不支持插件直发,却登记了「待实测」告知 —— 这条告知永远不会被渲染`,
      ).toBe(true);
    }
  });

  it("未验证告知:未知渠道与原型链上的键一律返 null", () => {
    // 直接索引 `__proto__` 会拿到 Object.prototype(真值),面板就会挂出一条
    // `[object Object]` 的告知 —— 与上面 fail-closed 那条是同一个理由
    for (const bogus of ["weibo", "__proto__", "constructor", "toString", ""]) {
      expect(extensionPublishNotice(bogus as Channel), `${bogus} 不该拿到告知文案`).toBeNull();
    }
  });

  it("未知渠道一律 false(fail-closed)", () => {
    // 渠道值来自数据库,理论上不该有表外的值;判成「能用」的代价是用户点进一个
    // 必然报错的流程,判成「不能用」只是少显示个入口
    for (const bogus of ["weibo", "__proto__", "constructor", "toString", ""]) {
      expect(hasCapability(bogus as Channel, "adapter"), `${bogus} 不该被判为可用`).toBe(false);
      expect(hasCapability(bogus as Channel, "autoPublishAdapter")).toBe(false);
      expect(hasCapability(bogus as Channel, "autoPublishExtension")).toBe(false);
    }
  });
});

/**
 * `autoPublishAllowed` —— 自动发布到底该不该跑。
 *
 * 这条锁的是一个真实事故(2026-09-22):设置页按 `adapter` 渲染自动发布开关,于是知乎
 * 也长出了一个。打开它之后,调度器走 `publishNote` → 立刻拿到 stub 的 NOT_READY →
 * `onFailure` 累加 `consecutiveFailures` → 到阈值把账号 `autoDisabled`。
 * **一个跟账号毫无关系的原因,却按「平台风控」的处置逻辑把账号停用了。**
 */
describe("adapterAutoPublishAllowed(能力闸门 + 设置值)", () => {
  it("能力不支持时,设置里写「开」也不能跑", () => {
    // 这就是那个事故的形状:设置键可能是历史遗留 —— 用户在前端还能看到那个开关时打开过,
    // 键就一直留在设置表里。光看设置值会以为「开着」。
    expect(adapterAutoPublishAllowed("zhihu", "1")).toBe(false);
    expect(adapterAutoPublishAllowed("bilibili", "1")).toBe(false);
    expect(adapterAutoPublishAllowed("douyin", "1")).toBe(false);
  });

  it("知乎全自动是有意不做的 —— 半自动预填才是它的口径", () => {
    expect(hasCapability("zhihu", "adapter"), "知乎的适配器是通的").toBe(true);
    expect(hasCapability("zhihu", "autoPublishAdapter"), "playwright 那条全自动不做").toBe(false);
    // 队列化的无人值守**走插件路径**(2026-09-24 接通并开位)
    expect(hasCapability("zhihu", "autoPublishExtension"), "知乎的无人值守只有插件这条路").toBe(true);
  });

  it("支持的渠道:只有设置值恰好是 \"1\" 才跑", () => {
    expect(adapterAutoPublishAllowed("xiaohongshu", "1")).toBe(true);
    // 其余一律不跑 —— 空串 / "0" / null / undefined 都不能被当成「开」
    for (const v of ["0", "", null, undefined, "true", "yes"]) {
      expect(adapterAutoPublishAllowed("xiaohongshu", v), `${String(v)} 不该被当成开启`).toBe(false);
    }
  });
});

/**
 * 两条无人值守路径**分开记**(2026-09-24):执行器不同、失败面不同、风控特征不同。
 * 合成一位的后果是「开关打开了却没有实现」—— 排队任务撞上去,把账号推过失败阈值停用。
 */
describe("unattendedExecutorOf —— 这个渠道的无人值守走哪条路", () => {
  it("两者都通时优先 extension;一条都不通就是 null(调度器不该拣它)", () => {
    // 小红书新建排期复用插件发布链路与用户浏览器会话
    expect(unattendedExecutorOf("xiaohongshu")).toBe("extension");
    // 知乎只有插件那条 → 走 extension
    expect(unattendedExecutorOf("zhihu")).toBe("extension");
    // B站、抖音保留交互发布，完整验收前不开放无人值守。
    expect(unattendedExecutorOf("douyin")).toBeNull();
    expect(unattendedExecutorOf("bilibili")).toBeNull();
  });

  /**
   * 界面问的是「开着没有」,不是「走哪条路」。用 adapter 那条去回答会把知乎答反:
   * 它的 adapter 位是 false,于是开关永远显示成关着 —— 而调度器正在照常发
   * (2026-09-24 实机)。
   */
  it("unattendedAutoPublishAllowed:只有插件那条路的渠道,开关开着就该是「开」", () => {
    expect(unattendedAutoPublishAllowed("zhihu", "1")).toBe(true);
    expect(adapterAutoPublishAllowed("zhihu", "1"), "知乎的 playwright 那条是 stub").toBe(false);
    expect(unattendedAutoPublishAllowed("xiaohongshu", "1")).toBe(true);
    // 关着就是关着;没有任何执行器的渠道,设置里留着历史值也不算开
    expect(unattendedAutoPublishAllowed("zhihu", "0")).toBe(false);
    expect(unattendedAutoPublishAllowed("zhihu", null)).toBe(false);
    expect(unattendedAutoPublishAllowed("douyin", "1")).toBe(false);
    expect(unattendedAutoPublishAllowed("bilibili", "1")).toBe(false);
    expect(unattendedAutoPublishAllowed("bilibili", "0")).toBe(false);
  });

  it("开位的前提:adapter 那条要有适配器,extension 那条要有插件直发", () => {
    for (const c of CHANNELS) {
      if (hasCapability(c, "autoPublishAdapter")) {
        expect(hasCapability(c, "adapter"), `${c} 没有适配器却开了 playwright 无人值守`).toBe(true);
      }
      if (hasCapability(c, "autoPublishExtension")) {
        expect(hasCapability(c, "extensionPublish"), `${c} 连插件直发都没有,却开了插件无人值守`).toBe(true);
      }
    }
  });
});
