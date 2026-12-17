import { describe, expect, it } from "vitest";
import {
  DOUYIN_IDENTITY_PATHNAME,
  douyinProfileUrlOf,
  douyinSecUidFromRequestUrl,
  douyinSelfAccountIdFromPayload,
  isDouyinSelfProfileUrl,
  isDouyinWatchedPage,
} from "./douyin-identity";

/**
 * 抖音登录身份的判据(2026-09-28 实机取证)。
 *
 * 这份规则有**两个消费者** —— 桌面端绑定时用它认出本人主页链接,扩展在发布页上用它核对
 * 「当前登录的是不是选中的那个号」。所以它必须只有一份,也必须钉死:认错身份的后果是
 * **静默**的(把别人的 id 当成自己的),而它下游那道闸门决定的是「要不要把内容发出去」。
 */

/** 真实形态的 sec_uid(按实机那条的形状造,不用真人的) */
const SEC_UID = "MS4wLjABAAAAexampleExampleExample-_09";
const REQUEST = `https://creator.douyin.com${DOUYIN_IDENTITY_PATHNAME}?sec_uid=${SEC_UID}&msToken=abc&a_bogus=def`;

describe("douyinSecUidFromRequestUrl", () => {
  it("从创作者后台那条请求里取出 sec_uid", () => {
    expect(douyinSecUidFromRequestUrl(REQUEST)).toBe(SEC_UID);
  });

  it("⚠️ 只认那一个 pathname —— 不是「任何带 sec_uid 的请求」", () => {
    // 页面因为别的原因提到某个用户 id 时,那不是当前登录身份。这类错误是静默的,
    // 所以宁可认不出(用户去手填),也不能认一个可能是别人的。
    for (const url of [
      `https://creator.douyin.com/aweme/v1/creator/other/?sec_uid=${SEC_UID}`,
      `https://creator.douyin.com/aweme/v1/creator/check/user?sec_uid=${SEC_UID}`, // 少了结尾斜杠
      `https://www.douyin.com${DOUYIN_IDENTITY_PATHNAME}?sec_uid=${SEC_UID}`,
      // 字节的前端监控上报 —— 真实存在,而且请求里也可能带上用户标识
      `https://mon.zijieapi.com/monitor_browser/collect/batch/?biz_id=web_bdms_cn&sec_uid=${SEC_UID}`,
      // 相似域名不能放过
      `https://creator.douyin.com.evil.test${DOUYIN_IDENTITY_PATHNAME}?sec_uid=${SEC_UID}`,
      `http://creator.douyin.com${DOUYIN_IDENTITY_PATHNAME}?sec_uid=${SEC_UID}`,
    ]) {
      expect(douyinSecUidFromRequestUrl(url), url).toBeNull();
    }
  });

  it("没有 sec_uid、形状不对、不是 URL —— 一律 null,不编一个", () => {
    expect(douyinSecUidFromRequestUrl(`https://creator.douyin.com${DOUYIN_IDENTITY_PATHNAME}`)).toBeNull();
    expect(douyinSecUidFromRequestUrl(`https://creator.douyin.com${DOUYIN_IDENTITY_PATHNAME}?sec_uid=`)).toBeNull();
    // 形状校验复用 `douyinId`:太短的不认(别的渠道的 id 混进来也会被挡)
    expect(douyinSecUidFromRequestUrl(`https://creator.douyin.com${DOUYIN_IDENTITY_PATHNAME}?sec_uid=abc`)).toBeNull();
    expect(douyinSecUidFromRequestUrl("不是个 URL")).toBeNull();
  });

  it("相对地址按当前页解析(页面发的请求常常是相对的)", () => {
    expect(
      douyinSecUidFromRequestUrl(`${DOUYIN_IDENTITY_PATHNAME}?sec_uid=${SEC_UID}`, "https://creator.douyin.com/creator-micro/content/upload"),
    ).toBe(SEC_UID);
  });
});

describe("douyinProfileUrlOf", () => {
  it("sec_uid → 主页链接(绑定时落库的就是它)", () => {
    expect(douyinProfileUrlOf(SEC_UID)).toBe(`https://www.douyin.com/user/${SEC_UID}`);
  });

  it("空值 / 形状不对返 null", () => {
    expect(douyinProfileUrlOf(null)).toBeNull();
    expect(douyinProfileUrlOf("")).toBeNull();
    expect(douyinProfileUrlOf("太短")).toBeNull();
  });

  it("与解析那条互为反函数 —— 两边漂了就会「绑定时存得进、发布时解不出」", () => {
    const back = douyinProfileUrlOf(douyinSecUidFromRequestUrl(REQUEST));
    expect(back).toBe(`https://www.douyin.com/user/${SEC_UID}`);
  });
});

describe("isDouyinWatchedPage", () => {
  it("只在创作者后台观察 —— 观察器会包住页面的 fetch/XHR,不该在无关页面上做这件事", () => {
    expect(isDouyinWatchedPage({ origin: "https://creator.douyin.com" })).toBe(true);
    expect(isDouyinWatchedPage({ origin: "https://www.douyin.com" })).toBe(false);
    expect(isDouyinWatchedPage({ origin: "https://creator.douyin.com.evil.test" })).toBe(false);
  });
});

describe("主站本人资料身份", () => {
  it("只认主站的本人资料路径和成功响应里的合法 sec_uid", () => {
    expect(isDouyinSelfProfileUrl("/aweme/v1/web/user/profile/self/?x=1", "https://www.douyin.com/video/1")).toBe(true);
    expect(isDouyinSelfProfileUrl("https://www.douyin.com/aweme/v1/web/user/profile/other/")).toBe(false);
    expect(isDouyinSelfProfileUrl("https://www.douyin.com.evil.test/aweme/v1/web/user/profile/self/")).toBe(false);
    expect(douyinSelfAccountIdFromPayload({ status_code: 0, user: { sec_uid: SEC_UID } })).toBe(SEC_UID);
    expect(douyinSelfAccountIdFromPayload({ status_code: 1, user: { sec_uid: SEC_UID } })).toBeNull();
    expect(douyinSelfAccountIdFromPayload({ status_code: 0, user: { sec_uid: "short" } })).toBeNull();
  });
});
