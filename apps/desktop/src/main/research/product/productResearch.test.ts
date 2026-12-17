import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../../fetcher", () => ({ fetchPageText: vi.fn(), isDownloadUrl: (url: string) => /\.dmg(?:\?|$)/.test(url) }));
import { fetchPageText } from "../../fetcher";
import { researchProduct, selectProductLinks } from "./productResearch";
const fetchPage = vi.mocked(fetchPageText);
beforeEach(() => vi.resetAllMocks());
describe("product research", () => {
  it("prioritizes onboarding, permits linked docs, excludes external and binary links", () => {
    expect(selectProductLinks([
      { url: "/features", label: "功能" },
      { url: "https://evil.example/guide", label: "教程" },
      { url: "https://docs.example.com/start", label: "快速入门" },
      { url: "/app.dmg", label: "下载" },
      { url: "/help", label: "帮助" },
      { url: "/logout", label: "使用指南" },
      { url: "/help#one", label: "帮助" },
    ], "https://example.com/")).toEqual(["https://docs.example.com/start", "https://example.com/help", "https://example.com/features"]);
  });
  it("keeps sources and records unavailable docs without inventing steps", async () => {
    fetchPage.mockResolvedValueOnce({ ok: true, text: "产品介绍", links: [{ url: "/guide", label: "使用指南" }, { url: "/help", label: "帮助" }] });
    fetchPage.mockResolvedValueOnce({ ok: true, text: "上传文件后点击生成，下载报表" });
    fetchPage.mockResolvedValueOnce({ ok: false, error: "HTTP 404" });
    const result = await researchProduct("https://example.com/");
    expect(result.ok).toBe(true);
    expect(result.sources).toHaveLength(2);
    expect(result.text).toContain("https://example.com/guide");
    expect(result.text).toContain("上传文件后点击生成");
    expect(result.gaps[0]).toContain("HTTP 404");
  });
  it("retains successful sources if a renderer throws for one related page", async () => {
    fetchPage.mockResolvedValueOnce({ ok: true, text: "产品介绍", links: [{ url: "/guide", label: "使用指南" }, { url: "/help", label: "帮助" }] });
    fetchPage.mockRejectedValueOnce(new Error("renderer unavailable"));
    fetchPage.mockResolvedValueOnce({ ok: true, text: "可用帮助资料" });
    const result = await researchProduct("https://example.com/");
    expect(result.ok).toBe(true);
    expect(result.sources.map(s => s.text)).toEqual(["产品介绍", "可用帮助资料"]);
    expect(result.gaps[0]).toContain("页面读取异常");
  });
  it("explains direct downloads and does not crawl them", async () => {
    fetchPage.mockResolvedValue({ ok: false, unsupported: true, error: "请提供产品官网" });
    const result = await researchProduct("https://example.com/app.dmg");
    expect(result.inputKind).toBe("download");
    expect(result.ok).toBe(false);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });
  it("does not report cancelled partial research as success", async () => {
    const controller = new AbortController();
    fetchPage.mockImplementation(async () => { controller.abort(); return { ok: true, text: "partial" }; });
    const result = await researchProduct("https://example.com/", controller.signal);
    expect(result.ok).toBe(false);
    expect(result.sources).toEqual([]);
  });
});

it("discovers FAQ, cases and pricing and follows a second level with provenance", async () => {
  fetchPage.mockImplementation(async url => ({ ok: true, url, text: `正文 ${url}`,
    links: url === "https://example.com/" ? [
      { url: "/faq", label: "FAQ" }, { url: "/cases", label: "案例" }, { url: "/pricing", label: "价格" },
    ] : url.endsWith("/cases") ? [{ url: "/features/report", label: "报表功能" }] : [],
  }));
  const result = await researchProduct("https://example.com/");
  expect(result.sources).toHaveLength(5);
  expect(result.sources.at(-1)).toMatchObject({ url: "https://example.com/features/report", depth: 2, discoveredFrom: "https://example.com/cases" });
  expect(result.text).toContain("未验证首屏布局");
  expect(result.text).toContain("读取时间");
});

it("bounds traversal, avoids cycles and does not follow login or checkout links", async () => {
  const links = Array.from({ length: 12 }, (_, i) => ({ url: `/features/${i}`, label: "功能" }));
  expect(selectProductLinks([{ url: "/login?next=/guide", label: "文档" }, { url: "/checkout", label: "价格" }], "https://example.com/")).toEqual([]);
  fetchPage.mockImplementation(async url => ({ ok: true, text: "产品资料", url, links: [...links, { url: "/", label: "产品" }] }));
  const result = await researchProduct("https://example.com/");
  expect(fetchPage).toHaveBeenCalledTimes(7);
  expect(new Set(result.sources.map(s => s.url)).size).toBe(7);
  expect(result.gaps.join()).toContain("预算");
});

it("does not adopt unrelated redirects as product evidence", async () => {
  fetchPage.mockResolvedValueOnce({ ok: true, text: "首页", links: [{ url: "/faq", label: "FAQ" }] });
  fetchPage.mockResolvedValueOnce({ ok: true, text: "不可信外站", url: "https://other.example/faq" });
  const result = await researchProduct("https://example.com/");
  expect(result.sources).toHaveLength(1);
  expect(result.gaps.join()).toContain("范围外");
});

it("retains footer features beyond the old excerpt and follows the about page on the first read", async () => {
  const home = "https://example.com/";
  fetchPage.mockImplementation(async url => url === home
    ? { ok: true, text: "产品首页".repeat(2100) + "页尾的隐私与多端支持", links: [{ url: "/about", label: "关于" }] }
    : { ok: true, text: "产品适用人群" });
  const result = await researchProduct(home);
  expect(result.text).toContain("页尾的隐私与多端支持");
  expect(result.text).toContain("产品适用人群");
});
