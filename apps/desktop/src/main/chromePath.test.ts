import { describe, expect, it } from "vitest";
import { chromeCandidates, edgeCandidates, resolveChromePath, resolveCollectionBrowserPaths } from "./chromePath";
describe("Chrome 安装路径", () => {
  it("Windows 不把空引号拼进路径，并找到标准安装", () => {
    const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
    const env = { PROGRAMFILES: '""', LOCALAPPDATA: '""' };
    expect(chromeCandidates("win32", env, "C:\\Users\\test").every(p => !p.includes('"'))).toBe(true);
    expect(resolveChromePath({ platform: "win32", env, home: "C:\\Users\\test", isFile: p => p === chrome })).toBe(chrome);
  });
  it("支持用户目录安装与自定义系统盘", () => {
    const chrome = "D:\\Users\\test\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe";
    expect(resolveChromePath({ platform: "win32", env: { LOCALAPPDATA: '"D:\\Users\\test\\AppData\\Local"', SystemDrive: "D:" }, home: "D:\\Users\\test", isFile: p => p === chrome })).toBe(chrome);
  });
  it("支持 macOS 用户 Applications", () => {
    const chrome = "/Users/test/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    expect(resolveChromePath({ platform: "darwin", env: {}, home: "/Users/test", isFile: p => p === chrome })).toBe(chrome);
  });
  it("数据插件在 Windows 保留 Edge 候选", () => {
    const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
    expect(edgeCandidates("win32", {}, "C:\\Users\\test")).toContain(edge);
    expect(resolveCollectionBrowserPaths({ platform: "win32", env: {}, home: "C:\\Users\\test", isFile: p => p === edge })).toEqual([edge]);
  });
  it("数据插件在 macOS 支持 Edge", () => {
    const edge = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
    expect(resolveCollectionBrowserPaths({ platform: "darwin", env: {}, home: "/Users/test", isFile: p => p === edge })).toEqual([edge]);
  });
  it("数据插件同时安装时先尝试 Chrome，再尝试 Edge", () => {
    const chrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
    const edge = "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe";
    expect(resolveCollectionBrowserPaths({ platform: "win32", env: {}, home: "C:\\Users\\test", isFile: p => p === chrome || p === edge })).toEqual([chrome, edge]);
  });
  it("数据插件允许单独指定浏览器路径", () => {
    const edge = "D:\\Browser\\msedge.exe";
    expect(resolveCollectionBrowserPaths({ platform: "win32", env: { GRAVITY_COLLECTION_BROWSER_PATH: edge }, isFile: p => p === edge })).toEqual([edge]);
  });
  it("显式自定义路径检查存在性，不接受不存在的文件", () => {
    expect(() => resolveChromePath({ platform: "win32", env: { GRAVITY_CHROME_PATH: '""\\Google Chrome\\Application\\chrome.exe' }, isFile: () => false })).toThrow("GRAVITY_CHROME_PATH");
    expect(resolveChromePath({ platform: "win32", env: { GRAVITY_CHROME_PATH: '"D:\\Browser\\chrome.exe"' }, isFile: () => true })).toBe("D:\\Browser\\chrome.exe");
  });
  it("没有安装时提示安装，不尝试不存在的 bundled Chromium", () => {
    expect(() => resolveChromePath({ platform: "win32", env: {}, home: "C:\\Users\\test", isFile: () => false })).toThrow("请安装 Chrome");
  });
});
