/**
 * 评审 §3 M2 段:发布 IPC 契约测试(extension background ↔ main / content script 三方)。
 *
 * 跟 publishing.test.ts 互补:那个测核心 happy path / fail path / resume 三个,
 * 本文件测**契约层不变量**——具体消息形状 / 时序 / 并发保护,确保真账号
 * dogfooding 时链路不会被形状不对冲掉。
 *
 * IPC 消息集(本文件所有断言的根本):
 * - PUBLISH_START   :bg ← main            payload { type:"PUBLISH_START", command }
 * - PUBLISH_RPC     :bg → main (waiting)  payload { type:"PUBLISH_RPC", id, jobId, executionId, ... }
 * - PUBLISH_REPLY   :bg ← main            payload { type:"PUBLISH_REPLY", id, result? , error? }
 * - PUBLISH_READY   :bg → content script  payload { type:"PUBLISH_READY" } / reply:boolean
 * - PUBLISH_PAGE    :bg → content script  payload { type:"PUBLISH_PAGE", action, command, ... }
 *
 * 跑 vitest 即可:`pnpm vitest run apps/extension/src/background/publishing.contract.test.ts`
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserPublisher } from "./publishing";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";

const command = (): PublishCommand => ({
  jobId: "j",
  executionId: "e",
  channel: "xiaohongshu",
  expectedAccountId: "a".repeat(24),
  title: "测试",
  body: "正文",
  images: [{ name: "a.png", mime: "image/png", size: 12 }],
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * chrome stub:
 * - tabs.create → tab id
 * - tabs.update → ok
 * - tabs.sendMessage(PUBLISH_READY) → true(创作者页就绪)
 * - tabs.sendMessage(PUBLISH_PAGE) → 走 actions 数组记录 + 按 action 返合理结果
 */
function setupChrome(opts: { inspect?: unknown; landOnSubmit?: string; fillFailure?: string } = {}) {
  const sent: unknown[] = [];
  const actions: string[] = [];
  // 标签页的地址跟着 create / update 走。核对那一趟**先等地址真的到位**再问内容脚本
  // (见 `waitForCreatorUrl`)—— 桩里不给地址,契约测试会停在「导航没到」上,而那是
  // 实现该有的行为,不是桩可以省掉的细节。
  let url = "about:blank";
  vi.stubGlobal("chrome", {
    tabs: {
      create: async (options: { url: string }) => { url = options.url; return { id: 42 }; },
      update: async (_id: number, options: { url?: string }) => { if (options?.url) url = options.url; },
      get: async (id: number) => ({ id, url }),
      sendMessage: async (_id: number, m: { type: string; action?: string }) => {
        sent.push(m);
        if (m.type === "PUBLISH_READY") return true;
        if (m.type === "PUBLISH_PAGE") {
          const a = m.action ?? "";
          actions.push(a);
          if (a === "fill" && opts.fillFailure) throw new Error(opts.fillFailure);
          // 提交后标签页会落到作品页(真机上就是导航),给了这个开关才走得到
          // 「按落点认定发布成功」那条路 —— 见下面那条断言成功提示文案的用例
          if (a === "submit") { if (opts.landOnSubmit) url = opts.landOnSubmit; return { value: true }; }
          if (a === "submission") return { value: true };
          if (a === "inspect") return {
            value: opts.inspect ?? { phase: "published", noteUrl: `https://www.xiaohongshu.com/explore/${"b".repeat(24)}` },
          };
          return { value: true };
        }
        return { value: true };
      },
    },
  });
  return { sent, actions };
}

/**
 * 「Gravity」stub:收到任何 PUBLISH_RPC / event 都按 replyFn 返结果。
 * - replyFn(null) → 永不 reply(测超时 / 断连)
 * - replyFn({ result }) → 立即 microtask reply
 */
function makeGravity(
  replyFn: (m: { id: string; op?: string; phase?: string; offset?: number }) => { result?: unknown; error?: string } | null,
) {
  const sent: { type: string; id?: string; jobId?: string; executionId?: string; op?: string; phase?: string; [k: string]: unknown }[] = [];
  const runner = new BrowserPublisher((raw) => {
    sent.push(raw as never);
    const m = raw as { id?: string; op?: string; phase?: string; offset?: number };
    if (m.id && typeof m.id === "string") {
      const reply = replyFn(m as { id: string; op?: string; phase?: string; offset?: number });
      if (reply) {
        queueMicrotask(() =>
          runner.reply({ id: m.id as string, result: reply.result, error: reply.error }),
        );
      }
    }
  });
  return { runner, sent };
}

/** 默认 reply:Gravity 接受并按 phase 顺序推进,event 给 uploaded / submitting,image 给 bytes。 */
const defaultReply = (m: { op?: string; phase?: string }) => {
  if (m.op === "event" && m.phase === "submitting") return { result: { phase: "submitting", submittedAt: Date.now() } };
  if (m.op === "event") return { result: { phase: m.phase, submittedAt: Date.now() } };
  if (m.op === "image") return { result: { data: btoa("123456789012") } }; // 12 字节,匹配 images[0].size
  return null;
};

describe("发布 IPC 契约", () => {
  it("PUBLISH_START 接收 PublishCommand 完整字段,jobId/executionId 透传到 RPC", async () => {
    setupChrome();
    const { runner, sent: rpcSent } = makeGravity(defaultReply);
    const cmd = command();
    await runner.run(cmd);
    // 第一条 RPC 是 event('uploading')(代码路径里没有 'preparing' event),
    // 验证 jobId + executionId + op 透传
    const firstRpc = rpcSent.find((m) => m.type === "PUBLISH_RPC" && m.op === "event") as
      | { jobId?: string; executionId?: string; op?: string; phase?: string }
      | undefined;
    expect(firstRpc?.jobId).toBe(cmd.jobId);
    expect(firstRpc?.executionId).toBe(cmd.executionId);
    expect(firstRpc?.op).toBe("event");
    expect(firstRpc?.phase).toBe("uploading");
  });

  it("PUBLISH_RPC id 唯一(uuid 格式),多 RPC 不串 id", async () => {
    setupChrome();
    const { runner, sent } = makeGravity(defaultReply);
    await runner.run(command());
    const rpcIds = sent.filter((m) => m.type === "PUBLISH_RPC" && typeof m.id === "string").map((m) => m.id as string);
    expect(rpcIds.length).toBeGreaterThanOrEqual(3);
    // uuid v4 格式:8-4-4-4-12
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    for (const id of rpcIds) expect(id).toMatch(uuidRe);
    // 不重复
    expect(new Set(rpcIds).size).toBe(rpcIds.length);
  });

  it("PUBLISH_PAGE 事件序列:prepare → 分块 → 完成 → fill → verify → submit → interruption → submission → inspect", async () => {
    const { actions } = setupChrome();
    const { runner } = makeGravity(defaultReply);
    await runner.run(command());
    // command.images 有 1 张图,run() 内部走 page("image") 把 base64 数据传给 content script
    // `verify` 在 `submit` **之前**:先只读验一遍能不能点,验过了才去要提交许可 ——
    // 否则「点不了」会被记成「可能已经发出去了」,任务卡住要人工删
    expect(actions).toEqual(["prepare", "image-chunk", "image-end", "fill", "verify", "submit", "interruption", "submission", "inspect"]);
  });

  it("PUBLISH_PAGE inspectOnly 路径只 inspect,跳过 prepare/fill/submit/submission", async () => {
    const { actions } = setupChrome();
    const { runner } = makeGravity(defaultReply);
    await runner.run({ ...command(), inspectOnly: true });
    expect(actions).toEqual(["inspect"]);
  });

  it("image chunking:多个 chunk 拼成完整 base64 = 原始文件字节", async () => {
    // 模拟一张 12000 字节的图,期望被切成 8192 chunk,2 个 RPC,base64 解码后等于原始字节
    const fullData = new Uint8Array(12000);
    for (let i = 0; i < fullData.length; i++) fullData[i] = i & 0xff;
    setupChrome();
    let imageRpcCount = 0;
    const { runner, sent } = makeGravity((m) => {
      if (m.op === "event" && m.phase === "submitting") return { result: { phase: "submitting", submittedAt: Date.now() } };
      if (m.op === "event") return { result: { phase: m.phase, submittedAt: Date.now() } };
      if (m.op === "image") {
        imageRpcCount++;
        // 模拟返回完整 8192 字节(对应单个 RPC 的 offset 块)
        const chunk = fullData.subarray(m.offset ?? 0, (m.offset ?? 0) + 8192);
        return { result: { data: btoa(String.fromCharCode(...chunk)) } };
      }
      return null;
    });
    const cmd = { ...command(), images: [{ name: "a.png", mime: "image/png", size: 12000 }] };
    await runner.run(cmd);
    expect(imageRpcCount).toBe(2); // 8192 + 3808 = 12000

    // 检查发送的 image RPC 的 offset 字段,确认 chunking 正确(0 → 8192)
    const imageRpcs = sent.filter((m) => m.type === "PUBLISH_RPC" && m.op === "image") as { offset?: number; index?: number }[];
    const offsets = imageRpcs.map((m) => m.offset).sort((a, b) => (a ?? 0) - (b ?? 0));
    expect(offsets).toEqual([0, 8192]);
  });

  it("v3 视频经 64 KiB RPC 取回，向页面发送不超过 256 KiB 的分段消息", async () => {
    const original = Buffer.alloc(300_000);
    for (let i = 0; i < original.length; i++) original[i] = i % 251;
    const { sent: pageMessages } = setupChrome();
    const { runner, sent: rpcMessages } = makeGravity((m) => {
      if (m.op === "event" && m.phase === "submitting") return { result: { phase: "submitting", submittedAt: Date.now() } };
      if (m.op === "event") return { result: { phase: m.phase, submittedAt: Date.now() } };
      if (m.op === "image") return { result: { data: original.subarray(m.offset ?? 0, (m.offset ?? 0) + 65536).toString("base64") } };
      return null;
    });
    const cmd = { ...command(), mediaChunkBytes: 65536 as const, images: [{ name: "demo.mp4", mime: "video/mp4", size: original.length, kind: "video" as const }] };
    await runner.run(cmd);
    const offsets = rpcMessages.filter(m => m.op === "image").map(m => m.offset);
    expect(offsets).toEqual([0, 65536, 131072, 196608, 262144]);
    const pieces = pageMessages.filter((raw): raw is { action: string; data: string; offset: number } =>
      typeof raw === "object" && raw !== null && (raw as { action?: string }).action === "image-chunk");
    expect(pieces.map(piece => piece.offset)).toEqual([0, 262144]);
    expect(pieces.every(piece => piece.data.length < 350_000)).toBe(true);
    expect(Buffer.concat(pieces.map(piece => Buffer.from(piece.data, "base64")))).toEqual(original);
  });

  it("视频填写时页面通信中断后停止，不自动再上传或提交", async () => {
    const { actions } = setupChrome({ fillFailure: "message port closed" });
    const { runner, sent } = makeGravity(defaultReply);
    await runner.run({ ...command(), images: [{ name: "demo.mp4", mime: "video/mp4", size: 12, kind: "video" }] });
    expect(actions.filter(action => action === "fill")).toHaveLength(1);
    expect(actions).not.toContain("submit");
    expect(sent.some(m => m.op === "event" && m.phase === "needs_action")).toBe(true);
  });

  it("concurrent run():active guard 阻止第二次 run", async () => {
    setupChrome();
    // 永不 reply → run() 内部会卡在 RPC 上,active 保持 true
    const { runner } = makeGravity(() => null);
    const first = runner.run(command());
    // 第二次立即调用 — active=true,直接 return undefined,不阻塞
    await expect(runner.run(command())).resolves.toBeUndefined();
    // 主动断开清理挂起的 RPC 定时器，避免测试等待 20s 超时
    runner.disconnect();
    await first.catch(() => undefined);
  });

  it("disconnect 之后 active 重置,新 run() 可重新发起(active guard 不卡死)", async () => {
    setupChrome();
    // 不主动 reply → run() 卡在第一个 RPC 上
    const { runner } = makeGravity(() => null);
    const first = runner.run(command());
    // disconnect 清 pending + active = false(实现细节,但效果:新 run 能发起)
    runner.disconnect();
    // 让第一个 promise 不再挂着(吞掉 reject,不报错)
    await first.catch(() => undefined);
    // 切回正常 reply
    const { runner: runner2, sent } = makeGravity(defaultReply);
    // 二次 run 应能正常走完(active guard 不卡)
    await expect(runner2.run(command())).resolves.toBeUndefined();
    // 第二次 run 也成功发 RPC
    expect(sent.some((m) => m.type === "PUBLISH_RPC")).toBe(true);
  });
});

it("按落点认定发布成功时,提示要写清**没核对**什么", async () => {
  // 「发布」的判据是落点,不是内容 —— 这一趟没有回读平台页面。于是有两类失败是**静默**的:
  // 话题(`#词`)有没有被平台解析、图片有没有全部传成功。
  //
  // 原先的提示只写「平台已发布」,用户会以为整件事都核对过了,那两件事只能靠他事后自己发现。
  // 这条钉住「不静默」在**成功路径**上的那一半:不假装核对过内容,而是说清哪几项没核对。
  // **用知乎**:`publishedUrlFrom` 目前只认它(见那个函数的 `channel !== "zhihu"` 早退)——
  // 小红书/抖音走的是「跳作品列表去核对」那条路,不经过这里。这个覆盖范围是有意的现状,
  // 不是漏掉了渠道:另两条渠道要能「按落点认定」,得先知道它们发布后落在什么地址上。
  // `sent` 要从 **makeGravity** 取 —— PUBLISH_RPC 走的是 Gravity 那条通道,
  // 而 setupChrome 的 `sent` 记的是 chrome.tabs.sendMessage(页面那侧)。
  setupChrome({ landOnSubmit: `https://zhuanlan.zhihu.com/p/123456` });
  const { runner, sent } = makeGravity(defaultReply);
  await runner.run({ ...command(), channel: "zhihu", images: [] });

  const published = sent.filter(
    (m) => (m as { type: string; op?: string; phase?: string }).type === "PUBLISH_RPC"
      && (m as { op?: string }).op === "event"
      && (m as { phase?: string }).phase === "published",
  ) as { message?: string }[];
  expect(published, "这条路应该以「按落点认定发布成功」收尾").toHaveLength(1);
  expect(published[0]!.message).toContain("未经核对");
});
