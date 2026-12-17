import { describe, expect, it } from "vitest";
import { pickPublishVersion } from "./capabilities";
it('手动提交对照需要双方协商v7，旧桌面不升级能力',()=>{
 expect(pickPublishVersion(['publish-v6','publish-v7'])).toBe(7);
 expect(pickPublishVersion(['publish-v6'])).toBe(6);
});

// 桌面与扩展**分开分发**,所以版本组合是双向的。这组测试把四种组合都钉住 ——
// 少兜一个方向,表现是「升级了桌面的用户忽然发不了」或「老扩展拿到 v2 去处理视频」。

describe("pickPublishVersion", () => {
  it("新版桌面与插件协商 v4 以支持知乎正文图片", () => {
    expect(pickPublishVersion(["publish-v1", "publish-v2", "publish-v3", "publish-v4"])).toBe(4);
  });
  it("双方支持 v3 时使用 64 KiB 媒体分块", () => {
    expect(pickPublishVersion(["publish-v1", "publish-v2", "publish-v3"])).toBe(3);
  });
  it("桌面同时报 v1 与 v2(新桌面的形态)→ 取 v2", () => {
    expect(pickPublishVersion(["publish-v1", "publish-v2"])).toBe(2);
  });

  it("桌面只报 v1(老桌面)→ 回退到 v1,不是 0", () => {
    // 这条最关键:**新扩展 + 老桌面**必须还能发图文。
    // 认不出 v2 就返 0 的话,用户升级扩展之后反而什么都发不了了。
    expect(pickPublishVersion(["publish-v1"])).toBe(1);
  });

  it("只有 v2 没有 v1 → 仍然取 v2(不因为缺 v1 就退 0)", () => {
    expect(pickPublishVersion(["publish-v2"])).toBe(2);
  });

  it("都没有 / 空 / undefined → 0,什么都不协商", () => {
    // 0 会让桌面认为「没有能发图的插件」—— 比协商上一个不存在的版本安全
    expect(pickPublishVersion([])).toBe(0);
    expect(pickPublishVersion(undefined)).toBe(0);
    expect(pickPublishVersion(["account-v1", "record-v1"])).toBe(0);
  });

  it("与其它能力混在一起也能挑对", () => {
    expect(pickPublishVersion(["account-v1", "publish-v2", "record-v1"])).toBe(2);
    expect(pickPublishVersion(["account-v1", "publish-v1", "record-v1"])).toBe(1);
  });
});

it("v5 声明支持后台核对，仍向旧桌面协商 v4",()=>{
 expect(pickPublishVersion(["publish-v1","publish-v4","publish-v5"])).toBe(5);
 expect(pickPublishVersion(["publish-v1","publish-v4"])).toBe(4);
});

it('小红书视频使用 v8，仍兼容旧桌面协商 v7',()=>{
 expect(pickPublishVersion(['publish-v7','publish-v8'])).toBe(8);
 expect(pickPublishVersion(['publish-v7'])).toBe(7);
});
