/**
 * 内嵌发布 PoC（开发环境专用）。
 *
 * 目的：验证 Electron `WebContentsView` 能否承载小红书图文发布——登录、截图、
 * 图片注入、标题/正文填写、确认后发布、发布后读取作品管理页。
 * 发布默认需要用户确认；自动化发布必须显式 GRAVITY_POC_AUTO_PUBLISH=1，且只点一次。
 *
 * 这不是生产实现：安全守卫、跨平台窗口、多账号、四渠道、视觉兜底都不在这里。
 * 方向与验收见 `docs/54-publish-automation-vision-design.md` §3.5 / §5 Phase 1b。
 */
import { app, BrowserWindow, Menu, dialog, session, shell, WebContentsView, type WebContents } from "electron";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { apiV1 } from "../../apiClient";
import { runVisionLocate } from "./embeddedPublishVision";
import type { VisionTarget } from "@gravity/core";

const POC_PARTITION = "persist:gravity-publish-poc-xhs";
const XHS_PUBLISH_URL = "https://creator.xiaohongshu.com/publish/publish";
const XHS_NOTES_URL = "https://creator.xiaohongshu.com/new/note-manager";
/** 页面内「返回 Gravity」按钮的哨兵地址；will-navigate 拦截后关闭视图，不会真的发出请求。 */
const CLOSE_VIEW_URL = "https://creator.xiaohongshu.com/__gravity_close_view__";
const TEST_TITLE = "Gravity 内嵌发布 PoC";
const TEST_BODY = [
  "这是一篇用于验证内嵌浏览器发布链路的测试图文。",
  "",
  "验证项：登录态、图片上传、标题与正文填写、截图。",
  "本 PoC 不会自动点击发布，提交由用户手动完成。",
].join("\n");

let pocWindow: BrowserWindow | null = null;
let pocView: WebContentsView | null = null;
let statusTimer: ReturnType<typeof setInterval> | null = null;
let statusBusy = false;
let filling = false;
let publishing = false;
let pocStatus = "未打开";
let pocLayout: (() => void) | null = null;
let loadRetryTimer: ReturnType<typeof setInterval> | null = null;
/** 自动化测试只触发一次（GRAVITY_POC_AUTO_VISION） */
let autoTestStarted = false;
/** 自动填写只触发一次（GRAVITY_POC_AUTO_FILL） */
let autoFillStarted = false;
/** 自动读取作品管理页只触发一次（GRAVITY_POC_AUTO_COLLECT） */
let autoCollectStarted = false;
/** 台账/账号盘查只触发一次（GRAVITY_POC_AUTO_LEDGER） */
let autoLedgerStarted = false;
/** 台账 + 抖音采集测试只触发一次（GRAVITY_POC_AUTO_LEDGER_TEST） */
let autoLedgerTestStarted = false;
/** 只重跑抖音采集只触发一次（GRAVITY_POC_AUTO_DOUYIN_COLLECT） */
let autoDouyinCollectStarted = false;
const VISION_TARGETS: VisionTarget[] = [
  "image-upload-entry",
  "title-input",
  "body-editor",
  "publish-button",
];

/** 关闭内嵌发布视图，恢复主窗口原有界面。 */
export function closeEmbeddedPublishPoc(): void {
  if (!pocView && !pocWindow) return;
  if (statusTimer) clearInterval(statusTimer);
  statusTimer = null;
  if (loadRetryTimer) clearInterval(loadRetryTimer);
  loadRetryTimer = null;
  const host = pocWindow;
  const view = pocView;
  if (host && !host.isDestroyed() && pocLayout) host.off("resize", pocLayout);
  pocLayout = null;
  if (host && !host.isDestroyed() && view) {
    try { host.contentView.removeChildView(view); } catch { /* 窗口正在销毁 */ }
  }
  if (view) {
    try { view.webContents.close(); } catch { /* 已销毁 */ }
  }
  pocView = null;
  pocWindow = null;
  pocStatus = "已关闭";
  console.log("[poc] 内嵌发布视图已关闭");
}

/** 在页面顶部注入可见的「返回 Gravity」按钮；点击走哨兵地址，由 will-navigate 关闭视图。 */
function injectReturnButton(wc: WebContents): void {
  const shortcut = process.platform === "darwin" ? "⌘⇧X" : "Ctrl+Shift+X";
  void wc.executeJavaScript(`(() => {
    if (!document.getElementById("gravity-return-style")) {
      const style = document.createElement("style");
      style.id = "gravity-return-style";
      style.textContent = \`
        #gravity-return-to-app{position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 12px 0 13px;border-radius:999px;border:1px solid rgba(255,255,255,.14);background:rgba(29,31,35,.94);color:#fff;font:600 13px/1 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.2);cursor:pointer;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);transition:background .15s,box-shadow .15s,transform .15s;animation:gravity-return-in .18s ease-out}
        #gravity-return-to-app:hover{background:#000;transform:translateX(-50%) translateY(-1px);box-shadow:0 10px 28px rgba(0,0,0,.26)}
        #gravity-return-to-app:active{transform:translateX(-50%) translateY(0) scale(.98)}
        #gravity-return-to-app:focus-visible{outline:2px solid #ff2442;outline-offset:2px}
        #gravity-return-to-app[disabled]{opacity:.78;cursor:default;transform:translateX(-50%)}
        #gravity-return-to-app .g-arrow{font-size:15px;line-height:1;opacity:.9}
        #gravity-return-to-app .g-kbd{font:500 10.5px/1 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;padding:3px 6px;border-radius:5px;background:rgba(255,255,255,.14);color:#e8e8ea;letter-spacing:.2px}
        #gravity-return-to-app .g-spinner{width:12px;height:12px;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;animation:gravity-return-spin .7s linear infinite}
        @keyframes gravity-return-spin{to{transform:rotate(360deg)}}
        @keyframes gravity-return-in{from{opacity:0;transform:translateX(-50%) translateY(-6px)}to{opacity:1;transform:translateX(-50%) translateY(0)}}
      \`;
      document.documentElement.append(style);
    }
    if (document.getElementById("gravity-return-to-app")) return;
    const button = document.createElement("button");
    button.id = "gravity-return-to-app";
    button.type = "button";
    button.title = "关闭内嵌发布视图，返回 Gravity（${shortcut}）";
    button.setAttribute("aria-label", "返回 Gravity");
    button.innerHTML = '<span class="g-arrow" aria-hidden="true">←</span><span>返回 Gravity</span><span class="g-kbd">${shortcut}</span>';
    button.addEventListener("click", () => {
      if (button.disabled) return;
      button.disabled = true;
      button.innerHTML = '<span class="g-spinner" aria-hidden="true"></span><span>正在返回…</span>';
      setTimeout(() => { location.href = ${JSON.stringify(CLOSE_VIEW_URL)}; }, 140);
    });
    document.documentElement.append(button);
  })()`, false).catch(() => {});
}

function pocDir(): string {
  const dir = join(app.getPath("userData"), "gravity-poc");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function allowedNavigation(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return false;
    return url.hostname === "xiaohongshu.com" || url.hostname.endsWith(".xiaohongshu.com");
  } catch {
    return false;
  }
}

/**
 * 开发环境入口：`GRAVITY_POC_EMBEDDED=1 pnpm dev`。
 * 视图挂在**主窗口**里，共享主窗口的登录态；不再开独立浏览器窗口。
 */
export function openEmbeddedPublishPoc(host?: BrowserWindow): void {
  if (app.isPackaged) {
    console.warn("[poc] 内嵌发布 PoC 只在开发环境启用");
    return;
  }
  if (pocWindow && !pocWindow.isDestroyed() && pocView) {
    pocWindow.show();
    pocWindow.focus();
    return;
  }
  const win = host && !host.isDestroyed() ? host : BrowserWindow.getAllWindows()[0];
  if (!win || win.isDestroyed()) {
    console.warn("[poc] 找不到可承载发布视图的主窗口");
    return;
  }

  const view = new WebContentsView({
    webPreferences: {
      partition: POC_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  win.contentView.addChildView(view);
  const layout = () => {
    if (win.isDestroyed()) return;
    const [width, height] = win.getContentSize();
    view.setBounds({ x: 0, y: 0, width, height });
  };
  layout();
  win.on("resize", layout);
  pocLayout = layout;

  const ses = session.fromPartition(POC_PARTITION);
  // PoC 只做发布页，不需要摄像头/麦克风/剪贴板等权限；全部拒绝。
  ses.setPermissionCheckHandler(() => false);
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.on("will-download", (event, item) => {
    event.preventDefault();
    console.warn("[poc] 已拦截下载:", item.getFilename());
  });

  const wc = view.webContents;
  wc.on("will-navigate", (event, url) => {
    if (url === CLOSE_VIEW_URL) {
      event.preventDefault();
      closeEmbeddedPublishPoc();
      return;
    }
    if (allowedNavigation(url)) return;
    event.preventDefault();
    console.warn("[poc] 已拦截站外导航:", url.slice(0, 160));
  });
  wc.on("will-redirect", (event, url) => {
    if (allowedNavigation(url)) return;
    event.preventDefault();
    console.warn("[poc] 已拦截站外重定向:", url.slice(0, 160));
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  const menu = () => Menu.buildFromTemplate([
    { label: `状态：${pocStatus}`, enabled: false },
    { type: "separator" },
    { label: "自动填写测试图文", click: () => void fillTestPost() },
    { label: "发布测试图文（需确认，只点一次）", click: () => void publishTestPost() },
    {
      label: "视觉定位（截图 → 模型）",
      submenu: [
        { label: "视觉兜底填写（定位上传入口后自动填写）", click: () => void visionAssistFill() },
        { type: "separator" },
        { label: "只定位：上传图文入口", click: () => void runVisionLocate(win, view, "image-upload-entry") },
        { label: "只定位：标题输入框（点击并填入）", click: () => void runVisionLocate(win, view, "title-input", { fillText: TEST_TITLE }) },
        { label: "只定位：正文编辑区（点击并填入）", click: () => void runVisionLocate(win, view, "body-editor", { fillText: TEST_BODY }) },
        { type: "separator" },
        { label: "只定位：发布按钮（只高亮，不点击）", click: () => void runVisionLocate(win, view, "publish-button") },
      ],
    },
    { label: "保存当前截图", click: () => void captureScreenshot() },
    { type: "separator" },
    { label: "打开小红书发布页", click: () => void wc.loadURL(XHS_PUBLISH_URL) },
    { label: "打开截图目录", click: () => void shell.openPath(pocDir()) },
    { type: "separator" },
    { label: "清除登录态（重新扫码）", click: () => void clearLoginState() },
    { type: "separator" },
    { label: "关闭内嵌发布视图（Cmd/Ctrl+Shift+X）", click: () => closeEmbeddedPublishPoc() },
  ]);
  wc.on("context-menu", () => menu().popup({ window: win }));
  wc.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !input.shift) return;
    const modifier = process.platform === "darwin" ? input.meta : input.control;
    if (!modifier) return;
    if (input.key.toLowerCase() === "f") {
      event.preventDefault();
      void fillTestPost();
    } else if (input.key.toLowerCase() === "s") {
      event.preventDefault();
      void captureScreenshot();
    } else if (input.key.toLowerCase() === "x") {
      event.preventDefault();
      closeEmbeddedPublishPoc();
    }
  });

  wc.on("did-finish-load", () => {
    if (loadRetryTimer) clearInterval(loadRetryTimer);
    loadRetryTimer = null;
    console.log("[poc] 页面已加载:", wc.getURL());
    injectReturnButton(wc);
    void refreshStatus();
    // 冒烟测试用：GRAVITY_POC_CAPTURE_ON_LOAD=1 时把加载后的画面留档。
    if (process.env.GRAVITY_POC_CAPTURE_ON_LOAD === "1") {
      void captureScreenshotFile()
        .then(file => console.log("[poc] 启动截图:", file))
        .catch(error => console.error("[poc] 启动截图失败:", error instanceof Error ? error.message : String(error)));
    }
    // 自动化视觉测试：GRAVITY_POC_AUTO_VISION=<target>；仅开发环境、显式开启时运行。
    if (process.env.GRAVITY_POC_AUTO_VISION && !autoTestStarted) {
      autoTestStarted = true;
      void runAutoVisionTest(win, view);
    }
    // 自动填写：GRAVITY_POC_AUTO_FILL=1，只在小红书发布页触发一次；不自动提交。
    if (process.env.GRAVITY_POC_AUTO_FILL === "1" && !autoFillStarted && /\/publish\/publish/.test(wc.getURL())) {
      autoFillStarted = true;
      setTimeout(() => void fillTestPost(true), 2_500);
    }
    // 发布后数据回收：GRAVITY_POC_AUTO_COLLECT=1，读取作品管理页，只读。
    if (process.env.GRAVITY_POC_AUTO_COLLECT === "1" && !autoCollectStarted && /note-manager/.test(wc.getURL())) {
      autoCollectStarted = true;
      setTimeout(() => void collectPublishedNote(win, view), 2_500);
    }
    // 台账/账号盘查：GRAVITY_POC_AUTO_LEDGER=1，只读。
    if (process.env.GRAVITY_POC_AUTO_LEDGER === "1" && !autoLedgerStarted) {
      autoLedgerStarted = true;
      setTimeout(() => void runLedgerDiagnostic(), 2_500);
    }
    // 台账测试条目 + 抖音采集：GRAVITY_POC_AUTO_LEDGER_TEST=1。
    if (process.env.GRAVITY_POC_AUTO_LEDGER_TEST === "1" && !autoLedgerTestStarted) {
      autoLedgerTestStarted = true;
      setTimeout(() => void runLedgerAndCollectionTest(true), 2_500);
    }
    // 只重跑抖音采集：GRAVITY_POC_AUTO_DOUYIN_COLLECT=1（不创建/删除台账条目）。
    if (process.env.GRAVITY_POC_AUTO_DOUYIN_COLLECT === "1" && !autoDouyinCollectStarted) {
      autoDouyinCollectStarted = true;
      setTimeout(() => void runLedgerAndCollectionTest(false), 2_500);
    }
  });
  wc.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (isMainFrame) console.error("[poc] 页面加载失败:", code, description, url);
  });
  wc.on("render-process-gone", (_event, details) => {
    console.error("[poc] 渲染进程退出:", details.reason, details.exitCode);
  });
  wc.on("did-navigate", () => {
    injectReturnButton(wc);
    void refreshStatus();
  });
  wc.on("did-navigate-in-page", () => injectReturnButton(wc));

  pocWindow = win;
  pocView = view;
  win.once("closed", () => closeEmbeddedPublishPoc());

  win.show();
  win.focus();
  win.moveTop();
  console.log("[poc] 内嵌发布视图已挂到主窗口");
  const fixturePath = process.env.GRAVITY_POC_FIXTURE_PATH;
  const targetUrl = process.env.GRAVITY_POC_AUTO_COLLECT === "1"
    || process.env.GRAVITY_POC_AUTO_LEDGER === "1"
    || process.env.GRAVITY_POC_AUTO_LEDGER_TEST === "1"
    || process.env.GRAVITY_POC_AUTO_DOUYIN_COLLECT === "1"
    ? XHS_NOTES_URL
    : fixturePath && existsSync(fixturePath)
      ? "data:text/html;charset=utf-8," + encodeURIComponent(readFileSync(fixturePath, "utf8"))
      : XHS_PUBLISH_URL;
  if (fixturePath && existsSync(fixturePath)) console.log("[poc] 使用本地夹具页:", fixturePath);
  let loadAttempt = 0;
  loadRetryTimer = setInterval(() => {
    if (!pocView || !pocWindow || loadAttempt >= 3) {
      if (loadRetryTimer) clearInterval(loadRetryTimer);
      loadRetryTimer = null;
      if (loadAttempt >= 3) console.error("[poc] 页面加载重试 3 次仍未完成");
      return;
    }
    loadAttempt++;
    console.log("[poc] 页面尚未加载完成，重试", loadAttempt);
    void wc.loadURL(targetUrl);
  }, 8_000);
  void wc.loadURL(targetUrl);
  statusTimer = setInterval(() => void refreshStatus(), 1500);
  void refreshStatus();
}

export function currentStatusTitle(href: string, state: { login: boolean; form: boolean; upload: boolean }): string {
  if (state.login) return "小红书内嵌 PoC · 等待扫码登录";
  if (state.form) return "小红书内嵌 PoC · 发布页已就绪（右键操作）";
  if (state.upload) return "小红书内嵌 PoC · 上传入口已就绪（右键操作）";
  if (/login|signin/i.test(href)) return "小红书内嵌 PoC · 等待登录完成";
  return "小红书内嵌 PoC · 请检查页面";
}

async function refreshStatus(): Promise<void> {
  if (statusBusy || !pocView || !pocWindow || pocWindow.isDestroyed()) return;
  statusBusy = true;
  try {
    const state = await pocView.webContents.executeJavaScript(`(() => {
      const text = document.body?.innerText || "";
      const login = /扫码登录|登录小红书|请先登录|安全验证|验证码/.test(text);
      const form = !!document.querySelector('input[placeholder*="标题"], input[data-testid="title-input"]')
        && [...document.querySelectorAll('[contenteditable="true"]')].length > 0;
      const upload = [...document.querySelectorAll('input[type="file"]')].some(input => !input.disabled);
      return { login, form, upload, href: location.href };
    })()`, false) as { login?: boolean; form?: boolean; upload?: boolean; href?: string } | undefined;
    if (!pocWindow || pocWindow.isDestroyed()) return;
    const nextStatus = currentStatusTitle(state?.href ?? "", {
      login: !!state?.login,
      form: !!state?.form,
      upload: !!state?.upload,
    });
    if (nextStatus !== pocStatus) {
      pocStatus = nextStatus;
      console.log("[poc] 状态:", pocStatus);
    }
  } catch {
    // 页面加载中/跳转中：下一次轮询再试。
  } finally {
    statusBusy = false;
  }
}

/** 页面内执行的填写脚本 —— PoC 版，选择器与 `xiaohongshu-publish.ts` 同源。 */
const FILL_SCRIPT = `(async (imageBase64, imageType, title, body) => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = element => {
    if (!element || !element.isConnected) return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const unique = (root, selectors) => {
    for (const selector of selectors) {
      const matches = [...root.querySelectorAll(selector)].filter(visible);
      if (matches.length === 1) return matches[0];
    }
    return null;
  };
  const TITLE_SELECTORS = [
    'input[data-testid="title-input"]',
    'input[name="title"]',
    'input[placeholder*="标题"]',
    'input[type="text"][placeholder*="标题"]',
  ];
  const EDITOR_SELECTORS = [
    '[data-testid="editor"][contenteditable="true"]',
    '[contenteditable="true"][role="textbox"]',
    '.tiptap[contenteditable="true"]',
    '.ProseMirror[contenteditable="true"]',
    '.ql-editor[contenteditable="true"]',
  ];
  const IMAGE_TAB_LABELS = new Set(["上传图文", "上传图片", "发布图文", "图文笔记", "图文"]);
  const imageInput = doc => {
    const inputs = [...doc.querySelectorAll('input[type="file"]')].filter(input =>
      !input.disabled && /image\\//i.test(input.accept || ""));
    if (inputs.length === 1) return inputs[0];
    const all = [...doc.querySelectorAll('input[type="file"]')].filter(input => !input.disabled);
    return all.length === 1 ? all[0] : null;
  };
  const editorDocument = doc => {
    if (imageInput(doc)) return doc;
    const readable = [...doc.querySelectorAll("iframe")].map(frame => {
      try { return frame.contentDocument; } catch { return null; }
    }).filter(frame => !!frame?.body);
    const editors = readable.filter(frame => imageInput(frame));
    return editors.length === 1 ? editors[0] : doc;
  };
  const formDocument = doc => {
    const frames = [...doc.querySelectorAll("iframe")].map(frame => {
      try { return frame.contentDocument; } catch { return null; }
    }).filter(frame => !!frame?.body);
    const forms = [doc, ...frames].filter(candidate =>
      candidate.querySelector(TITLE_SELECTORS.join(",")) &&
      candidate.querySelector(EDITOR_SELECTORS.join(",")));
    return forms.length === 1 ? forms[0] : editorDocument(doc);
  };
  const imageTab = doc => {
    const candidates = [...doc.querySelectorAll("*")].filter(element =>
      typeof element.click === "function" && visible(element) &&
      !element.matches("script,style,template") &&
      IMAGE_TAB_LABELS.has((element.textContent || "").replace(/\\s+/g, "")));
    const leaves = candidates.filter(element =>
      !candidates.some(child => child !== element && element.contains(child)));
    if (leaves.length === 1) return leaves[0];
    if (leaves.length > 1) {
      const tabs = leaves.filter(element => element.closest('[role="tab"], button, [class*="tab"]'));
      if (tabs.length === 1) return tabs[0];
      throw new Error("找到 " + leaves.length + " 个「上传图文」入口，无法确定目标");
    }
    return null;
  };

  let doc = editorDocument(document);
  let input = imageInput(doc);
  // 真实发布页的页签/控件异步渲染：先等「图片输入」或「上传图文」入口出现，最多 20 秒。
  for (let i = 0; i < 80 && !input; i++) {
    if (imageTab(doc)) break;
    await sleep(250);
    doc = editorDocument(document);
    input = imageInput(doc);
  }
  if (!input) {
    const tab = imageTab(doc);
    if (!tab) throw new Error("未找到「上传图文」入口或图片上传控件，请确认当前在发布页并已登录");
    tab.click();
    for (let i = 0; i < 60 && !input; i++) {
      await sleep(250);
      doc = editorDocument(document);
      input = imageInput(doc);
    }
  }
  if (!input) throw new Error("点击「上传图文」后仍未出现图片上传控件");

  const binary = atob(imageBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const file = new File([bytes], "gravity-poc." + (imageType === "image/jpeg" ? "jpg" : "png"), { type: imageType });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));

  let form = formDocument(document);
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    form = formDocument(document);
    if (unique(form, TITLE_SELECTORS) && unique(form, EDITOR_SELECTORS)) break;
  }
  const titleInput = unique(form, TITLE_SELECTORS);
  const editor = unique(form, EDITOR_SELECTORS);
  if (!titleInput || !editor) throw new Error("图片上传后未出现唯一的标题/正文编辑区");

  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setter.call(titleInput, title);
  titleInput.dispatchEvent(new Event("input", { bubbles: true }));
  titleInput.dispatchEvent(new Event("change", { bubbles: true }));

  const escapeHtml = value => value.replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));
  const html = body.split("\\n").map(line => "<p>" + (line ? escapeHtml(line) : "<br>") + "</p>").join("");
  editor.focus();
  const selection = doc.getSelection();
  if (!selection) throw new Error("无法选中正文编辑区");
  const range = doc.createRange();
  range.selectNodeContents(editor);
  selection.removeAllRanges();
  selection.addRange(range);
  if (!doc.execCommand("insertHTML", false, html)) throw new Error("浏览器未接受正文写入");
  editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: null }));
  await sleep(500);

  const publishButtons = [...form.querySelectorAll('button, [role="button"]')]
    .filter(element => (element.textContent || "").replace(/\\s+/g, "") === "发布");
  return {
    titleLength: titleInput.value.length,
    bodyLength: (editor.innerText || "").trim().length,
    publishButtons: publishButtons.length,
    publishDisabled: publishButtons.some(button =>
      button.matches("[disabled], [aria-disabled='true'], [submit-disabled='true']") ||
      button.closest("[disabled], [aria-disabled='true']") !== null),
    href: location.href,
  };
})`;

async function ensureTestImage(): Promise<{ path: string; base64: string; mime: string }> {
  const configured = process.env.GRAVITY_POC_IMAGE;
  const path = configured && existsSync(configured)
    ? configured
    : join(pocDir(), "test-image.png");
  if (!configured) {
    await renderTestImage(path);
  }
  const size = statSync(path).size;
  if (size <= 0) throw new Error("测试图片为空");
  if (size > 6 * 1024 * 1024) throw new Error("测试图片超过 6 MiB，PoC 不处理超大素材");
  const lower = path.toLowerCase();
  const mime = lower.endsWith(".jpg") || lower.endsWith(".jpeg") ? "image/jpeg"
    : lower.endsWith(".webp") ? "image/webp" : "image/png";
  return { path, base64: readFileSync(path).toString("base64"), mime };
}

/** 生成一张 1080×1440 的 3:4 测试图，避免依赖仓库里的小图标。 */
async function renderTestImage(path: string): Promise<void> {
  if (existsSync(path) && statSync(path).size > 0) return;
  const width = 1080;
  const height = 1440;
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  try {
    const html = `<!doctype html><meta charset="utf-8">
      <style>
        html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}
        body{background:linear-gradient(145deg,#1d1a2f 0%,#4b2a6f 48%,#d76b8d 100%);
          color:#fff;font-family:"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;
          display:flex;flex-direction:column;justify-content:space-between;padding:96px 84px;box-sizing:border-box}
        .badge{font-size:30px;letter-spacing:6px;opacity:.72;text-transform:uppercase}
        h1{margin:0;font-size:92px;line-height:1.18;font-weight:800;letter-spacing:-2px}
        p{margin:28px 0 0;font-size:38px;line-height:1.6;color:#f4e9f7;max-width:860px}
        .footer{font-size:28px;letter-spacing:2px;opacity:.72}
      </style>
      <div class="badge">Gravity · Embedded Publish PoC</div>
      <div>
        <h1>内嵌浏览器<br>发布链路测试</h1>
        <p>这张图片用于验证：登录态、图片上传、标题与正文填写、截图。</p>
      </div>
      <div class="footer">仅用于 PoC · 不自动提交</div>`;
    await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    await win.webContents.executeJavaScript("document.fonts.ready");
    await win.webContents.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    const png = (await win.webContents.capturePage()).toPNG();
    writeFileSync(path, png, { mode: 0o600 });
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

/**
 * 自动化视觉测试（仅开发环境）：
 * 加载夹具页 → 用管理员 Qwen 定位目标 → 自动点击/填入 → 输出结果。
 * 用法：GRAVITY_POC_AUTO_VISION=title-input GRAVITY_POC_AUTO_EXIT=1 ...
 */
async function runAutoVisionTest(win: BrowserWindow, view: WebContentsView): Promise<void> {
  const target = process.env.GRAVITY_POC_AUTO_VISION as VisionTarget;
  if (!VISION_TARGETS.includes(target)) {
    console.error("[poc][auto-vision] 无效目标:", process.env.GRAVITY_POC_AUTO_VISION);
    if (process.env.GRAVITY_POC_AUTO_EXIT === "1") app.quit();
    return;
  }
  let loggedIn = false;
  try {
    const { resolveSession } = await import("../../auth");
    const session = await resolveSession();
    loggedIn = !!session.email;
  } catch (error) {
    console.error("[poc][auto-vision] 会话恢复失败:", error instanceof Error ? error.message : String(error));
  }
  console.log("[poc][auto-vision] session", loggedIn ? "logged-in" : "not-logged-in");
  await new Promise(resolve => setTimeout(resolve, 600));

  const fillText = target === "title-input"
    ? "Gravity 视觉定位测试"
    : target === "body-editor"
      ? "视觉定位测试正文"
      : undefined;
  const outcome = await runVisionLocate(win, view, target, {
    skipConsent: true,
    quiet: true,
    autoClick: true,
    ...(fillText ? { fillText } : {}),
  });

  let state: unknown = null;
  try {
    state = await view.webContents.executeJavaScript(`(() => ({
      title: document.querySelector("input")?.value ?? null,
      body: document.querySelector("[contenteditable='true']")?.innerText ?? null,
      href: location.href,
    }))()`, false);
  } catch { /* 页面已关闭时忽略 */ }
  console.log("[poc][auto-vision] result", JSON.stringify({ target, outcome, state }));
  if (process.env.GRAVITY_POC_AUTO_EXIT === "1") {
    // 测试进程：app.quit() 在销毁带 WebContentsView 的窗口时偶发 SIGSEGV，
    // 用 app.exit 直接结束；只影响显式开启的自动化测试，不影响用户退出。
    closeEmbeddedPublishPoc();
    setTimeout(() => app.exit(0), 300);
  }
}

async function fillTestPost(quiet = false): Promise<void> {
  const view = pocView;
  const win = pocWindow;
  if (!view || !win || win.isDestroyed()) return;
  if (filling) {
    if (!quiet) await dialog.showMessageBox(win, { type: "info", message: "正在填写，请稍候" });
    return;
  }
  if (quiet) {
    win.show();
    win.focus();
    win.moveTop();
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  filling = true;
  let retryAfterVision = false;
  try {
    const image = await ensureTestImage();
    const result = await view.webContents.executeJavaScript(
      `(${FILL_SCRIPT})(${JSON.stringify(image.base64)}, ${JSON.stringify(image.mime)}, ${JSON.stringify(TEST_TITLE)}, ${JSON.stringify(TEST_BODY)})`,
      true,
    ) as { titleLength?: number; bodyLength?: number; publishButtons?: number; publishDisabled?: boolean; href?: string };
    const screenshot = await captureScreenshotFile();
    pocStatus = "已填写，等待手动发布";
    console.log("[poc][auto-fill] filled", JSON.stringify({
      titleLength: result?.titleLength ?? 0,
      bodyLength: result?.bodyLength ?? 0,
      publishButtons: result?.publishButtons ?? 0,
      publishDisabled: result?.publishDisabled ?? null,
      screenshot,
    }));
    if (!quiet) {
      await dialog.showMessageBox(win, {
        type: "info",
        message: "测试图文已填写，未自动提交",
        detail: [
          `标题：${result?.titleLength ?? 0} 字；正文：${result?.bodyLength ?? 0} 字`,
          `发布按钮：识别 ${result?.publishButtons ?? 0} 个${result?.publishDisabled ? "（当前不可用）" : ""}`,
          `截图：${screenshot}`,
          "请在页面中检查图片、标题、正文，确认后手动点击「发布」。",
        ].join("\n"),
        buttons: ["在文件夹中显示", "知道了"],
        defaultId: 1,
        cancelId: 1,
      }).then(value => {
        if (value.response === 0) shell.showItemInFolder(screenshot);
      });
    }
    // 自动化测试：只有显式 GRAVITY_POC_AUTO_PUBLISH=1 才在填写成功后提交一次。
    if (quiet && process.env.GRAVITY_POC_AUTO_PUBLISH === "1") {
      setTimeout(() => void publishTestPost(true), 1_500);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const visionWorthy = /上传图文|图片上传|上传控件/.test(message);
    console.error("[poc][auto-fill] failed", message);
    if (quiet) {
      if (visionWorthy) {
        // 给页面一点时间完成绘制，再截图问模型；避免截到白屏。
        await new Promise(resolve => setTimeout(resolve, 1_500));
        const outcome = await runVisionLocate(win, view, "image-upload-entry", {
          autoClick: true,
          quiet: true,
          skipConsent: true,
        });
        retryAfterVision = outcome === "clicked";
      }
    } else {
      const answer = await dialog.showMessageBox(win, {
        type: "error",
        message: "自动填写未完成",
        detail: [
          message,
          "",
          visionWorthy
            ? "可以用视觉模型定位「上传图文」入口，再重试自动填写。截图只会发送当前发布页。"
            : "请在页面中手动操作，或检查登录状态后重试。",
        ].join("\n"),
        buttons: visionWorthy ? ["取消", "用视觉定位上传入口"] : ["知道了"],
        defaultId: 0,
        cancelId: 0,
      });
      if (visionWorthy && answer.response === 1) {
        const outcome = await runVisionLocate(win, view, "image-upload-entry", { autoClick: true });
        retryAfterVision = outcome === "clicked";
      }
    }
  } finally {
    filling = false;
    if (retryAfterVision) setTimeout(() => void fillTestPost(quiet), 900);
  }
}

/**
 * 正式台账 + 抖音采集测试：
 * 1. 用已发布的小红书测试帖创建一条 external 台账记录（只用于测试）；
 * 2. 用当前档案的抖音账号和已有抖音作品记录跑现有 CollectionCoordinator；
 * 3. 等待指标落库，最后删除测试台账记录。
 *
 * 测试台账条目 source=external，不创建计划任务；删除时服务端会级联删除其指标。
 * 抖音采集新增的指标属于已有作品记录，不随测试条目删除。
 */
async function runLedgerAndCollectionTest(createLedger = true): Promise<void> {
  const { resolveSession } = await import("../../auth");
  try {
    const session = await resolveSession();
    console.log("[poc][ledger-test] session", session.email ? "logged-in" : "not-logged-in");
  } catch (error) {
    console.error("[poc][ledger-test] session error", error instanceof Error ? error.message : String(error));
  }

  const testUrl = "https://www.xiaohongshu.com/explore/6af2c9ab000000002a02c531";
  const testTitle = "Gravity 内嵌发布 PoC（测试台账）";
  let testRecordId: string | null = null;
  try {
    const { accounts } = await apiV1.listMediaAccounts();
    const xhs = accounts.find(account => account.channel === "xiaohongshu" && !account.autoDisabled);
    const douyin = accounts.find(account => account.channel === "douyin" && !account.autoDisabled);
    console.log("[poc][ledger-test] targets", JSON.stringify({
      xhs: xhs ? { id: xhs.id, name: xhs.displayName } : null,
      douyin: douyin ? { id: douyin.id, name: douyin.displayName } : null,
    }));

    if (xhs && createLedger) {
      const imported = await apiV1.importExternalWorks(xhs.id, [{ url: testUrl, title: testTitle }]);
      console.log("[poc][ledger-test] import", JSON.stringify(imported));
      const overview = await apiV1.listPublishOverview();
      const record = overview.overview.find(item =>
        item.record.channel === "xiaohongshu" &&
        (item.record.url === testUrl || item.record.url.includes("6af2c9ab000000002a02c531")))?.record;
      if (record) {
        testRecordId = record.id;
        console.log("[poc][ledger-test] ledger record created", JSON.stringify({
          id: record.id,
          taskId: record.taskId,
          channel: record.channel,
          url: record.url,
          title: record.title,
        }));
      } else {
        console.error("[poc][ledger-test] imported but record not found");
      }
    } else {
      console.error("[poc][ledger-test] no xiaohongshu account");
    }

    if (douyin) {
      const overview = await apiV1.listPublishOverview();
      const record = overview.overview.find(item =>
        item.record.channel === "douyin" &&
        !item.record.deletedAt &&
        (!item.record.accountId || item.record.accountId === douyin.id))?.record;
      if (!record) {
        console.error("[poc][ledger-test] no douyin record");
      } else {
        const before = (await apiV1.listMetricEntries(record.id)).entries.length;
        console.log("[poc][ledger-test] douyin collection start", JSON.stringify({
          accountId: douyin.id,
          recordId: record.id,
          url: record.url,
          beforeMetrics: before,
        }));
        const { startCollectionForTest, testCollectionStatus } = await import("../../collection");
        const started = await startCollectionForTest(douyin.id, record.id);
        console.log("[poc][ledger-test] collection accepted", JSON.stringify(started));
        const deadline = Date.now() + 180_000;
        let status: { state?: string; message?: string } | null = started as { state?: string; message?: string };
        let after = before;
        while (Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 2_000));
          status = testCollectionStatus() as { state?: string; message?: string } | null;
          after = (await apiV1.listMetricEntries(record.id)).entries.length;
          if (after > before || ["complete", "partial", "failed", "cancelled"].includes(status?.state ?? "")) break;
        }
        console.log("[poc][ledger-test] douyin collection result", JSON.stringify({
          state: status?.state ?? null,
          message: status?.message ?? null,
          beforeMetrics: before,
          afterMetrics: after,
          added: after - before,
        }));
      }
    } else {
      console.error("[poc][ledger-test] no douyin account");
    }
  } catch (error) {
    console.error("[poc][ledger-test] failed", error instanceof Error ? error.message : String(error));
  } finally {
    if (testRecordId) {
      try {
        await apiV1.deletePublishRecord(testRecordId);
        console.log("[poc][ledger-test] test ledger record deleted", testRecordId);
      } catch (error) {
        console.error("[poc][ledger-test] delete failed", error instanceof Error ? error.message : String(error));
      }
    }
  }
}

/** 只读盘查当前档案的账号、计划任务与发布记录，用于选择正式台账/采集目标。 */
async function runLedgerDiagnostic(): Promise<void> {
  const { resolveSession } = await import("../../auth");
  try {
    const session = await resolveSession();
    console.log("[poc][ledger] session", session.email ? "logged-in" : "not-logged-in");
  } catch (error) {
    console.error("[poc][ledger] session error", error instanceof Error ? error.message : String(error));
  }
  try {
    const state = await apiV1.getState("summary");
    console.log("[poc][ledger] profile", JSON.stringify(state.profile ? {
      id: state.profile.id,
      name: state.profile.name,
      kind: state.profile.kind,
    } : null));
    console.log("[poc][ledger] tasks", JSON.stringify((state.activePlan?.tasks ?? []).map(task => ({
      id: task.id,
      channel: task.channel,
      status: task.status,
      topic: task.topic,
      contentId: task.contentId ?? null,
    }))));
  } catch (error) {
    console.error("[poc][ledger] state error", error instanceof Error ? error.message : String(error));
  }
  try {
    const { accounts } = await apiV1.listMediaAccounts();
    console.log("[poc][ledger] accounts", JSON.stringify(accounts.map(account => ({
      id: account.id,
      channel: account.channel,
      displayName: account.displayName,
      profileUrlPresent: !!account.profileUrl,
      autoDisabled: account.autoDisabled,
    }))));
  } catch (error) {
    console.error("[poc][ledger] accounts error", error instanceof Error ? error.message : String(error));
  }
  try {
    const { overview } = await apiV1.listPublishOverview();
    console.log("[poc][ledger] records", JSON.stringify(overview.map(item => ({
      id: item.record.id,
      taskId: item.record.taskId,
      channel: item.record.channel,
      title: item.record.title,
      url: item.record.url,
      hasMetric: !!item.latestMetric,
    }))));
  } catch (error) {
    console.error("[poc][ledger] records error", error instanceof Error ? error.message : String(error));
  }
}

/**
 * 发布后数据回收（PoC）：读作品管理页里标题匹配的作品，记录链接与状态。
 * 只读，不点击发布、不修改作品。
 */
/** 点「已发布/审核中」页签后，检查标题卡片是否仍在列表里。 */
async function tabContainsPublishedCard(view: WebContentsView, label: string, title: string): Promise<boolean> {
  const clicked = await view.webContents.executeJavaScript(`(() => {
    const visible = element => {
      if (!element || !element.isConnected) return false;
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const text = element => (element.innerText || element.textContent || "").replace(/\\s+/g, "").trim();
    const label = ${JSON.stringify(label)};
    const tabs = [...document.querySelectorAll("*")].filter(element =>
      typeof element.click === "function" && !element.children.length && visible(element) && text(element) === label);
    const leaves = tabs.filter(element => !tabs.some(other => other !== element && element.contains(other)));
    if (leaves.length !== 1) return false;
    leaves[0].click();
    return true;
  })()`, true).catch(() => false);
  if (!clicked) return false;
  await new Promise(resolve => setTimeout(resolve, 1_500));
  return await view.webContents.executeJavaScript(`(() => {
    const visible = element => {
      if (!element || !element.isConnected) return false;
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const text = element => (element.innerText || element.textContent || "").replace(/\\s+/g, "").trim();
    const wanted = ${JSON.stringify(title)}.replace(/\\s+/g, "");
    let candidates = [...document.querySelectorAll('.note-card, [data-note-id], [data-testid*="note-card"], .note-item')]
      .filter(card => visible(card) && text(card).includes(wanted));
    if (!candidates.length) {
      for (const leaf of [...document.querySelectorAll("*")].filter(element =>
        !element.children.length && visible(element) && text(element) === wanted)) {
        let ancestor = leaf.parentElement;
        for (let depth = 0; ancestor && ancestor !== document.body && depth < 6; depth++, ancestor = ancestor.parentElement) {
          if (ancestor.querySelector("a[href], img")) { candidates.push(ancestor); break; }
        }
      }
    }
    return candidates.length > 0;
  })()`, false) as boolean;
}

async function collectPublishedNote(_win: BrowserWindow, view: WebContentsView): Promise<void> {
  const title = TEST_TITLE;
  const deadline = Date.now() + 45_000;
  interface Collected {
    foundTitle: boolean;
    noteUrl: string | null;
    status: string | null;
    cardText: string;
    numbers?: string[];
    href: string;
  }
  let collected: Collected | null = null;
  while (Date.now() < deadline) {
    collected = await view.webContents.executeJavaScript(`(() => {
      const visible = element => {
        if (!element || !element.isConnected) return false;
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const text = element => (element.innerText || element.textContent || "").replace(/\\s+/g, "").trim();
      const wanted = ${JSON.stringify(title)}.replace(/\\s+/g, "");
      let candidates = [...document.querySelectorAll('.note-card, [data-note-id], [data-testid*="note-card"], .note-item')]
        .filter(card => visible(card) && text(card).includes(wanted));
      if (!candidates.length) {
        for (const leaf of [...document.querySelectorAll("*")].filter(element =>
          !element.children.length && visible(element) && text(element) === wanted)) {
          let ancestor = leaf.parentElement;
          for (let depth = 0; ancestor && ancestor !== document.body && depth < 6; depth++, ancestor = ancestor.parentElement) {
            if (ancestor.querySelector("a[href], img")) { candidates.push(ancestor); break; }
          }
        }
      }
      candidates = candidates.filter(card => !candidates.some(other => other !== card && card.contains(other)));
      const card = candidates[0];
      if (!card) return { foundTitle: false, noteUrl: null, status: null, cardText: "", href: location.href };
      const ids = new Set();
      const add = value => { if (typeof value === "string" && /^[0-9a-f]{24}$/i.test(value)) ids.add(value); };
      add(card.getAttribute("data-note-id"));
      try { add(JSON.parse(card.getAttribute("data-impression") || "{}")?.noteTarget?.value?.noteId); } catch {}
      for (const anchor of card.querySelectorAll("a[href]")) {
        const match = anchor.href.match(/(?:explore|discovery\\/item)\\/([0-9a-f]{24})/i);
        if (match) add(match[1]);
      }
      const noteId = [...ids][0] ?? null;
      const statuses = ["审核中", "已发布", "发布成功", "未通过", "审核不通过", "发布失败", "违规"];
      const cardText = (card.innerText || card.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 500);
      const numbers = [...card.querySelectorAll("*")].filter(element =>
        !element.children.length && /^\\d+$/.test((element.textContent || "").trim()))
        .map(element => (element.textContent || "").trim()).slice(-10);
      return {
        foundTitle: true,
        noteUrl: noteId ? "https://www.xiaohongshu.com/explore/" + noteId : null,
        status: statuses.find(value => cardText.includes(value)) ?? null,
        cardText,
        numbers,
        href: location.href,
      };
    })()`, false) as Collected;
    if (collected.foundTitle) break;
    await new Promise(resolve => setTimeout(resolve, 1_000));
  }
  if (collected?.foundTitle) {
    collected.status = await tabContainsPublishedCard(view, "已发布", title)
      ? "已发布"
      : await tabContainsPublishedCard(view, "审核中", title)
        ? "审核中"
        : null;
  }
  const screenshot = await captureScreenshotFile();
  const result = { collectedAt: new Date().toISOString(), title, ...(collected ?? {}), screenshot };
  const file = join(pocDir(), `collect-result-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify(result, null, 2), { mode: 0o600 });
  pocStatus = collected?.foundTitle ? "作品管理页已读取" : "作品管理页未找到作品";
  console.log("[poc][collect] result", JSON.stringify(result));
  console.log("[poc][collect] saved", file);
}

/**
 * 发布测试图文（PoC）：确定性找唯一「发布」按钮 → 用户确认 → **只点一次** → 记录落点。
 *
 * 这里不使用视觉点击发布按钮：提交不可逆，按钮定位走 DOM，失败即停，不自动重试。
 * 真实插件还需要服务端 submittedAt 许可/发布台账；本函数只验证内嵌页面能完成提交并留下结果。
 */
async function publishTestPost(quiet = false): Promise<void> {
  const view = pocView;
  const win = pocWindow;
  if (!view || !win || win.isDestroyed()) return;
  if (publishing) {
    if (!quiet) await dialog.showMessageBox(win, { type: "info", message: "已经点过发布，不能重复提交" });
    return;
  }

  // 上传后平台会弹「图片可以编辑啦」提示，先点「我知道了」，避免遮挡发布按钮。
  await view.webContents.executeJavaScript(`(() => {
    const visible = element => {
      if (!element || !element.isConnected) return false;
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const text = element => (element.innerText || element.textContent || "").replace(/\\s+/g, "").trim();
    const candidates = [...document.querySelectorAll('button, [role="button"], *')].filter(element =>
      typeof element.click === "function" && text(element) === "我知道了" && visible(element));
    const leaves = candidates.filter(element => !candidates.some(other => other !== element && element.contains(other)));
    if (leaves.length === 1) { leaves[0].click(); return true; }
    return false;
  })()`, true).catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 400));

  const state = await view.webContents.executeJavaScript(`(() => {
    const visible = element => {
      if (!element || !element.isConnected) return false;
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const text = element => (element.innerText || element.textContent || "").replace(/\\s+/g, "").trim();
    const buttons = [...document.querySelectorAll('button, [role="button"]')].filter(element =>
      text(element) === "发布" && visible(element) && !element.matches("[disabled], [aria-disabled='true']"));
    const title = [...document.querySelectorAll("input")].find(element =>
      /标题/.test(element.getAttribute("placeholder") || "") || element.name === "title")?.value ?? "";
    const editor = [...document.querySelectorAll("[contenteditable='true']")].find(visible);
    const body = editor?.innerText?.trim() ?? "";
    return { buttons: buttons.length, title, bodyLength: body.length, href: location.href };
  })()`, false) as { buttons: number; title: string; bodyLength: number; href: string };

  if (!state.title.trim() || state.bodyLength === 0) {
    const message = `发布前检查未通过：标题 ${state.title.length} 字、正文 ${state.bodyLength} 字`;
    if (quiet) console.error("[poc][publish] blocked", message);
    else await dialog.showMessageBox(win, { type: "error", message: "内容未填写完整，未发布", detail: message });
    return;
  }
  if (!quiet) {
    const answer = await dialog.showMessageBox(win, {
      type: "warning",
      message: "确认发布这篇测试图文？",
      detail: [
        `标题：${state.title}`,
        `正文：${state.bodyLength} 字`,
        `发布按钮：${state.buttons === 1 ? "DOM 唯一定位" : `DOM 命中 ${state.buttons} 个，将由管理员 Qwen 定位后点击一次`}`,
        "提交不可逆，只会点击一次；失败也不会自动重试。",
        "请确认当前是测试账号，并已在页面上检查图片与内容。",
      ].join("\n"),
      buttons: ["取消", "确认发布（不可撤销）"],
      defaultId: 0,
      cancelId: 0,
    });
    if (answer.response !== 1) return;
  }

  const beforeUrl = view.webContents.getURL();
  const submittedAt = new Date().toISOString();
  publishing = true;
  let clickedSomething = false;
  let clickedBy: "dom" | "vision" | null = null;
  try {
    if (state.buttons === 1) {
      const clicked = await view.webContents.executeJavaScript(`(() => {
      const visible = element => {
        if (!element || !element.isConnected) return false;
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const text = element => (element.innerText || element.textContent || "").replace(/\\s+/g, "").trim();
      const buttons = [...document.querySelectorAll('button, [role="button"]')].filter(element =>
        text(element) === "发布" && visible(element) && !element.matches("[disabled], [aria-disabled='true']"));
      if (buttons.length !== 1) return { ok: false, reason: "发布按钮数量=" + buttons.length };
      buttons[0].click();
      return { ok: true };
      })()`, true) as { ok: boolean; reason?: string };
      if (!clicked.ok) throw new Error(clicked.reason || "发布按钮点击失败");
      clickedSomething = true;
      clickedBy = "dom";
    } else {
      // DOM 找不到唯一发布按钮（自定义组件/Shadow DOM）时，只有在这个已确认的发布动作里
      // 才允许视觉定位后点击一次；普通视觉菜单仍然只高亮。
      const outcome = await runVisionLocate(win, view, "publish-button", {
        autoClick: true,
        quiet: true,
        skipConsent: true,
        allowPublishClick: true,
      });
      if (outcome !== "clicked") {
        publishing = false;
        const message = `发布按钮 DOM 数量=${state.buttons}，视觉定位未通过（${outcome}）`;
        if (quiet) console.error("[poc][publish] blocked", message);
        else await dialog.showMessageBox(win, { type: "error", message: "发布按钮未定位，未发布", detail: message });
        return;
      }
      clickedSomething = true;
      clickedBy = "vision";
    }

    let landedUrl = beforeUrl;
    let confirmed = false;
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 1_000));
      const current = view.webContents.getURL();
      let bodyText = "";
      try { bodyText = await view.webContents.executeJavaScript("document.body?.innerText || ''", false) as string; } catch { /* 页面导航中 */ }
      if (current !== beforeUrl || /发布成功|笔记发布成功|已发布/.test(bodyText)) {
        landedUrl = current;
        confirmed = true;
        break;
      }
    }

    const screenshot = await captureScreenshotFile();
    const result = {
      submittedAt,
      title: state.title,
      bodyLength: state.bodyLength,
      beforeUrl,
      landedUrl,
      confirmed,
      clickedBy,
      buttonCount: state.buttons,
      screenshot,
    };
    const resultFile = join(pocDir(), `publish-result-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(resultFile, JSON.stringify(result, null, 2), { mode: 0o600 });
    pocStatus = confirmed ? "已提交，结果已记录" : "已点击发布，结果待核对";
    console.log("[poc][publish] result", JSON.stringify(result));
    if (!quiet) {
      await dialog.showMessageBox(win, {
        type: confirmed ? "info" : "warning",
        message: confirmed ? "已点击发布并记录落点" : "已点击发布，但未确认平台接收",
        detail: [
          `落点：${landedUrl}`,
          `结果文件：${resultFile}`,
          confirmed ? "请在平台确认作品状态。" : "不要重复点击发布；请到作品管理页核对。",
        ].join("\n"),
        buttons: ["知道了"],
      });
    }
  } catch (error) {
    if (!clickedSomething) publishing = false;
    else pocStatus = "已点击发布，结果记录失败";
    const message = error instanceof Error ? error.message : String(error);
    if (quiet) console.error("[poc][publish] failed", message);
    else await dialog.showMessageBox(win, {
      type: clickedSomething ? "warning" : "error",
      message: clickedSomething ? "已点击发布，但结果记录失败" : "发布未完成",
      detail: clickedSomething ? `${message}\n不要重复点击发布，请到作品管理页核对。` : message,
    });
  }
}

/** 视觉兜底：先定位并点击「上传图文」入口，再走既有的上传/填写流程。 */
async function visionAssistFill(): Promise<void> {
  const view = pocView;
  const win = pocWindow;
  if (!view || !win || win.isDestroyed()) return;
  const outcome = await runVisionLocate(win, view, "image-upload-entry", { autoClick: true });
  if (outcome !== "clicked") return;
  await new Promise(resolve => setTimeout(resolve, 900));
  await fillTestPost();
}

async function captureScreenshotFile(): Promise<string> {
  const view = pocView;
  if (!view) throw new Error("内嵌视图不存在");
  let image = await view.webContents.capturePage();
  for (let attempt = 0; attempt < 2 && image.isEmpty(); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 350));
    image = await view.webContents.capturePage();
  }
  if (image.isEmpty()) throw new Error("截图失败：页面当前不可见或尚未加载");
  const file = join(pocDir(), `publish-${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
  writeFileSync(file, image.toPNG(), { mode: 0o600 });
  return file;
}

async function captureScreenshot(): Promise<void> {
  const win = pocWindow;
  if (!win || win.isDestroyed()) return;
  try {
    const file = await captureScreenshotFile();
    const result = await dialog.showMessageBox(win, {
      type: "info",
      message: "截图已保存",
      detail: file,
      buttons: ["在文件夹中显示", "知道了"],
      defaultId: 1,
      cancelId: 1,
    });
    if (result.response === 0) shell.showItemInFolder(file);
  } catch (error) {
    await dialog.showMessageBox(win, {
      type: "error",
      message: "截图失败",
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

async function clearLoginState(): Promise<void> {
  const win = pocWindow;
  const view = pocView;
  if (!win || !view || win.isDestroyed()) return;
  const answer = await dialog.showMessageBox(win, {
    type: "warning",
    message: "清除小红书登录态？",
    detail: "会清除本 PoC 分区里的 Cookie 与站点存储，下次需要重新扫码。不会影响你日常浏览器里的登录。",
    buttons: ["取消", "清除"],
    defaultId: 0,
    cancelId: 0,
  });
  if (answer.response !== 1) return;
  const ses = session.fromPartition(POC_PARTITION);
  await ses.clearStorageData({ storages: ["cookies", "localstorage", "indexdb", "cachestorage", "serviceworkers"] });
  await ses.clearCache();
  await view.webContents.loadURL(XHS_PUBLISH_URL);
}
