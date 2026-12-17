import { describe, expect, it } from "vitest";
import { ACCOUNT_READ_VERSION, accountStatsPatch, validateAccountReadResult, type AccountReadResult, type AccountReadTask } from "./account-collection";
import { parseVisibleCount } from "./collection";

const uid = "aaaaaaaaaaaaaaaaaaaaaaaa";
function exampleResult(): AccountReadResult {
  return { protocolVersion: ACCOUNT_READ_VERSION, taskId: "task_test", sourceAccountId: uid, loggedAccountId: uid, metrics: { followerCount: parseVisibleCount("123"), followingCount: parseVisibleCount("0"), noteCount: parseVisibleCount(null), totalLikes: parseVisibleCount("1.2万") } };
}
function exampleTask(): AccountReadTask {
  return { protocolVersion: ACCOUNT_READ_VERSION, taskId: "task_test", expectedAccountId: uid };
}
describe("账号采集协议", () => {
  it("合法 payload 通过 schema + 3 元组校验,只提交 exact 精确值", () => {
    const r = exampleResult();
    expect(validateAccountReadResult(r)).toEqual(r);
    const patch = accountStatsPatch(r, exampleTask());
    expect(patch).toEqual({ followerCount: 123, followingCount: 0 });
  });
  it("拒绝任意附加字段(cookie、HTML、对象等),防白名单外泄", () => {
    const r = { ...exampleResult(), cookie: "stolen" } as unknown as AccountReadResult;
    expect(() => validateAccountReadResult(r)).toThrow();
    expect(() => accountStatsPatch(r, exampleTask())).toThrow();
  });
  it("拒绝未知版本和任务结果协议不一致，v2 必须带平台", () => {
    const r = { ...exampleResult(), protocolVersion: "account-v99" } as unknown as AccountReadResult;
    expect(() => validateAccountReadResult(r)).toThrow(/协议不兼容/);
    const t = { ...exampleTask(), protocolVersion: "account-v2" as typeof ACCOUNT_READ_VERSION };
    expect(() => accountStatsPatch(exampleResult(), t)).toThrow("不一致");
    expect(() => validateAccountReadResult({ ...exampleResult(), protocolVersion: "account-v2" })).toThrow("字段");
  });
  it("拒绝指标与原文不一致(防 LLM/页面改数)", () => {
    const r = { ...exampleResult(), metrics: { ...exampleResult().metrics, followerCount: { ...exampleResult().metrics.followerCount, value: 9999 } } };
    expect(() => validateAccountReadResult(r)).toThrow(/原文不一致/);
  });
  it("3 元组不一致不写入(防登录账号错位)", () => {
    const r = { ...exampleResult(), sourceAccountId: "bbbbbbbbbbbbbbbbbbbbbbbb" };
    expect(() => accountStatsPatch(r, exampleTask())).toThrow(/不一致/);
  });
  it("全部约数 / 缺失不构成 patch,保留原数据", () => {
    const r = { ...exampleResult(), metrics: { followerCount: parseVisibleCount("1.2万"), followingCount: parseVisibleCount(null), noteCount: parseVisibleCount(null), totalLikes: parseVisibleCount(null) } };
    expect(() => accountStatsPatch(r, exampleTask())).toThrow(/可保存的精确/);
  });
  it("账号身份标识非 24 位 hex 直接拒", () => {
    const r = { ...exampleResult(), sourceAccountId: "not-hex" };
    expect(() => validateAccountReadResult(r)).toThrow(/身份标识/);
  });
});
