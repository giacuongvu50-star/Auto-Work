import { afterEach, expect, it, vi } from "vitest";
import { readDouyinSelfIdentity, readDouyinSelfIdentityWithNumber } from "./douyin-self-identity";

afterEach(() => vi.unstubAllGlobals());

it("只从本人主页内容脚本读取合法账号，并在读完后关闭临时标签", async () => {
  const accountId = "MS4wLjABAAAAabcdefghijklmnop";
  const removed: number[] = [];
  vi.stubGlobal("chrome", { tabs: {
    create: async (options: { url: string; active: boolean }) => {
      expect(options).toEqual({ url: "https://www.douyin.com/user/self", active: false });
      return { id: 83 };
    },
    sendMessage: async () => ({ accountId }),
    remove: async (id: number) => { removed.push(id); },
  } });
  expect(await readDouyinSelfIdentity()).toBe(accountId);
  expect(removed).toEqual([83]);
});

it("联合读取本人主页 sec_uid 与公开抖音号", async () => {
  const accountId = "MS4wLjABAAAAabcdefghijklmnop";
  vi.stubGlobal("chrome", { tabs: {
    create: async () => ({ id: 84 }),
    sendMessage: async () => ({ accountId, douyinNumber: "22549545092" }),
    remove: async () => {},
  } });
  expect(await readDouyinSelfIdentityWithNumber()).toEqual({ accountId, douyinNumber: "22549545092" });
});
