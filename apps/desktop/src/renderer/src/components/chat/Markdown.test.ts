import { describe, expect, it } from "vitest";
import { isSafeUrl } from "./Markdown";

/**
 * 链接协议白名单。
 *
 * 链接文本来自模型输出,而模型上下文里混有 fetch_product_page 抓回的任意网页内容 ——
 * 存在「恶意页面诱导模型复述构造过的链接」这条间接注入路径。点击最终会走到主进程的
 * shell.openExternal(),把 url 交给操作系统执行,所以危险的不是 http 而是下面这些。
 */
describe("isSafeUrl", () => {
  it("放行 http / https / mailto", () => {
    for (const u of [
      "http://example.com",
      "https://example.com/a?b=1#c",
      "HTTPS://EXAMPLE.COM",
      "mailto:a@b.com",
    ]) {
      expect(isSafeUrl(u), u).toBe(true);
    }
  });

  it("挡住会被操作系统直接执行的协议", () => {
    for (const u of [
      "file:///etc/passwd",
      "file:///C:/Windows/System32",
      "smb://attacker/share",          // Windows 上可致 NTLM hash 外泄
      "search-ms:query=x",             // Windows 已有在野利用
      "ms-msdt:/id",                   // 同上
      "javascript:alert(1)",
      "data:text/html,<script>x</script>",
      "vbscript:msgbox",
    ]) {
      expect(isSafeUrl(u), u).toBe(false);
    }
  });

  it("挡住相对路径(桌面应用里没有意义)与空值", () => {
    for (const u of ["./docs/x.md", "../a", "/abs/path", "", "   "]) {
      expect(isSafeUrl(u), JSON.stringify(u)).toBe(false);
    }
  });

  it("前后空白不影响判定,不能靠空格绕过", () => {
    expect(isSafeUrl("  https://example.com  ")).toBe(true);
    expect(isSafeUrl("  file:///etc/passwd  ")).toBe(false);
    expect(isSafeUrl("\tjavascript:alert(1)")).toBe(false);
  });
});
