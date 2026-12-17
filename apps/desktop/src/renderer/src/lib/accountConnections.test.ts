import { describe, expect, it } from "vitest";
import type { MediaAccount } from "@gravity/core";
import { availableAccountConnections } from "./accountConnections";
const connection = (id: string, overrides: Partial<MediaAccount> = {}): MediaAccount => ({ id, profileId: "p", channel: "xiaohongshu", displayName: "同名账号", profileUrl: "https://www.xiaohongshu.com/user/profile/6a9f7a40000000001400c401", linkedToProfile: false, lastHealthCheckAt: null, consentAt: null, consecutiveFailures: 0, autoDisabled: false, createdAt: 1, ...overrides });
describe("已连接平台身份去重", () => {
  it("同主页合并入口，优先最近检查且未停用的连接，原数据不变", () => {
    const all = [connection("old"), connection("healthy", { lastHealthCheckAt: 10 }), connection("disabled", { autoDisabled: true, lastHealthCheckAt: 20 })];
    expect(availableAccountConnections(all).map(a => a.id)).toEqual(["healthy"]);
    expect(all).toHaveLength(3);
  });
  it("同一身份已有连接关联到本档案时不再引导重复关联", () => {
    expect(availableAccountConnections([connection("old", { linkedToProfile: true }), connection("other")])).toEqual([]);
  });
  it("同名不同主页、身份未确认或不同渠道不合并", () => {
    expect(availableAccountConnections([connection("a"), connection("b", { profileUrl: "https://www.xiaohongshu.com/user/profile/aaaaaaaaaaaaaaaaaaaaaaaa" }), connection("c", { profileUrl: null }), connection("d", { profileUrl: null }), connection("z", { channel: "zhihu", profileUrl: "https://www.zhihu.com/people/6a9f7a40000000001400c401" })])).toHaveLength(5);
  });
});
