import { describe, expect, it } from "vitest";
import {
  consentState,
  formatConsentRecord,
  parseConsentRecord,
  isConsentStale,
  needsConsent,
  parseNoticeRef,
  riskNoticeRef,
} from "./consent";

// 三处闸门(publisher 发布硬拦 / ReviewCenter 弹窗 / AccountsCenter Badge)共用这套判定。
// publisher 本身没法写单测(它顶层 import electron 与 playwright),所以**判定逻辑
// 全部收在 core 并用这里覆盖** —— 这是那三处唯一的回归保护。

describe("riskNoticeRef:落库格式", () => {
  it("是「编号@版本」", () => {
    // 这条是**版本升级的哨兵**:改 RISK_NOTICE.version 会让它红。
    // 那是要的提醒 —— 改版本号 = 要求全体重签,顺带记得回来改这条断言。
    expect(riskNoticeRef()).toBe("GRAVITY-AUTOPUB-RA-001@v2.1");
  });
});

describe("isConsentStale:判过期", () => {
  it("版本未知(null / undefined)一律**不算**过期", () => {
    // 老账号(2026-09-22 之前签的)只有时间戳、没有版本。他们当年看到的就是
    // 当时的文书,不能因为我们现在开始记版本就把他们全拦一次 —— 这条是那个决定的回归门禁。
    expect(isConsentStale(null)).toBe(false);
    expect(isConsentStale(undefined)).toBe(false);
    expect(isConsentStale("")).toBe(false);
  });

  it("签的就是现行版本 → 不过期", () => {
    expect(isConsentStale(riskNoticeRef())).toBe(false);
  });

  it("签的是**本告知书的旧版** → 过期", () => {
    expect(isConsentStale("GRAVITY-AUTOPUB-RA-001@v1.0")).toBe(true);
  });

  it("签的是**另一份**告知书 → 过期", () => {
    // 这条钉住「组合串里必须带编号」的理由。若哪天有人把实现简化成只比 version,
    // 别的文书的同名版本号会被误判成「已同意」—— 这条会红。
    expect(isConsentStale("GRAVITY-OTHER-NOTICE-002@v2.1")).toBe(true);
  });

  it("裸版本号不算数(绕过 helper 手拼的会被判过期)", () => {
    // 落库只该走 riskNoticeRef()。有人手写 "v2.1" 时,宁可按「没签过」处理,
    // 也不要放行一个来路不明的值。
    expect(isConsentStale("v2.1")).toBe(true);
  });
});

describe("consentState:三态", () => {
  it("没同意过 → never", () => {
    expect(consentState({ consentAt: null })).toBe("never");
    expect(consentState({ consentAt: null, consentVersion: null })).toBe("never");
  });

  it("签了旧版 → stale(要重新确认,不是从未同意)", () => {
    expect(consentState({ consentAt: 1, consentVersion: "GRAVITY-AUTOPUB-RA-001@v1.0" })).toBe("stale");
  });

  it("签了现行版本 → ok", () => {
    expect(consentState({ consentAt: 1, consentVersion: riskNoticeRef() })).toBe("ok");
  });

  it("有时间戳但版本未知 → ok(**不**判 stale,也不判 never)", () => {
    expect(consentState({ consentAt: 1 })).toBe("ok");
    expect(consentState({ consentAt: 1, consentVersion: null })).toBe("ok");
  });

  it("consentAt 用严格 null:0 算「已同意」", () => {
    // 旧代码里三种写法并存(`!consentAt` / `=== null` / `!== null`),在 0 上会给出
    // 相反结论。0 实际不会出现,但口径写死一处,别留给下一个人猜。
    expect(consentState({ consentAt: 0, consentVersion: riskNoticeRef() })).toBe("ok");
  });
});

describe("needsConsent:闸门该不该拦", () => {
  it("never / stale 都为 true,ok 为 false", () => {
    expect(needsConsent({ consentAt: null })).toBe(true);
    expect(needsConsent({ consentAt: 1, consentVersion: "GRAVITY-AUTOPUB-RA-001@v1.0" })).toBe(true);
    expect(needsConsent({ consentAt: 1, consentVersion: riskNoticeRef() })).toBe(false);
    // 老账号放行 —— 「不打扰已有账号」是这次明确拍的决定
    expect(needsConsent({ consentAt: 1, consentVersion: null })).toBe(false);
  });
});

describe("parseNoticeRef:展示用解析", () => {
  it("拆成编号与版本", () => {
    expect(parseNoticeRef("GRAVITY-AUTOPUB-RA-001@v2.1")).toEqual({
      id: "GRAVITY-AUTOPUB-RA-001",
      version: "v2.1",
    });
  });

  it("版本号里再有 @ 也不截断(只按第一个 @ 分)", () => {
    expect(parseNoticeRef("ID@v1@x")).toEqual({ id: "ID", version: "v1@x" });
  });

  it("解析不了就返 null,不猜", () => {
    expect(parseNoticeRef("v2.1")).toBeNull();
    expect(parseNoticeRef("@v2.1")).toBeNull();
    expect(parseNoticeRef("ID@")).toBeNull();
  });
});

describe("consent record:设置页存的同意记录", () => {
  // settings 里存的是 `<ISO>|<编号>@<版本>`。与账号侧的 consent_version 是两个存储位置、
  // 同一套语义:时间与版本必须一起写,「有戳无版本」= 版本未知 = 不会被重新征求。
  it("组装 → 解析 往返一致", () => {
    const at = new Date(2026, 8, 22, 10, 46).getTime();
    const raw = formatConsentRecord(at, riskNoticeRef());
    expect(parseConsentRecord(raw)).toEqual({ at, version: riskNoticeRef() });
  });

  it("老值(裸 ISO、没有版本)解析成 version=null,而不是解析失败", () => {
    // 2026-09-22 之前写进去的就是裸 ISO。要能读出来 —— 读成 null 的话
    // 用户会被当成「从没同意过」再弹一次;读成 version:null 才是「版本未知、不打扰」。
    const at = new Date(2026, 8, 22, 10, 46).getTime();
    expect(parseConsentRecord(new Date(at).toISOString())).toEqual({ at, version: null });
  });

  it("空值 / 垃圾值一律返 null(当作没同意过,宁严勿松)", () => {
    expect(parseConsentRecord(null)).toBeNull();
    expect(parseConsentRecord(undefined)).toBeNull();
    expect(parseConsentRecord("")).toBeNull();
    expect(parseConsentRecord("不是时间")).toBeNull();
    expect(parseConsentRecord("不是时间|ID@v1")).toBeNull();
  });

  it("竖线后面是空的 → version 为 null,不产生空字符串版本", () => {
    const at = new Date(2026, 8, 22, 10, 46).getTime();
    expect(parseConsentRecord(`${new Date(at).toISOString()}|`)).toEqual({ at, version: null });
  });
});
