import { afterEach, expect, it, vi } from "vitest";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import { BrowserPublisher, SUBMISSION_ACK_TIMEOUT_MS } from "./publishing";

const account = "MS4wLjABAAAAabcdefghijklmnop";
vi.mock("./douyin-identity", () => ({ observedDouyinCreatorId: () => account, waitForDouyinCreatorId: async () => account }));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function setup(receipt: unknown) {
  let url = "";
  const actions: string[] = [];
  const phases: string[] = [];
  vi.stubGlobal("chrome", {
    runtime: { getManifest: () => ({ version: "test" }) },
    tabs: {
      query: async () => [],
      create: async (options: { url: string }) => { url = options.url; return { id: 42 }; },
      get: async () => ({ id: 42, url }),
      update: async (_id: number, options: { url: string }) => { url = options.url; },
      sendMessage: async (_id: number, message: { type: string; action?: string }) => {
        if (message.type === "PUBLISH_READY") return true;
        actions.push(message.action ?? "");
        if (message.action === "submit") url = "https://creator.douyin.com/creator-micro/content/manage";
        if (message.action === "submission") return { value: true }; // 跳页本身不能充当回执
        if (message.action === "inspect") return { value: receipt };
        return { value: true };
      },
    },
  });
  const runner = new BrowserPublisher(raw => {
    const message = raw as { id: string; op: string; phase?: string };
    if (message.op !== "event") return;
    phases.push(message.phase ?? "");
    queueMicrotask(() => runner.reply({ id: message.id, result: { submittedAt: Date.now() } }));
  });
  const command: PublishCommand = { jobId: "j", executionId: "e", channel: "douyin", expectedAccountId: account, title: "测试", body: "正文", images: [] };
  return { runner, command, actions, phases };
}

it("管理页只有跳转、没有本作品卡片时保持结果未知", async () => {
  vi.useFakeTimers();
  const { runner, command, actions, phases } = setup({ pending: "no-match", detail: "没有匹配作品" });
  const run = runner.run(command);
  await vi.advanceTimersByTimeAsync(SUBMISSION_ACK_TIMEOUT_MS + 12 * 2500 + 5000);
  await run;
  expect(actions).toContain("inspect");
  expect(actions).not.toContain("submission");
  expect(phases).toContain("unknown");
  expect(phases).not.toContain("published");
});

it("管理页找到同一作品的审核卡片后才确认平台已接收", async () => {
  const { runner, command, phases } = setup({ phase: "reviewing" });
  await runner.run(command);
  expect(phases).toContain("reviewing");
  expect(phases).not.toContain("unknown");
});
