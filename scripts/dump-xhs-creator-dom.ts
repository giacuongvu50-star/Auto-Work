/**
 * 小红书创作者后台 DOM dump(dogfooding 期辅助)。
 *
 * 用法:
 * 1. 关闭所有 Chrome,然后用 --remote-debugging-port 启动(保留 XHS 已登录态):
 *    macOS:
 *      /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
 *        --remote-debugging-port=9222 \
 *        --user-data-dir="$HOME/Library/Application Support/Google/Chrome"
 *    Windows(在 cmd):
 *      "C:\Program Files\Google\Chrome\Application\chrome.exe" ^
 *        --remote-debugging-port=9222 ^
 *        --user-data-dir="%LOCALAPPDATA%\Google\Chrome\User Data"
 *    Linux:
 *      google-chrome --remote-debugging-port=9222 \
 *        --user-data-dir="$HOME/.config/google-chrome"
 *
 * 2. 在 Chrome 里正常登录小红书(creator.xiaohongshu.com),进入发布/草稿/笔记管理页面
 *
 * 3. 跑脚本:
 *    pnpm tsx scripts/dump-xhs-creator-dom.ts
 *
 * 4. 把输出的 JSON 贴 issue 评论或发给 Claude,跟 xiaohongshu-publish.ts
 *    现有 SELECTORS 常量对照,看哪些 selector 还匹配 / 哪些已失效。
 */

import { request as httpsRequest } from "node:http";

const SELECTOR_CANDIDATES = {
  accountLinks: 'a[href*="/user/profile/"]',
  uploadTabs: '[role="tab"], .creator-tab, .upload-tab, .tab-item',
  fileInputs: 'input[type="file"]',
  editors: '[contenteditable="true"]',
  titleInputs: 'input[placeholder*="标题"], input[type="text"]',
  buttons: 'button, [role="button"]',
  uploadMarkers: '.upload-success, .img-item, [data-testid*="uploaded"]',
  noteCards: '[data-note-id], .note-item, [data-testid*="note"]',
};

interface Tab {
  id: string;
  url: string;
  title: string;
  type: string;
  webSocketDebuggerUrl: string;
}

function fetchTabs(): Promise<Tab[]> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      { host: "127.0.0.1", port: 9222, path: "/json", method: "GET" },
      (res) => {
        let body = "";
        res.on("data", (chunk: Buffer) => (body += chunk.toString()));
        res.on("end", () => {
          try {
            resolve(JSON.parse(body) as Tab[]);
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function main(): void {
  void (async () => {
    console.error("[dump-xhs-creator-dom] 列 Chrome tabs...");
    const tabs = await fetchTabs();
    const creatorTabs = tabs.filter((t) => t.type === "page" && /xiaohongshu\.com/.test(t.url));
    if (!creatorTabs.length) {
      console.error("[dump-xhs-creator-dom] 没找到 XHS tab。先按文件头说明启动 Chrome + 登录 XHS 创作者后台。");
      process.exit(1);
    }
    console.error(`[dump-xhs-creator-dom] 找到 ${creatorTabs.length} 个 XHS tab:`);
    for (const tab of creatorTabs) console.error(`  - ${tab.title} (${tab.url})`);

    // 用 HTTP fetch 让用户在 Chrome DevTools Console 跑 dump 脚本
    // 这里只输出 instructions,真正的 dump snippet 在 docs/20 里
    const script = makeDumpSnippet(creatorTabs);
    console.log(script);
  })();
}

function makeDumpSnippet(tabs: Tab[]): string {
  return `
/* 复制下面这段到 Chrome DevTools Console 跑(在 ${tabs[0]?.title ?? "XHS tab"}):

(function() {
  const SELECTORS = ${JSON.stringify(SELECTOR_CANDIDATES, null, 2)};
  const out = { url: location.href, title: document.title, ts: Date.now(), candidates: {} };
  for (const [k, sel] of Object.entries(SELECTORS)) {
    const els = [...document.querySelectorAll(sel)];
    out.candidates[k] = els.slice(0, 15).map((el, i) => ({
      index: i,
      tag: el.tagName,
      visible: !!(el.offsetParent || el.offsetWidth || el.offsetHeight),
      cls: (typeof el.className === "string" ? el.className : "").slice(0, 120),
      testid: el.getAttribute("data-testid") || "",
      status: el.getAttribute("data-status") || "",
      noteId: el.getAttribute("data-note-id") || "",
      href: el.getAttribute && el.getAttribute("href") || "",
      text: (el.textContent || "").trim().slice(0, 100),
      accept: el.getAttribute && el.getAttribute("accept") || "",
      placeholder: el.getAttribute && el.getAttribute("placeholder") || "",
      disabled: el.disabled === true,
      ariaDisabled: el.getAttribute("aria-disabled") || "",
    }));
  }
  out.urlPath = location.pathname;
  return JSON.stringify(out, null, 2);
})()

输出 JSON 复制,贴 issue 评论或发给 Claude。
*/
`;
}

main();