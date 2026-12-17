import { BrowserWindow } from "electron";

/**
 * 落地页抓取(A 线诊断输入)。
 * 策略:先静态抓取(快);正文过薄(SPA 纯前端渲染)时,用隐藏 BrowserWindow
 * 做无头渲染兜底,提取渲染后的 document.body.innerText。
 * 只抓取用户主动提供的自己产品的 URL,不做任何平台内容抓取。
 */

export interface FetchPageResult {
  ok: boolean;
  text?: string;
  error?: string;
  url?: string;
  links?: { url: string; label: string }[];
  unsupported?: boolean;
  incomplete?: boolean;
}

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

/** 静态正文低于该阈值视为"过薄",触发渲染兜底 */
const THIN_THRESHOLD = 200;

function combine(title: string, desc: string, body: string): string {
  return [title && `【标题】${title}`, desc && `【描述】${desc}`, body]
    .filter(Boolean)
    .join("\n")
    .slice(0, 8000);
}

async function fetchStatic(url: URL, externalSignal?: AbortSignal): Promise<FetchPageResult> {
  try {
    // 评审 #154 真实 dogfooding:外部 signal(对话 35s 兜底或用户点"停止")与内部 15s 计时合并,
    // 任一触发都立即 reject 并清 timer,避免主进程请求被静默挂在 35s+
    const internal = new AbortController();
    const timer = setTimeout(() => internal.abort(), 15000);
    const signal = externalSignal
      ? AbortSignal.any([internal.signal, externalSignal])
      : internal.signal;
    const onExternalAbort = () => clearTimeout(timer);
    if (externalSignal) externalSignal.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const res = await fetch(url.toString(), {
        signal,
        redirect: "follow",
        headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*" },
      });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };

      const type = res.headers.get("content-type") ?? "";
      if (isDownloadUrl(res.url || url.toString()) || /attachment/i.test(res.headers.get("content-disposition") ?? "") || (type && !/text\/|application\/xhtml\+xml/i.test(type))) {
        await res.body?.cancel();
        return { ok: false, unsupported: true, error: "这是下载文件，未下载或运行软件。请提供产品官网、下载介绍页或使用文档。" };
      }
      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let html = "";
      let bytes = 0;
      if (reader) {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > 1_000_000) break;
            html += decoder.decode(value, { stream: true });
          }
          html += decoder.decode();
        } finally { await reader.cancel(); }
      }
      const finalUrl = res.url || url.toString();
      const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? "";
      const metaDesc =
        /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i.exec(html)?.[1]?.trim() ?? "";
      const body = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/\s+/g, " ")
        .trim();

      const combined = combine(title, metaDesc, body);
      if (!combined) return { ok: false, error: "页面无可提取文本" };
      return { ok: true, text: combined, url: finalUrl, links: extractProductLinks(html, finalUrl) };
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
    }
  } catch (err) {
    const message = err instanceof Error && err.name === "AbortError" ? "抓取超时(15s)" : String(err);
    return { ok: false, error: `抓取失败:${message}` };
  }
}

/** 无头渲染兜底:隐藏窗口加载页面,等首屏渲染后提取正文 */
function fetchRendered(url: string, externalSignal?: AbortSignal): Promise<FetchPageResult> {
  return new Promise<FetchPageResult>((resolve) => {
    let win: BrowserWindow | null = new BrowserWindow({
      show: false,
      width: 1280,
      height: 900,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        images: false,
        webgl: false,
      },
    });
    let settled = false;
    let extractTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: FetchPageResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      clearTimeout(extractTimer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
      win?.destroy();
      win = null;
      resolve(result);
    };

    const extract = async (): Promise<void> => {
      if (!win || settled) return;
      try {
        const raw = (await win.webContents.executeJavaScript(
          `(() => {
            const title = document.title || "";
            const desc = document.querySelector('meta[name="description"]')?.getAttribute("content") || "";
            const body = document.body ? document.body.innerText : "";
            const links = Array.from(document.querySelectorAll('a[href]')).slice(0, 300).map(a => ({ url: a.href, label: a.textContent || "" }));
            return JSON.stringify({ title, desc, body, links, url: location.href });
          })()`,
          true,
        )) as string;
        const { title, desc, body, links = [], url: finalUrl = url } = JSON.parse(raw) as { title: string; desc: string; body: string; links?: { url: string; label: string }[]; url?: string };
        const combined = combine(title.trim(), desc.trim(), body.replace(/\s+/g, " ").trim());
        if (combined.trim().length < 30) {
          finish({ ok: false, error: "页面渲染后仍无可提取文本,请直接粘贴产品介绍" });
        } else {
          finish({ ok: true, text: combined, url: finalUrl, links });
        }
      } catch (err) {
        finish({ ok: false, error: `渲染抓取失败:${err instanceof Error ? err.message : String(err)}` });
      }
    };

    // Hard deadline must resolve even when the renderer or executeJavaScript hangs.
    const hardTimer = setTimeout(() => finish({ ok: false, error: "页面渲染超时(20s)" }), 20000);

    // 外部 signal 触发(用户取消 / 35s 兜底) → 立即拆窗并按取消原因返回
    const onExternalAbort = () => {
      finish({ ok: false, error: "抓取已取消" });
    };
    if (externalSignal) {
      if (externalSignal.aborted) {
        finish({ ok: false, error: "抓取已取消" });
        return;
      }
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }

    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("did-finish-load", () => {
      // 给 SPA 首屏渲染留 2.5s
      clearTimeout(extractTimer);
      extractTimer = setTimeout(() => void extract(), 2500);
    });
    win.webContents.on("did-fail-load", (_e, code, desc) => {
      finish({ ok: false, error: `页面加载失败(${code} ${desc})` });
    });
    void win.loadURL(url, { userAgent: UA }).catch(() => finish({ ok: false, error: "页面加载失败" }));
  });
}

export async function fetchPageText(url: string, signal?: AbortSignal): Promise<FetchPageResult> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: "链接格式不正确" };
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    return { ok: false, error: "仅支持 http/https 链接" };
  }

  if (isDownloadUrl(url)) return { ok: false, unsupported: true, error: "这是安装包或文件直链，未下载或运行。请提供产品官网、下载介绍页或使用文档。" };
  const staticRes = await fetchStatic(parsed, signal);
  if (staticRes.unsupported) return staticRes;
  if (staticRes.ok && (staticRes.text?.length ?? 0) >= THIN_THRESHOLD) {
    return staticRes;
  }

  // 静态内容过薄(SPA)或失败 → 无头渲染兜底
  const rendered = await fetchRendered(parsed.toString(), signal);
  if (signal?.aborted) return { ok: false, error: "抓取已取消" };
  if (rendered.ok) return rendered;
  return staticRes.ok ? staticRes : rendered;
}

/** File URLs are never rendered in Electron or executed. */
export function isDownloadUrl(value: string): boolean {
  try { return /\.(?:exe|msi|dmg|pkg|apk|ipa|zip|rar|7z|gz|deb|rpm|pdf)$/i.test(new URL(value).pathname); }
  catch { return false; }
}

function extractProductLinks(html: string, base: string): { url: string; label: string }[] {
  const links: { url: string; label: string }[] = [];
  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try { links.push({ url: new URL(match[1].replace(/&amp;/g, "&"), base).href, label: match[2].replace(/<[^>]+>/g, " ").trim() }); } catch { /* malformed link */ }
    if (links.length >= 300) break;
  }
  return links;
}
