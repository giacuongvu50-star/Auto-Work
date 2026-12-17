import { CHANNEL_LABELS, idParserFor, type Channel, type GuideStage, type MediaAccount } from "@gravity/core";

/**
 * 发布 / 读取前的用户级准备状态(docs/51 Phase A)。
 *
 * 这里只做**展示层**聚合:宿主、插件、账号原本分散在三个 IPC 里，各自说各自的状态。
 * 聚合后只回答两个问题 —— 现在缺哪一项、点哪个按钮能补上。内部状态(phase / adapter /
 * 宿主)不进步骤文案，只在向导的高级说明里出现。
 */

export type ReadinessMode = "publish" | "collect";

export type ReadinessStepKey = "content" | "media" | "server" | "browser" | "account" | "work";

export type ReadinessAction =
  | "content"
  | "media"
  | "wizard"
  | "accounts"
  | "settings"
  | "work"
  | "account-select"
  | "account-profile"
  | "login"
  | "retry";

export interface ReadinessStep {
  key: ReadinessStepKey;
  label: string;
  detail: string;
  ready: boolean;
  action?: ReadinessAction;
}

export interface HostBrowserSnapshot {
  browser: string;
  label: string;
  installed: boolean;
  registered: boolean;
  extensionIds: string[];
}

/** 主进程 NativeHostStatus 的渲染层投影，不把 reg.exe / 路径带进普通文案。 */
export interface HostSnapshot {
  supported: boolean;
  hostReady: boolean;
  registered: boolean;
  extensionDetected: boolean;
  browsers: HostBrowserSnapshot[];
}

export interface ConnectionStatusSnapshot {
  embeddedChannels?: string[];
  embeddedPublishChannels?: string[];
  online: boolean;
  publishReady: boolean;
  pairCode: string;
  /** 本机是否安全记住了这台浏览器；false 时配对码只在本次运行有效。 */
  pairingPersistent?: boolean;
  apiMode: boolean;
  authenticated: boolean;
  accountReadSupported?: boolean;
  accountReadMessage?: string;
  error?: string;
}

export interface ReadinessSnapshot {
  mode: ReadinessMode;
  channel: Channel | "all";
  status: ConnectionStatusSnapshot | null;
  host: HostSnapshot | null;
  accounts: ReadonlyArray<Pick<MediaAccount, "id" | "displayName" | "channel" | "profileUrl" | "autoDisabled">>;
  /** 读取时当前选中的账号；发布时可不传，按渠道判断“有没有账号”。 */
  accountId?: string;
  guideStage?: GuideStage;
  /** 读取时当前选中的作品；不传视为还未选择。 */
  work?: { ready: boolean; detail: string };
  /** 读取时用采集面板同一套 URL 判据，避免清单说“已就绪”而按钮仍禁用。 */
  accountProfileValid?: boolean;
  accountsFailed?: boolean;
  /** 扩展只读探测到的浏览器登录记录；没有探测结果时保持 undefined。 */
  login?: { known: boolean; loggedIn: boolean; message?: string };
  error?: string;
}

export interface ConnectionReadiness {
  mode: ReadinessMode;
  /** 是否拿到了连接状态。拿不到时父级不应据此隐藏原有面板，避免一次读取失败把用户锁死。 */
  known: boolean;
  ready: boolean;
  steps: ReadinessStep[];
  nextStep?: ReadinessStep;
  browser: {
    ready: boolean;
    online: boolean;
    publishReady: boolean;
    pairCode: string;
    pairingPersistent: boolean;
    host: HostSnapshot | null;
  };
  account: {
    ready: boolean;
    accountId?: string;
    displayName?: string;
    /** 是否拿到了浏览器的登录记录探测；false 时界面只能说“发布时核对”。 */
    loginKnown: boolean;
    loggedIn?: boolean;
  };
  error?: string;
}

function channelLabel(channel: Channel | "all"): string {
  return channel === "all" ? "平台" : (CHANNEL_LABELS[channel] ?? channel);
}

function profileUrlValid(account: { channel: Channel; profileUrl: string | null }): boolean {
  const value = account.profileUrl?.trim() ?? "";
  if (!value) return false;
  const parser = idParserFor(account.channel);
  return parser ? Boolean(parser.account(value)) : /^https?:\/\/\S+$/i.test(value);
}

/** 把主进程的 NativeHostStatus 收窄成界面需要的最小集合。 */
export function toHostSnapshot(status: unknown): HostSnapshot | null {
  if (!status || typeof status !== "object") return null;
  const raw = status as {
    supported?: unknown;
    hostReady?: unknown;
    allowedIds?: unknown;
    browsers?: unknown;
  };
  const browsers: HostBrowserSnapshot[] = Array.isArray(raw.browsers)
    ? raw.browsers.map((item) => {
        const browser = (item ?? {}) as {
          browser?: unknown;
          label?: unknown;
          installed?: unknown;
          registered?: unknown;
          extensionIds?: unknown;
        };
        return {
          browser: typeof browser.browser === "string" ? browser.browser : "",
          label: typeof browser.label === "string" ? browser.label : "浏览器",
          installed: browser.installed === true,
          registered: browser.registered === true,
          extensionIds: Array.isArray(browser.extensionIds)
            ? browser.extensionIds.filter((id): id is string => typeof id === "string")
            : [],
        };
      })
    : [];
  const allowedIds = Array.isArray(raw.allowedIds)
    ? raw.allowedIds.filter((id): id is string => typeof id === "string")
    : [];
  return {
    supported: raw.supported === true,
    hostReady: raw.hostReady === true,
    registered: browsers.some((browser) => browser.registered),
    extensionDetected: browsers.some((browser) => browser.extensionIds.length > 0) || allowedIds.length > 0,
    browsers,
  };
}

function contentStep(stage: GuideStage | undefined): ReadinessStep {
  if (!stage) return { key: "content", label: "内容", detail: "文案已准备", ready: true };
  if (stage === "publish" || stage === "published") {
    return { key: "content", label: "内容", detail: "文案已审核", ready: true };
  }
  if (stage === "review") {
    return { key: "content", label: "内容", detail: "文案待审核", ready: false, action: "content" };
  }
  if (stage === "media") {
    return { key: "content", label: "内容", detail: "文案已生成，等待审核", ready: false, action: "content" };
  }
  return { key: "content", label: "内容", detail: "还差文案", ready: false, action: "content" };
}

function mediaStep(stage: GuideStage | undefined): ReadinessStep {
  if (!stage) return { key: "media", label: "素材", detail: "素材已准备", ready: true };
  if (stage === "review" || stage === "publish" || stage === "published") {
    return { key: "media", label: "素材", detail: "视频 / 配图已准备", ready: true };
  }
  if (stage === "media") {
    return { key: "media", label: "素材", detail: "还差视频 / 配图", ready: false, action: "media" };
  }
  return { key: "media", label: "素材", detail: "文案完成后准备", ready: false, action: "media" };
}

function browserStep(snapshot: ReadinessSnapshot): ReadinessStep {
  const { status, host, mode } = snapshot;
  const base = { key: "browser" as const, label: "浏览器" };
  if (!status) {
    return { ...base, detail: "正在检查连接", ready: false, action: "wizard" };
  }
  const selectedChannel = snapshot.accounts.find(a => a.id === snapshot.accountId)?.channel ?? snapshot.channel;
  if ((mode === "publish" ? status.embeddedPublishChannels ?? status.embeddedChannels : status.embeddedChannels)?.includes(selectedChannel)) return { ...base, detail: '将打开内置浏览器，执行时核对所选账号', ready: true };
  if (status.online) {
    if (mode === "publish" && !status.publishReady) {
      return { ...base, detail: "插件需要更新后才能发布", ready: false, action: "wizard" };
    }
    return { ...base, detail: mode === "publish" ? "已连接，可以发布" : "已连接", ready: true };
  }
  // Windows 之外的宿主目前无法从桌面端可靠探测。读取可以由后台唤起浏览器，
  // 因此这里不把“离线”当成失败；发布仍要求插件在线。
  if (!host || !host.supported) {
    return mode === "publish"
      ? { ...base, detail: "需要完成一次浏览器连接", ready: false, action: "wizard" }
      : { ...base, detail: "点击读取时会尝试打开浏览器并连接", ready: true, action: "wizard" };
  }
  if (!host.hostReady) {
    return { ...base, detail: "Gravity 缺少浏览器连接程序，请重新安装", ready: false, action: "wizard" };
  }
  if (!host.registered) {
    return host.extensionDetected
      ? { ...base, detail: "需要连接浏览器", ready: false, action: "wizard" }
      : { ...base, detail: "需要先安装 Gravity 插件", ready: false, action: "wizard" };
  }
  return mode === "publish"
    ? { ...base, detail: "需要打开浏览器并完成一次配对", ready: false, action: "wizard" }
    : { ...base, detail: "点击读取时会自动打开浏览器并连接", ready: true, action: "wizard" };
}

function serverStep(status: ConnectionStatusSnapshot | null): ReadinessStep {
  const base = { key: "server" as const, label: "服务端" };
  if (!status) return { ...base, detail: "正在检查 Gravity 服务端", ready: false, action: "settings" };
  if (!status.apiMode) return { ...base, detail: "还没有连接 Gravity 服务端", ready: false, action: "settings" };
  if (!status.authenticated) return { ...base, detail: "需要登录 Gravity 服务端", ready: false, action: "settings" };
  return { ...base, detail: "已登录", ready: true };
}

function collectAccountStep(snapshot: ReadinessSnapshot): ReadinessStep {
  const base = { key: "account" as const, label: "账号" };
  if (snapshot.accountsFailed) {
    return { ...base, detail: "账号读取失败，请重新检查", ready: false, action: "retry" };
  }
  const account = snapshot.accountId
    ? snapshot.accounts.find((item) => item.id === snapshot.accountId)
    : undefined;
  if (!account) {
    return snapshot.accounts.length
      ? { ...base, detail: "请选择要读取的账号", ready: false, action: "account-select" }
      : { ...base, detail: "还没有可用账号", ready: false, action: "accounts" };
  }
  if (!(snapshot.accountProfileValid ?? profileUrlValid(account))) {
    return { ...base, detail: `「${account.displayName}」还缺少账号主页，读取时要靠它核对身份`, ready: false, action: "account-profile" };
  }
  if (snapshot.login?.known && !snapshot.login.loggedIn) {
    return { ...base, detail: `浏览器里还没有登录${channelLabel(account.channel)}；登录后会自动继续读取`, ready: false, action: "login" };
  }
  return {
    ...base,
    detail: snapshot.login?.known && snapshot.login.loggedIn ? "账号与主页已就绪，浏览器里已有登录记录" : "账号与主页已就绪",
    ready: true,
  };
}

function publishAccountStep(snapshot: ReadinessSnapshot): { step: ReadinessStep; account?: ReadinessSnapshot["accounts"][number] } {
  const base = { key: "account" as const, label: "账号" };
  const { status } = snapshot;
  if (snapshot.accountsFailed) {
    return { step: { ...base, detail: "账号读取失败，请重新检查", ready: false, action: "retry" } };
  }
  if (!status?.apiMode) {
    return { step: { ...base, detail: "先连接 Gravity 服务端", ready: false, action: "settings" } };
  }
  if (!status.authenticated) {
    return { step: { ...base, detail: "先登录 Gravity 服务端", ready: false, action: "settings" } };
  }
  const accounts = snapshot.accounts.filter(
    (account) => !account.autoDisabled && (snapshot.channel === "all" || account.channel === snapshot.channel),
  );
  if (!accounts.length) {
    return { step: { ...base, detail: `还没有${channelLabel(snapshot.channel)}账号`, ready: false, action: "accounts" } };
  }
  const account = accounts.find((item) => item.id === snapshot.accountId) ?? accounts[0];
  if (snapshot.login?.known && !snapshot.login.loggedIn) {
    return { step: { ...base, detail: `浏览器里还没有登录${channelLabel(snapshot.channel)}；登录后再发布`, ready: false, action: "login" } };
  }
  const loginNote = snapshot.login?.known && snapshot.login.loggedIn ? "；浏览器里已有登录记录，发布时会再核对账号" : "；执行时会核对登录账号";
  return {
    account,
    step: {
      ...base,
      detail: accounts.length === 1
        ? `已连接「${account.displayName}」${loginNote}`
        : `已连接 ${accounts.length} 个${channelLabel(snapshot.channel)}账号${loginNote}`,
      ready: true,
    },
  };
}

/**
 * 把现有 IPC 的原始状态变成四项用户步骤。
 *
 * 发布顺序遵循工作台引导：素材未完成时先补素材，素材完成后再补审核；
 * 不在发布页同时给出“审核通过”和“做素材”两个下一步(docs/50 §3.1)。
 */
export function deriveReadiness(snapshot: ReadinessSnapshot): ConnectionReadiness {
  const known = snapshot.status !== null;
  const browser = browserStep(snapshot);
  const browserView = {
    ready: browser.ready,
    online: snapshot.status?.online === true,
    publishReady: snapshot.status?.publishReady === true,
    pairCode: snapshot.status?.pairCode ?? "",
    pairingPersistent: snapshot.status?.pairingPersistent === true,
    host: snapshot.host,
  };

  if (snapshot.mode === "collect") {
    const server = serverStep(snapshot.status);
    const account = collectAccountStep(snapshot);
    const work = snapshot.work;
    const workStep: ReadinessStep = work?.ready
      ? { key: "work", label: "作品", detail: work.detail || "作品已选择", ready: true }
      : { key: "work", label: "作品", detail: work?.detail || "请选择要读取的作品", ready: false, action: "work" };
    const steps = [server, browser, account, workStep];
    const nextStep = steps.find((step) => !step.ready);
    return {
      mode: snapshot.mode,
      known,
      ready: known && !nextStep,
      steps,
      nextStep,
      browser: browserView,
      account: {
        ready: account.ready,
        accountId: snapshot.accountId,
        displayName: snapshot.accounts.find((item) => item.id === snapshot.accountId)?.displayName,
        loginKnown: snapshot.login?.known === true,
        loggedIn: snapshot.login?.loggedIn,
      },
      error: snapshot.error,
    };
  }

  const content = contentStep(snapshot.guideStage);
  const media = mediaStep(snapshot.guideStage);
  const account = publishAccountStep(snapshot);
  const steps = [content, media, browser, account.step];
  let nextStep: ReadinessStep | undefined;
  if (snapshot.guideStage === "media") nextStep = media;
  else if (snapshot.guideStage && !["publish", "published"].includes(snapshot.guideStage)) nextStep = content;
  else if (!browser.ready) nextStep = browser;
  else if (!account.step.ready) nextStep = account.step;
  return {
    mode: snapshot.mode,
    known,
    ready: known && !nextStep,
    steps,
    nextStep,
    browser: browserView,
    account: {
      ready: account.step.ready,
      accountId: account.account?.id,
      displayName: account.account?.displayName,
      loginKnown: snapshot.login?.known === true,
      loggedIn: snapshot.login?.loggedIn,
    },
    error: snapshot.error,
  };
}

export type WizardStep = "install-extension" | "connect-host" | "pair" | "update-extension" | "done";

/** 向导只展示当前一步；先装插件、再连接浏览器、最后填配对码。 */
export function wizardStepFor(readiness: ConnectionReadiness): WizardStep {
  const { online, publishReady, host } = readiness.browser;
  if (online && (readiness.mode === "collect" || publishReady)) return "done";
  if (online) return "update-extension";
  if (!host || !host.supported || !host.hostReady) return "connect-host";
  if (!host.registered) return host.extensionDetected ? "connect-host" : "install-extension";
  return "pair";
}
