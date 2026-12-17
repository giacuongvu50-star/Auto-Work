import { afterEach, expect, it, vi } from "vitest";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import { BrowserPublisher } from "./publishing";
import { clearDouyinCreatorId, recordDouyinIdentityRequest } from "./douyin-identity";

vi.mock("./douyin-self-identity", () => ({ readDouyinSelfIdentity: async () => null }));

afterEach(() => { clearDouyinCreatorId(42); vi.unstubAllGlobals(); });

it("抖音只读核对先在上传页确认账号，再进入管理页，不上传或提交", async () => {
  const account = "MS4wLjABAAAAabcdefghijklmnop";
  let url = "";
  const visits: string[] = [];
  const actions: string[] = [];
  vi.stubGlobal("chrome", {
    runtime: { getManifest: () => ({ version: "test" }) },
    tabs: {
      query: async () => [],
      create: async (options: { url: string }) => {
        url = options.url; visits.push(url);
        recordDouyinIdentityRequest({ url: `https://creator.douyin.com/aweme/v1/creator/check/user/?sec_uid=${account}`, tabId: 42, initiator: "https://creator.douyin.com", statusCode: 200 });
        return { id: 42 };
      },
      update: async (_id: number, options: { url: string }) => { url = options.url; visits.push(url); },
      get: async () => ({ id: 42, url }),
      sendMessage: async (_id: number, message: { type: string; action?: string; observedCreatorId?: string }) => {
        if (message.type === "PUBLISH_READY") return true;
        actions.push(message.action ?? "");
        expect(message.observedCreatorId).toBe(account);
        return { value: { phase: "reviewing" } };
      },
    },
  });
  const command: PublishCommand = { jobId: "j", executionId: "e", channel: "douyin", expectedAccountId: account, title: "测试", body: "", images: [], inspectOnly: true };
  const runner = new BrowserPublisher(raw => {
    const message = raw as { id: string; op: string };
    if (message.op === "event") queueMicrotask(() => runner.reply({ id: message.id, result: { phase: "reviewing" } }));
  });
  await runner.run(command);
  expect(visits).toEqual([
    "https://creator.douyin.com/creator-micro/home",
    "https://creator.douyin.com/creator-micro/content/manage",
  ]);
  expect(actions).toEqual(["inspect"]);
});
