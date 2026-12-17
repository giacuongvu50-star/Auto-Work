import { fetchPageText, isDownloadUrl } from "../../fetcher";

export interface ProductResearch {
  assetNotice?:string;
  ok: boolean;
  inputKind: "webpage" | "download";
  sources: { url: string; text: string; depth: number; discoveredFrom?: string; readAt: string }[];
  gaps: string[];
  text: string;
}

/** Follow only relevant links explicitly published by the supplied product site. */
export function selectProductLinks(links: { url: string; label: string }[], base: string): string[] {
  const origin = new URL(base);
  const ranked = new Map<string, number>();
  for (const link of links) {
    try {
      const url = new URL(link.url, base);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port !== origin.port || isDownloadUrl(url.href)) continue;
      // Permit the site's documentation subdomain, never unrelated external links.
      if (url.hostname !== origin.hostname && url.hostname !== `docs.${origin.hostname.replace(/^www\./, "")}` && url.hostname !== `help.${origin.hostname.replace(/^www\./, "")}`) continue;
      if (/logout|signout|delete|checkout|unsubscribe|login|signin|signup|oauth|payment|登录|注册|支付/i.test(`${url.pathname} ${url.search} ${link.label}`)) continue;
      url.hash = "";
      if (url.href === origin.href) continue;
      const hint = `${link.label} ${url.pathname}`;
      const score = /常见问题|案例|场景|定价|价格|faq|pricing|use.?cases|case.?stud|customers/i.test(hint) ? 4
        : /快速|入门|开始使用|教程|quick.?start|getting.?started|tutorial/i.test(hint) ? 3
        : /帮助|文档|指南|使用方法|docs|help|guide/i.test(hint) ? 2
          : /功能|产品介绍|features|product|关于我们|关于产品|about|download|下载/i.test(hint) ? 1 : 0;
      if (score) ranked.set(url.href, Math.max(ranked.get(url.href) ?? 0, score));
    } catch { /* Ignore malformed links. */ }
  }
  return [...ranked].sort((a, b) => b[1] - a[1]).map(([url]) => url).slice(0, 30);
}

export async function researchProduct(url: string, signal?: AbortSignal, reader = fetchPageText): Promise<ProductResearch> {
  const result: ProductResearch = { ok: false, inputKind: isDownloadUrl(url) ? "download" : "webpage", sources: [], gaps: [], text: "" };
  const first = await reader(url, signal);
  if (!first.ok || !first.text) {
    if (first.unsupported) result.inputKind = "download";
    result.gaps.push(first.error ?? "未能读取产品介绍，请提供官网或使用文档。");
    return result;
  }
  const base = first.url ?? url;
  result.sources.push({ url: base, text: first.text, depth: 0, readAt: new Date().toISOString() });
  if (first.incomplete) result.gaps.push(`入口页部分正文或动态场景未完整读取：${base}`);
  const visited = new Set([base, url]);
  let queue = selectProductLinks(first.links ?? [], base).map(link => ({ link, parent: base, depth: 1 }));
  if (!queue.length) result.gaps.push("未发现可继续读取的相关链接；动态按钮、折叠内容及登录后页面尚未考察。");
  const childSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(reader === fetchPageText ? 12_000 : 45_000)]);
  let attempted = 0;
  while (queue.length && attempted < 6 && !childSignal.aborted) {
    const batch = queue.splice(0, Math.min(reader === fetchPageText ? 3 : 1, 6 - attempted)).filter(item => {
      if (visited.has(item.link)) return false;
      visited.add(item.link);
      return true;
    });
    attempted += batch.length;
    const pages = await Promise.all(batch.map(async item => {
      try { return { ...item, page: await reader(item.link, childSignal) }; }
      catch { return { ...item, page: { ok: false, error: "页面读取异常，可补充该页内容后继续" } }; }
    }));
    for (const { link, parent, depth, page } of pages) {
      if (page.ok && page.text) {
        const finalUrl = page.url ?? link;
        // 重定向至登录页或外站的内容不能充当产品证据。
        if (finalUrl !== link && !selectProductLinks([{ url: finalUrl, label: "产品介绍" }], base).length) {
          result.gaps.push(`未采纳 ${link}：跳转至考察范围外页面`);
          continue;
        }
        if (!result.sources.some(source => source.url === finalUrl)) {
          result.sources.push({ url: finalUrl, text: page.text, depth, discoveredFrom: parent, readAt: new Date().toISOString() });
        }
        if (page.incomplete) result.gaps.push(`部分正文或动态场景未完整读取：${finalUrl}`);
        visited.add(finalUrl);
        if (depth < 2) {
          const children = selectProductLinks(page.links ?? [], finalUrl);
          // 同时按入口站点校验，不能逐层漂移至新的子域。
          queue.push(...selectProductLinks(children.map(url => ({ url, label: "产品介绍" })), base)
            .filter(url => !visited.has(url) && !queue.some(item => item.link === url))
            .map(link => ({ link, parent: finalUrl, depth: depth + 1 })));
        }
      } else result.gaps.push(`未能读取 ${link}：${page.error ?? "暂无正文"}`);
    }
  }
  if (signal?.aborted) return { ...result, ok: false, sources: [], gaps: ["资料读取已取消"], text: "" };
  if (queue.length || childSignal.aborted) result.gaps.push("已达到本次页数或时间预算，相关页面尚未全部读取。");
  result.gaps.push("本次为页面正文考察，未验证首屏布局、动态交互或 App 实际功能；网页未写明不代表产品没有。");
  result.ok = true;
  result.text = result.sources.map((source, i) => `【资料 ${i + 1}｜${source.depth === 0 ? "用户提供的入口页" : "相关子页面"}】${source.url}\n发现于：${source.discoveredFrom ?? "用户提供"}；读取时间：${source.readAt}\n${source.text}`).join("\n\n") + `\n\n【考察缺口】\n${result.gaps.join("\n")}`;
  return result;
}
