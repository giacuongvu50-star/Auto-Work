import { describe, expect, it } from "vitest";
import { deriveReadiness, toHostSnapshot, wizardStepFor, type HostSnapshot, type ReadinessSnapshot } from "./readiness";

const code = "a".repeat(48);
const profile = "https://www.xiaohongshu.com/user/profile/" + "b".repeat(24);
const account = { id: "acc", displayName: "我的小红书", channel: "xiaohongshu" as const, profileUrl: profile, autoDisabled: false };
it('uses native readiness only for the migrated channel', () => {
  const disconnected = status({ online: false, publishReady: false, embeddedChannels: ['zhihu'] });
  const zhihu = { ...account, channel: 'zhihu' as const, profileUrl: 'https://www.zhihu.com/people/test-user' };
  const native = deriveReadiness(publish({ channel: 'zhihu', accounts: [zhihu], status: disconnected }));
  expect(native.browser.ready).toBe(true);
  expect(native.steps.find(s => s.key === 'browser')?.detail).toContain('内置浏览器');
  expect(deriveReadiness(publish({ status: disconnected })).browser.ready).toBe(false);
});

function host(overrides: Partial<HostSnapshot> = {}): HostSnapshot {
  return {
    supported: true,
    hostReady: true,
    registered: true,
    extensionDetected: true,
    browsers: [{ browser: "chrome", label: "Chrome", installed: true, registered: true, extensionIds: ["c".repeat(32)] }],
    ...overrides,
  };
}

function status(overrides: Partial<NonNullable<ReadinessSnapshot["status"]>> = {}): NonNullable<ReadinessSnapshot["status"]> {
  return {
    online: true,
    publishReady: true,
    pairCode: code,
    pairingPersistent: true,
    apiMode: true,
    authenticated: true,
    accountReadSupported: true,
    ...overrides,
  };
}

function publish(overrides: Partial<ReadinessSnapshot> = {}): ReadinessSnapshot {
  return {
    mode: "publish",
    channel: "xiaohongshu",
    status: status(),
    host: host(),
    accounts: [account],
    guideStage: "publish",
    ...overrides,
  };
}

function collect(overrides: Partial<ReadinessSnapshot> = {}): ReadinessSnapshot {
  return {
    mode: "collect",
    channel: "xiaohongshu",
    status: status(),
    host: host(),
    accounts: [account],
    accountId: "acc",
    work: { ready: true, detail: "已发布：这篇作品" },
    accountProfileValid: true,
    ...overrides,
  };
}

describe("发布准备清单", () => {
  it("全部就绪时没有下一个动作，也不声称知道平台登录态", () => {
    const readiness = deriveReadiness(publish());
    expect(readiness.known).toBe(true);
    expect(readiness.ready).toBe(true);
    expect(readiness.nextStep).toBeUndefined();
    expect(readiness.steps.map((step) => step.label)).toEqual(["内容", "素材", "浏览器", "账号"]);
    expect(readiness.account.loginKnown).toBe(false);
    expect(readiness.browser.pairingPersistent).toBe(true);
    expect(wizardStepFor(readiness)).toBe("done");
  });

  it("已注册但浏览器没运行时，下一步是完成一次配对", () => {
    const readiness = deriveReadiness(publish({ status: status({ online: false, publishReady: false }) }));
    expect(readiness.ready).toBe(false);
    expect(readiness.nextStep).toMatchObject({ key: "browser", action: "wizard" });
    expect(readiness.nextStep?.detail).toContain("配对");
    expect(wizardStepFor(readiness)).toBe("pair");
  });

  it("装了插件但没连接浏览器时，向导停在连接浏览器", () => {
    const readiness = deriveReadiness(publish({
      status: status({ online: false, publishReady: false }),
      host: host({ registered: false, extensionDetected: true, browsers: [{ browser: "chrome", label: "Chrome", installed: true, registered: false, extensionIds: ["c".repeat(32)] }] }),
    }));
    expect(readiness.nextStep?.detail).toBe("需要连接浏览器");
    expect(wizardStepFor(readiness)).toBe("connect-host");
  });

  it("连插件都没探测到时，向导先让人安装插件", () => {
    const readiness = deriveReadiness(publish({
      status: status({ online: false, publishReady: false }),
      host: host({ registered: false, extensionDetected: false, browsers: [] }),
    }));
    expect(readiness.nextStep?.detail).toBe("需要先安装 Gravity 插件");
    expect(wizardStepFor(readiness)).toBe("install-extension");
  });

  it("插件在线但发布能力不够时，明确要求更新插件而不是允许发布", () => {
    const readiness = deriveReadiness(publish({ status: status({ publishReady: false }) }));
    expect(readiness.ready).toBe(false);
    expect(readiness.browser.ready).toBe(false);
    expect(readiness.nextStep).toMatchObject({ key: "browser", action: "wizard" });
    expect(readiness.nextStep?.detail).toContain("更新");
    expect(wizardStepFor(readiness)).toBe("update-extension");
  });

  it("没有对应渠道账号时，下一步是去账号中心", () => {
    const readiness = deriveReadiness(publish({ accounts: [] }));
    expect(readiness.nextStep).toMatchObject({ key: "account", action: "accounts" });
    expect(readiness.nextStep?.detail).toContain("还没有");
    expect(readiness.account.ready).toBe(false);
  });

  it("浏览器里没有登录记录时先打开登录页，不假装账号已就绪", () => {
    const readiness = deriveReadiness(publish({ login: { known: true, loggedIn: false } }));
    expect(readiness.nextStep).toMatchObject({ key: "account", action: "login" });
    expect(readiness.nextStep?.detail).toContain("还没有登录");
    expect(readiness.account).toMatchObject({ loginKnown: true, loggedIn: false });
  });

  it("有登录记录时仍说明发布时会再核对具体账号", () => {
    const readiness = deriveReadiness(publish({ login: { known: true, loggedIn: true } }));
    expect(readiness.ready).toBe(true);
    expect(readiness.steps.find((step) => step.key === "account")?.detail).toContain("已有登录记录");
    expect(readiness.account).toMatchObject({ loginKnown: true, loggedIn: true });
  });

  it("登录状态未知时不拦发布，只提示发布时核对", () => {
    const readiness = deriveReadiness(publish());
    expect(readiness.ready).toBe(true);
    expect(readiness.steps.find((step) => step.key === "account")?.detail).toContain("核对登录");
    expect(readiness.account.loginKnown).toBe(false);
  });

  it("素材未完成时先补素材，不在审核和素材之间来回指", () => {
    const readiness = deriveReadiness(publish({ guideStage: "media" }));
    expect(readiness.nextStep).toMatchObject({ key: "media", action: "media" });
    expect(readiness.ready).toBe(false);
  });

  it("素材完成后先审核文案，再谈浏览器和账号", () => {
    const readiness = deriveReadiness(publish({ guideStage: "review", status: status({ online: false, publishReady: false }) }));
    expect(readiness.nextStep).toMatchObject({ key: "content", action: "content" });
    expect(readiness.steps.find((step) => step.key === "media")).toMatchObject({ ready: true, detail: "视频 / 配图已准备" });
  });

  it("账号被停用时不算可用账号", () => {
    const readiness = deriveReadiness(publish({ accounts: [{ ...account, autoDisabled: true }] }));
    expect(readiness.account.ready).toBe(false);
    expect(readiness.nextStep?.key).toBe("account");
  });
});

describe("读取准备清单", () => {
  it("服务端、浏览器、账号、作品都齐了才算就绪", () => {
    const readiness = deriveReadiness(collect());
    expect(readiness.ready).toBe(true);
    expect(readiness.steps.map((step) => step.key)).toEqual(["server", "browser", "account", "work"]);
    expect(readiness.nextStep).toBeUndefined();
  });

  it("服务端没配置时先把人送去设置，不怪插件", () => {
    const readiness = deriveReadiness(collect({ status: status({ apiMode: false, authenticated: false }) }));
    expect(readiness.nextStep).toMatchObject({ key: "server", action: "settings" });
    expect(readiness.steps[0].detail).toContain("还没有连接");
  });

  it("Windows 宿主没注册时不能假装点击读取就能连上", () => {
    const readiness = deriveReadiness(collect({
      status: status({ online: false }),
      host: host({ registered: false, extensionDetected: true }),
    }));
    expect(readiness.browser.ready).toBe(false);
    expect(readiness.nextStep).toMatchObject({ key: "browser", action: "wizard" });
  });

  it("已注册但浏览器没打开时，读取仍可发起，由后台唤起浏览器", () => {
    const readiness = deriveReadiness(collect({ status: status({ online: false }) }));
    expect(readiness.browser.ready).toBe(true);
    expect(readiness.steps.find((step) => step.key === "browser")?.detail).toContain("自动打开浏览器");
    expect(readiness.ready).toBe(true);
  });

  it("没选作品时下一步是选作品", () => {
    const readiness = deriveReadiness(collect({ work: { ready: false, detail: "请选择要读取的作品" } }));
    expect(readiness.nextStep).toMatchObject({ key: "work", action: "work" });
  });

  it("账号主页不合法时先补主页，因为读取要靠它核对身份", () => {
    const readiness = deriveReadiness(collect({ accountProfileValid: false }));
    expect(readiness.nextStep).toMatchObject({ key: "account", action: "account-profile" });
    expect(readiness.nextStep?.detail).toContain("核对身份");
  });

  it("读取前发现浏览器没登录时先登录，登录后会自动继续", () => {
    const readiness = deriveReadiness(collect({ login: { known: true, loggedIn: false } }));
    expect(readiness.nextStep).toMatchObject({ key: "account", action: "login" });
    expect(readiness.nextStep?.detail).toContain("登录后会自动继续");
  });

  it("没有已绑定账号时去账号中心，而不是让人对着空下拉", () => {
    const readiness = deriveReadiness(collect({ accounts: [], accountId: "" }));
    expect(readiness.nextStep).toMatchObject({ key: "account", action: "accounts" });
  });

  it("服务端读取失败时给重新检查，不把空账号当成真的没有账号", () => {
    const readiness = deriveReadiness(collect({ accountsFailed: true }));
    expect(readiness.nextStep).toMatchObject({ key: "account", action: "retry" });
  });
});

describe("宿主状态投影", () => {
  it("保留注册、插件探测与浏览器明细，丢弃命令和路径", () => {
    const snapshot = toHostSnapshot({
      supported: true,
      hostReady: true,
      hostPath: "C:\\Gravity\\host.exe",
      allowedIds: ["d".repeat(32)],
      browsers: [{ browser: "chrome", label: "Chrome", installed: true, registered: true, extensionIds: ["c".repeat(32)] }],
    });
    expect(snapshot).toEqual({
      supported: true,
      hostReady: true,
      registered: true,
      extensionDetected: true,
      browsers: [{ browser: "chrome", label: "Chrome", installed: true, registered: true, extensionIds: ["c".repeat(32)] }],
    });
    expect(JSON.stringify(snapshot)).not.toContain("hostPath");
  });

  it("没有宿主状态时返回 null，界面不编造检测结果", () => {
    expect(toHostSnapshot(undefined)).toBeNull();
    expect(toHostSnapshot({})).toMatchObject({ supported: false, registered: false, extensionDetected: false });
  });
});
