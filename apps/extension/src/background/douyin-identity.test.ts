import { describe, expect, it } from "vitest";
import { clearDouyinCreatorId, observedDouyinCreatorId, recordDouyinIdentityRequest } from "./douyin-identity";

const id = "MS4wLjABAAAAabcdefghijklmnop";
const url = `https://creator.douyin.com/aweme/v1/creator/check/user/?sec_uid=${id}&msToken=not-read`;

describe("抖音创作者登录身份的后台观察", () => {
  it("只接受创作者后台成功完成的本人检查请求，按标签页和发布开始时间隔离", () => {
    clearDouyinCreatorId(91);
    const request = { url, tabId: 91, initiator: "https://creator.douyin.com", statusCode: 200 };
    recordDouyinIdentityRequest(request, 1000);
    expect(observedDouyinCreatorId(91, 999, 1001)).toBe(id);
    expect(observedDouyinCreatorId(91, 1001, 1001)).toBeNull();
    expect(observedDouyinCreatorId(92, 0, 1001)).toBeNull();
    recordDouyinIdentityRequest({ ...request, statusCode: 304 }, 1500);
    expect(observedDouyinCreatorId(91, 1200, 1501)).toBe(id);
    recordDouyinIdentityRequest({ ...request, statusCode: 403 }, 2000);
    recordDouyinIdentityRequest({ ...request, initiator: "https://www.douyin.com" }, 2000);
    recordDouyinIdentityRequest({ ...request, url: `https://creator.douyin.com/other?sec_uid=${id}` }, 2000);
    expect(observedDouyinCreatorId(91, 1501, 2001)).toBeNull();
    clearDouyinCreatorId(91);
    expect(observedDouyinCreatorId(91, 0, 2001)).toBeNull();
  });
});
