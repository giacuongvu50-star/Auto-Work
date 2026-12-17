import { describe, expect, it, vi } from "vitest";
import { BILIBILI_UPLOAD_URL, bilibiliIdentityForSender, bilibiliMidFromCookies, isBilibiliUploadSender } from "./bilibili-identity";

const sender = { id: "gravity-extension", url: BILIBILI_UPLOAD_URL, tab: { id: 42 } };
const cookies = [{ name: "DedeUserID", value: "12345678" }, { name: "SESSDATA", value: "session" }];

describe("B 站投稿身份", () => {
  it("只接受当前扩展在指定投稿标签页发出的请求", () => {
    expect(isBilibiliUploadSender(sender, sender.id)).toBe(true);
    expect(isBilibiliUploadSender({ ...sender, url: 'https://www.bilibili.com/video/BV1kYpF6FEqw/?x=1' }, sender.id)).toBe(true);
    expect(isBilibiliUploadSender({ ...sender, url: 'https://www.bilibili.com/' }, sender.id)).toBe(false);
    expect(isBilibiliUploadSender({ ...sender, url: 'https://www.bilibili.com.evil.test/video/BV1kYpF6FEqw/' }, sender.id)).toBe(false);
    expect(isBilibiliUploadSender({ ...sender, url: "https://member.bilibili.com/platform/upload-manager/article?group=pubed&page=1" }, sender.id)).toBe(true);
    expect(isBilibiliUploadSender({ ...sender, url: "https://member.bilibili.com/platform/upload-manager/archive-process?bvid=BV1ikHZ6LEYE" }, sender.id)).toBe(false);
    expect(isBilibiliUploadSender({ ...sender, id: "other" }, sender.id)).toBe(false);
    expect(isBilibiliUploadSender({ ...sender, url: "https://member.bilibili.com.evil.test/platform/upload/video/frame" }, sender.id)).toBe(false);
    expect(isBilibiliUploadSender({ ...sender, url: "https://member.bilibili.com/platform/home" }, sender.id)).toBe(false);
    expect(isBilibiliUploadSender({ ...sender, tab: undefined }, sender.id)).toBe(false);
  });

  it("会话 Cookie 和唯一合法 mid 缺一不可", () => {
    expect(bilibiliMidFromCookies(cookies)).toBe("12345678");
    expect(bilibiliMidFromCookies(cookies.slice(0, 1))).toBeNull();
    expect(bilibiliMidFromCookies([{ name: "DedeUserID", value: "bad" }, ...cookies])).toBeNull();
    expect(bilibiliMidFromCookies([{ name: "DedeUserID", value: "87654321" }, ...cookies])).toBeNull();
  });

  it("只读取发消息标签页所属的 Cookie store", async () => {
    const api = {
      getAllCookieStores: vi.fn(async () => [{ id: "normal", tabIds: [1] }, { id: "incognito", tabIds: [42] }]),
      getAll: vi.fn(async () => cookies),
    };
    expect(await bilibiliIdentityForSender(sender, sender.id, api)).toEqual({ mid: "12345678" });
    expect(api.getAll).toHaveBeenCalledExactlyOnceWith({ url: BILIBILI_UPLOAD_URL, storeId: "incognito" });
    expect(await bilibiliIdentityForSender({ ...sender, tab: { id: 7 } }, sender.id, api)).toEqual({ mid: null });
    expect(api.getAll).toHaveBeenCalledTimes(1);
    expect(await bilibiliIdentityForSender({ ...sender, id: "other" }, sender.id, api)).toEqual({ mid: null });
    expect(api.getAllCookieStores).toHaveBeenCalledTimes(2);
  });
});
