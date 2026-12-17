import { describe, expect, it } from "vitest";
import {
  BLOCKING_COMPLIANCE_KINDS,
  CHANNEL_BANNED_WORDS,
  checkCompliance,
  checkComplianceForChannel,
  getChannelBannedWords,
} from "./compliance";
import type { Channel } from "../../types";

/**
 * 渠道红线词闸门(评审 #154 🔴 1,从 #174 抢救回来)
 *
 * 这张表在 #174 被误关时一起丢了(关闭理由是「已被 #165 覆盖」,而 #165 从未合并),
 * 于是「渠道红线词没接进真正的闸门」这条评审意见悬了两轮没人管。补测试锁住,
 * 别再靠某个人记得。
 */
const ALL_CHANNELS: Channel[] = ["xiaohongshu", "zhihu", "bilibili", "douyin"];

describe("CHANNEL_BANNED_WORDS", () => {
  it("每个渠道都有词表(Channel 加了新值时必须同步)", () => {
    for (const ch of ALL_CHANNELS) {
      expect(CHANNEL_BANNED_WORDS[ch], `${ch} 没有红线词表`).toBeDefined();
      expect(CHANNEL_BANNED_WORDS[ch].length, `${ch} 的红线词表是空的`).toBeGreaterThan(0);
    }
  });

  it("getChannelBannedWords 对未知渠道返空数组而不是抛", () => {
    expect(getChannelBannedWords("some_renamed_channel" as never)).toEqual([]);
  });
});

describe("checkComplianceForChannel", () => {
  it("小红书:站外引流词命中即不通过", () => {
    const r = checkComplianceForChannel("有需要的加微信详聊", "xiaohongshu");
    expect(r.passed).toBe(false);
    expect(r.issues.some((i) => i.term === "加微信")).toBe(true);
  });

  it("红线是按渠道分的:B 站的词不该拦小红书", () => {
    // 注意别用「商务合作私信」当样本:它含「私信」,而那是小红书的红线词 ——
    // 写这条测试时就踩了一次,子串匹配会跨渠道命中。用只属于 B 站的说法。
    const text = "欢迎商务合作";
    expect(checkComplianceForChannel(text, "bilibili").passed).toBe(false);
    const xhs = checkComplianceForChannel(text, "xiaohongshu");
    expect(xhs.issues.some((i) => i.detail.includes("xiaohongshu 红线"))).toBe(false);
    expect(xhs.passed).toBe(true);
  });

  it("渠道红线产的是 banned_word —— 阻断性由 kind 保证,不靠可选的 severity 字段", () => {
    // #174 原版用 `severity: "blocking"` 可选字段,把阻断从类型保证降成了约定
    // (shaok 评审 #174 🟡 3)。现在走 kind,和渲染层配色、主进程闸门同一个口径。
    const r = checkComplianceForChannel("加微信", "xiaohongshu");
    const hit = r.issues.find((i) => i.term === "加微信");
    expect(hit?.kind).toBe("banned_word");
    expect(BLOCKING_COMPLIANCE_KINDS.has(hit!.kind)).toBe(true);
  });

  it("保留通用检查的结果(广告法极限词 + 软性提醒都在)", () => {
    const r = checkComplianceForChannel("全网第一的方案,加微信领取", "xiaohongshu");
    expect(r.issues.some((i) => i.term === "全网第一")).toBe(true); // 通用极限词
    expect(r.issues.some((i) => i.term === "加微信")).toBe(true); // 渠道红线
    expect(r.issues.some((i) => i.kind === "ai_label")).toBe(true); // 软性提醒仍无条件追加
    expect(r.passed).toBe(false);
  });

  it("干净内容通过 —— 软性提醒不该把它拦下来", () => {
    const r = checkComplianceForChannel("上线两周的复盘,把踩过的坑记下来", "xiaohongshu");
    expect(r.issues.length).toBeGreaterThan(0); // ai_label / soft_ad_risk 会追加
    expect(r.passed).toBe(true);
  });

  it("与通用 checkCompliance 的差异只在渠道红线那部分", () => {
    const text = "加微信领取";
    const base = checkCompliance(text, "xiaohongshu");
    const withChannel = checkComplianceForChannel(text, "xiaohongshu");
    expect(base.passed).toBe(true); // 通用表里没有「加微信」
    expect(withChannel.passed).toBe(false); // 渠道表里有
    expect(withChannel.issues.length).toBe(base.issues.length + 1);
  });
});
