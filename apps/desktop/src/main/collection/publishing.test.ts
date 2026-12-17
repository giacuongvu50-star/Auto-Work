import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from 'node:child_process';
import { tmpdir } from "node:os";
import { ExtensionPublisher } from "./publishing";
import type { Asset, MediaAccount, PublishJob } from "@gravity/core";
vi.mock("../events", () => ({ emitToRenderer: vi.fn() }));
import {confirmVideoReview,videoDigest} from '../publish/review/videoPublishReview';
const settings = vi.hoisted(()=>new Map<string,string>());
vi.mock('../storage',()=>({getSetting:(key:string)=>settings.get(key),setSetting:(key:string,value:string)=>settings.set(key,value)}));
const directories: string[] = [];
it('视觉上传仅提供已核验的当前任务素材副本，结束后清理', async () => {
  const s = setup();
  try {
    await s.publisher.start({ taskId: 't', accountId: 'a', payload: s.payload });
    const request = { type: 'PUBLISH_RPC', id: 'visual', jobId: 'job', executionId: 'exec', op: 'visual-files' };
    await s.publisher.receive({ ...request, executionId: 'other' });
    expect(s.sent.at(-1).error).toContain('任务');
    await s.publisher.receive(request);
    const files = s.sent.at(-1).result.files as Record<string, string>;
    expect(Object.keys(files)).toEqual(['media-0.png']);
    const file = files['media-0.png'];
    expect(readFileSync(file)).toEqual(readFileSync(s.payload.coverPaths[0]));
    if (process.platform === 'win32') {
      // Windows reports synthetic POSIX mode bits. Check the actual access rules.
      const acl = execFileSync('powershell.exe', ['-NoProfile', '-Command',
        '$acl = [System.IO.File]::GetAccessControl($env:GRAVITY_TEST_FILE); $acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]) | Where-Object AccessControlType -eq Allow | ForEach-Object { $_.IdentityReference.Value }'
      ], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GRAVITY_TEST_FILE: file } });
      expect(acl).toMatch(/S-1-/);
      expect(acl).not.toMatch(/^(S-1-1-0|S-1-5-11|S-1-5-32-545)$/m);
    } else {
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
    await s.publisher.receive(request);
    expect(s.sent.at(-1).result.files).toEqual(files);
    s.publisher.disconnect();
    await vi.waitFor(() => expect(existsSync(file)).toBe(false));
  } finally { s.publisher.disconnect(); }
});
it.each(["start", "resume", "dispatchQueued"] as const)("%s 在创建、恢复或认领前拒绝其他任务的素材", async operation => {
  const s = setup();
  s.job.channel = "douyin";
  s.api.listMediaAccounts.mockResolvedValue({ accounts: [{ id: "a", channel: "douyin" }] as MediaAccount[] });
  s.api.listAssets.mockResolvedValue({ assets: [{ filePath: s.payload.coverPaths[0], kind: "generated", type: "image", taskId: "other" }] as Asset[] });
  try {
    const action = operation === "start" ? s.publisher.start({ taskId: "t", accountId: "a", payload: s.payload }) : s.publisher[operation]("job");
    await expect(action).rejects.toThrow("当前任务生成");
    expect(s.sent).toEqual([]);
    expect(s.api.extensionPublish.mock.calls.every(([body]) => body.action === "get")).toBe(true);
  } finally { s.publisher.disconnect(); }
});
it('手动提交模式拒绝旧插件，服务端丢失设置也不派发，v7按保存设置执行',async()=>{
 const s=setup();
 try {
  s.job.channel='douyin';
  s.api.listMediaAccounts.mockResolvedValue({accounts:[{id:'a',channel:'douyin'}] as MediaAccount[]});
  const input={taskId:'t',accountId:'a',payload:{...s.payload,manualSubmit:true}};
  await expect(s.publisher.start(input)).rejects.toThrow('更新并重载');
  expect(s.api.extensionPublish).not.toHaveBeenCalled();
  await s.publisher.receive({type:'PUBLISH_CAPABILITIES',version:7});
  await expect(s.publisher.start(input)).rejects.toThrow('服务端未保存');
  expect(s.sent).toEqual([]);
  s.job.payload.manualSubmit=true;
  await s.publisher.start(input);
  expect(s.sent[0].command.manualSubmit).toBe(true);
 }finally{s.publisher.disconnect();}
});
afterEach(() => { for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function setup() {
  const root = mkdtempSync(join(tmpdir(), "gravity-publish-")); directories.push(root);
  const file = join(root, "图片.png");
  writeFileSync(file, Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(18000)]));
  const payload = { variantId: "v", title: "测试", body: "测试正文", hashtags: [], coverPaths: [file] };
  const job: PublishJob = { id: "job", taskId: "t", accountId: "a", profileId: "p", channel: "xiaohongshu", status: "uploading", scheduledAt: Date.now(), startedAt: Date.now(), finishedAt: null, attemptCount: 1, lastError: null, publishRecordId: null, createdAt: Date.now(), payload: { ...payload, extension: { executionId: "exec", phase: "preparing", expectedAccountId: "a".repeat(24), message: "准备", updatedAt: Date.now() } } };
  // 渠道从**账号**查(不是调用方传的),所以 mock 也得给得出账号 —— 见 ExtensionPublisher 的构造注释
  const api = { getContextKey: vi.fn(() => "session"), listAssets: vi.fn(async () => ({ assets: [{ filePath: file, kind: "generated", taskId: "t", type: "image" }] as Asset[] })), listMediaAccounts: vi.fn(async () => ({ accounts: [{ id: "a", channel: "xiaohongshu" }] as MediaAccount[] })), extensionPublish: vi.fn(async (_body: Record<string, unknown>) => ({ job, created: true })) };
  const publisher = new ExtensionPublisher(api, root); const sent: any[] = [];
  publisher.connect(m => sent.push(m));
  void publisher.receive({ type: "PUBLISH_CAPABILITIES", version: 1 });
  return { api, publisher, sent, job, payload, root };
}
it("B站排队视频先检查素材再认领，通过调度指令传递视频与声明", async () => {
  const s = setup();
  try {
    const video = join(s.root, "queued.mp4");
    writeFileSync(video, Buffer.concat([Buffer.alloc(4), Buffer.from("ftyp"), Buffer.alloc(100)]));
    s.job.channel = "bilibili";
    s.job.payload = { ...s.job.payload, coverPaths: [], videoPath: video, bilibili: { category: "科技数码", declaration: "含AI生成内容" } };
    s.api.listAssets.mockResolvedValue({ assets: [{ filePath: video, kind: "generated", taskId: "t", type: "video" }] as Asset[] });
    await expect(s.publisher.dispatchQueued("job")).rejects.toThrow("不支持发布视频");
    expect(s.api.extensionPublish.mock.calls.map(([body]) => body.action)).toEqual(["get"]);
    s.api.extensionPublish.mockClear();
    await s.publisher.receive({ type: "PUBLISH_CAPABILITIES", version: 3 });
    await expect(s.publisher.dispatchQueued("job")).rejects.toThrow("核对当前成片");
    confirmVideoReview("t","a",s.job.payload,videoDigest(readFileSync(video)));
    await s.publisher.dispatchQueued("job");
    expect(s.api.extensionPublish.mock.calls.map(([body]) => body.action)).toEqual(["get", "get", "dispatch"]);
    expect(s.sent[0].command).toMatchObject({ channel: "bilibili", bilibili: s.job.payload.bilibili, images: [{ kind: "video", mime: "video/mp4" }] });
  } finally { s.publisher.disconnect(); }
});

it('同一路径的视频文件被替换后需要重新终审',async()=>{
  const s=setup();
  try {
    const path=join(s.root,'edited.mp4');
    const original=Buffer.concat([Buffer.alloc(4),Buffer.from('ftyp'),Buffer.alloc(100)]);
    const payload={...s.payload,coverPaths:[],videoPath:path};
    s.api.listAssets.mockResolvedValue({assets:[{filePath:path,kind:'generated',taskId:'t',type:'video'}] as Asset[]});
    await s.publisher.receive({type:'PUBLISH_CAPABILITIES',version:8});
    confirmVideoReview('t','a',payload,videoDigest(original));
    writeFileSync(path,Buffer.concat([original,Buffer.from('new')]));
    await expect(s.publisher.start({taskId:'t',accountId:'a',payload})).rejects.toThrow('核对当前成片');
    expect(s.sent).toHaveLength(0);
  } finally {s.publisher.disconnect();}
});
it("仅发送当前任务的指定图片分块；不暴露文件路径", async () => {
  const s = setup();
  try {
    await s.publisher.start({ taskId: "t", accountId: "a", payload: s.payload });
    expect(JSON.stringify(s.sent[0])).not.toContain(s.root.replace(/\\/g, "\\\\"));
    await s.publisher.receive({ type: "PUBLISH_RPC", id: "1", jobId: "job", executionId: "exec", op: "image", index: 0, offset: 0 });
    expect(Buffer.from(s.sent.at(-1).result.data, "base64")).toHaveLength(8192);
    await s.publisher.receive({ type: "PUBLISH_RPC", id: "2", jobId: "job", executionId: "exec", op: "image", index: 0, offset: -1 });
    expect(s.sent.at(-1).error).toContain("越界");
    s.api.getContextKey.mockReturnValue("other-session");
    await s.publisher.receive({ type: "PUBLISH_RPC", id: "3", jobId: "job", executionId: "exec", op: "event", phase: "submitting" });
    expect(s.sent.at(-1).error).toContain("会话");
    expect(s.api.extensionPublish).toHaveBeenCalledTimes(1);
  } finally { s.publisher.disconnect(); }
});

it("v3 视频分块使用 64 KiB，旧版 8 KiB 偏移不能混入", async () => {
  const s = setup();
  try {
    const larger = Buffer.concat([Buffer.alloc(4), Buffer.from("ftyp"), Buffer.alloc(100_000)]);
    const video = join(s.root, "demo.mp4");
    writeFileSync(video, larger);
    s.job.channel = "douyin";
    s.api.listAssets.mockResolvedValue({ assets: [{ filePath: video, kind: "generated", taskId: "t", type: "video" }] as Asset[] });
    s.api.listMediaAccounts.mockResolvedValue({ accounts: [{ id: "a", channel: "douyin" }] as MediaAccount[] });
    await s.publisher.receive({ type: "PUBLISH_CAPABILITIES", version: 3 });
    const payload={ ...s.payload, coverPaths: [], videoPath: video };
    confirmVideoReview("t","a",payload,videoDigest(readFileSync(video)));
    await s.publisher.start({ taskId: "t", accountId: "a", payload });
    expect(s.sent[0].command.mediaChunkBytes).toBe(65536);
    await s.publisher.receive({ type: "PUBLISH_RPC", id: "v3-0", jobId: "job", executionId: "exec", op: "image", index: 0, offset: 0 });
    expect(Buffer.from(s.sent.at(-1).result.data, "base64")).toHaveLength(65536);
    await s.publisher.receive({ type: "PUBLISH_RPC", id: "v3-1", jobId: "job", executionId: "exec", op: "image", index: 0, offset: 65536 });
    expect(Buffer.from(s.sent.at(-1).result.data, "base64")).toHaveLength(larger.length - 65536);
    await s.publisher.receive({ type: "PUBLISH_RPC", id: "v3-bad", jobId: "job", executionId: "exec", op: "image", index: 0, offset: 8192 });
    expect(s.sent.at(-1).error).toContain("越界");
  } finally { s.publisher.disconnect(); }
});

it("小红书图文退回 8 KiB 回包，避开第一张图 64 KiB 时的原生连接断开", async () => {
  const s = setup();
  try {
    await s.publisher.receive({ type: "PUBLISH_CAPABILITIES", version: 4 });
    await s.publisher.start({ taskId: "t", accountId: "a", payload: s.payload });
    expect(s.sent[0].command.mediaChunkBytes).toBeUndefined();
    await s.publisher.receive({ type: "PUBLISH_RPC", id: "first", jobId: "job", executionId: "exec", op: "image", index: 0, offset: 0 });
    expect(Buffer.from(s.sent.at(-1).result.data, "base64")).toHaveLength(8192);
    await s.publisher.receive({ type: "PUBLISH_RPC", id: "second", jobId: "job", executionId: "exec", op: "image", index: 0, offset: 8192 });
    expect(Buffer.from(s.sent.at(-1).result.data, "base64")).toHaveLength(8192);
  } finally { s.publisher.disconnect(); }
});
/**
 * 「请先配对支持发布的 Gravity 插件」这句话原先把四种原因揉在一起 —— 用户明明配好对了,
 * 第二次点「核对结果」却被告知没配对(2026-09-23 实机,原话是「我明明已经配置过了」)。
 * 撞上的其实是**上一次核对还在跑**:核对是几十秒的活,而点击本身很快就返回。
 */
it("核对期间再点一次要说清「还在跑」，不能说成没配对", async () => {
  const s = setup();
  try {
    // 发布在跑 → active 被占住(核对的 active 语义与它同一个闸门)
    await s.publisher.start({ taskId: "t", accountId: "a", payload: s.payload });
    await expect(s.publisher.inspect("job")).rejects.toThrow("插件正在执行上一次核对");
  } finally { s.publisher.disconnect(); }
});

it("真没配对时才说没配对", async () => {
  const s = setup();
  s.publisher.disconnect();
  await expect(s.publisher.inspect("job")).rejects.toThrow("请先配对支持发布的 Gravity 插件");
});

it("不允许任意路径或非素材库文件通过插件读取", async () => {
  const s = setup();
  await expect(s.publisher.start({ taskId: "t", accountId: "a", payload: { ...s.payload, coverPaths: [join(s.root, "secret.txt")] } })).rejects.toThrow("素材库");
  expect(s.api.extensionPublish).not.toHaveBeenCalled();
});
it("知乎正文配图要求新版插件，旧插件下不创建发布任务", async () => {
  const s = setup();
  s.api.listMediaAccounts.mockResolvedValue({ accounts: [{ id: "a", channel: "zhihu" }] as MediaAccount[] });
  await expect(s.publisher.start({ taskId: "t", accountId: "a", payload: { ...s.payload, body: "前文\n[素材:步骤图]\n后文" } }))
    .rejects.toThrow("新版 Gravity 插件");
  expect(s.api.extensionPublish).not.toHaveBeenCalled();
});
/**
 * 重复任务响应不重新发送指令 —— **而且不能静默**。
 *
 * 服务端按内容算 job id,同一条内容再发一次会命中已有的那条、返回 `created: false`
 * 且**什么都不派发**。原先这里静默返回:用户点「重新发布」,界面纹丝不动
 * (2026-09-23 实机)。所以既不发指令,也要说清该去哪儿点。
 */
it("重复任务响应不重新发送发布指令，并且把「去哪儿继续」说出来", async () => {
  const s = setup(); s.api.extensionPublish.mockResolvedValue({ job: s.job, created: false });
  await expect(s.publisher.start({ taskId: "t", accountId: "a", payload: s.payload })).rejects.toThrow("已经有一条发布任务");
  expect(s.sent).toHaveLength(0);
});
it("服务端正在确认时切换会话，不把旧许可发给浏览器", async () => {
  const s = setup();
  try {
    await s.publisher.start({ taskId: "t", accountId: "a", payload: s.payload });
    let complete!: (value: { job: PublishJob; created: boolean }) => void;
    s.api.extensionPublish.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const pending = s.publisher.receive({ type: "PUBLISH_RPC", id: "pending", jobId: "job", executionId: "exec", op: "event", phase: "submitting" });
    s.api.getContextKey.mockReturnValue("other-session");
    complete({ job: s.job, created: false });
    await pending;
    expect(s.sent.at(-1).error).toContain("会话");
    expect(s.sent.at(-1)).not.toHaveProperty("result");
  } finally { s.publisher.disconnect(); }
});

it("视频要求插件声明 v2 —— 老扩展必须被挡住,不能拿 mp4 当图片传", async () => {
  // v1 的扩展不认识描述符里的 `kind`。放过去的话,它会拿着一个 mp4 走去填图片上传框,
  // 而那条路是 `input[type=file][accept*=image]` —— 失败点离真正的原因很远。
  const s = setup();
  try {
    // MP4 的魔数不在开头:前 4 字节是 box 长度,第 4~8 才是 ftyp
    const video = join(s.root, "视频.mp4");
    writeFileSync(video, Buffer.concat([Buffer.alloc(4), Buffer.from("ftyp"), Buffer.alloc(18000)]));
    s.api.listAssets.mockResolvedValue({ assets: [{ filePath: video, kind: "generated", taskId: "t", type: "video" }] as Asset[] });
    s.api.listMediaAccounts.mockResolvedValue({ accounts: [{ id: "a", channel: "douyin" }] as MediaAccount[] });
    const payload = { ...s.payload, coverPaths: [], videoPath: video };
    confirmVideoReview("t","a",payload,videoDigest(readFileSync(video)));

    await expect(s.publisher.start({ taskId: "t", accountId: "a", payload })).rejects.toThrow(/不支持发布视频/);
    expect(s.api.extensionPublish, "被挡住时不该已经落了发布意图").not.toHaveBeenCalled();

    void s.publisher.receive({ type: "PUBLISH_CAPABILITIES", version: 2 });
    await s.publisher.start({ taskId: "t", accountId: "a", payload });
    expect(s.api.extensionPublish).toHaveBeenCalledTimes(1);
    // 描述符要带 kind,插件才知道这一个是视频(否则它会按图片处理)
    expect(s.sent.at(-1).command.images[0]).toMatchObject({ mime: "video/mp4", kind: "video" });
  } finally { s.publisher.disconnect(); }
});

/**
 * 取消这一趟发布(2026-09-24,docs/41 §3.7)。
 *
 * 桌面侧只负责**转达与如实回报**:「能不能取消」由插件判断 —— 它才知道走到哪一步了。
 * 提交不可逆,过了那一步只会有「不能取消」这一个答案。
 */
it("取消:没有在跑的发布时如实说,不假装成功", async () => {
  const s = setup();
  expect(await s.publisher.cancel("job")).toEqual({ ok: false, reason: "这一趟发布已经不在跑了" });
});

it("插件断开时立即回报任务中断，避免一直显示正在上传", async () => {
  const s = setup();
  await s.publisher.start({ taskId: "t", accountId: "a", payload: s.payload });
  await s.publisher.receive({ type: "PUBLISH_RPC", id: "chunk", jobId: "job", executionId: "exec", op: "image", index: 0, offset: 0 });
  s.publisher.disconnect("通信帧长度不合法");
  await vi.waitFor(() => expect(s.api.extensionPublish).toHaveBeenCalledWith(expect.objectContaining({
    action: "event", jobId: "job", executionId: "exec", phase: "needs_action", message: expect.stringContaining("读取素材 1/1，偏移 0 KiB"),
  })));
  expect(s.api.extensionPublish).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("通信帧长度不合法") }));
});

it("插件长时间没有回应时回报中断，且不再占住下一次发布", async () => {
  vi.useFakeTimers();
  try {
    const s = setup();
    await s.publisher.start({ taskId: "t", accountId: "a", payload: s.payload });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(s.api.extensionPublish).toHaveBeenCalledWith(expect.objectContaining({
      action: "event", phase: "needs_action", message: expect.stringContaining("长时间没有回应"),
    }));
    expect(await s.publisher.cancel("job")).toMatchObject({ ok: false });
  } finally { vi.useRealTimers(); }
});

it("取消:带上 executionId 发给插件,并把插件的话原样带回来", async () => {
  const s = setup();
  await s.publisher.start({ taskId: "t", accountId: "a", payload: s.payload });

  const accepted = s.publisher.cancel("job");
  expect(s.sent.at(-1)).toMatchObject({ type: "PUBLISH_CANCEL", jobId: "job", executionId: "exec" });
  await s.publisher.receive({ type: "PUBLISH_CANCEL_RESULT", executionId: "exec", ok: true });
  expect(await accepted).toEqual({ ok: true });

  // 插件拒绝时,那句原因要原样到用户眼前(「已经点过发布了,不能取消」比灰按钮有用得多)
  const refused = s.publisher.cancel("job");
  await s.publisher.receive({ type: "PUBLISH_CANCEL_RESULT", executionId: "exec", ok: false, reason: "已经点过发布了，不能取消" });
  expect(await refused).toMatchObject({ ok: false, reason: expect.stringContaining("不能取消") });
  s.publisher.disconnect();
});

it("新版插件空闲时后台核对审核稿，只发送 inspectOnly 不传素材",async()=>{
 const s=setup();
 try {
  s.job.payload.extension!.phase="reviewing";s.job.payload.extension!.submittedAt=1;
  await s.publisher.receive({type:"PUBLISH_CAPABILITIES",version:4});
  expect(s.publisher.canInspectInBackground()).toBe(false);
  await s.publisher.receive({type:"PUBLISH_CAPABILITIES",version:5});
  expect(s.publisher.canInspectInBackground()).toBe(true);
  await s.publisher.inspect("job",true);
  expect(s.sent[0].command).toMatchObject({inspectOnly:true,backgroundInspect:true,images:[],submittedAt:1});
  expect(s.publisher.canInspectInBackground()).toBe(false);
 } finally {s.publisher.disconnect();}
});

it.each(['bilibili', 'douyin'] as const)('%s验证后后台核对沿用原执行和提交时间，不读取素材或申请重新提交', async channel => {
 const s=setup();
 try {
  s.job.channel=channel;
  Object.assign(s.job.payload.extension!, {phase:'unknown',submittedAt:123});
  await s.publisher.receive({type:'PUBLISH_CAPABILITIES',version:5});
  await s.publisher.inspect('job',true);
  expect(s.api.extensionPublish.mock.calls.map(([body])=>body.action)).toEqual(['get']);
  expect(s.api.listAssets).not.toHaveBeenCalled();
  expect(s.sent[0].command).toMatchObject({jobId:'job',executionId:'exec',channel,inspectOnly:true,backgroundInspect:true,images:[],submittedAt:123});
 } finally {s.publisher.disconnect();}
});

it.each(['unknown', 'published', 'reviewing'] as const)('重发等待后台核对结束并依据最新 %s 状态决定是否派发', async phase => {
  vi.useFakeTimers();
  const s = setup();
  try {
    s.job.channel = 'douyin';
    s.api.listMediaAccounts.mockResolvedValue({ accounts: [{ id: 'a', channel: 'douyin' }] as MediaAccount[] });
    Object.assign(s.job.payload.extension!, { phase: 'unknown', submittedAt: 1 });
    await s.publisher.receive({ type: 'PUBLISH_CAPABILITIES', version: 7 });
    await s.publisher.inspect('job', true);
    const retry = s.publisher.retrySubmitted('job');
    await expect(s.publisher.retrySubmitted('job')).rejects.toThrow('勿重复点击');
    expect(s.api.extensionPublish.mock.calls.some(([b]) => b.action === 'create')).toBe(false);
    s.job.payload.extension!.phase = phase;
    if (phase === 'published') s.job.publishRecordId = 'record';
    await s.publisher.receive({ type: 'PUBLISH_RPC', id: 'done', jobId: 'job', executionId: 'exec', op: 'event', phase });
    expect(s.publisher.canInspectInBackground()).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    await retry;
    expect(s.api.extensionPublish.mock.calls.filter(([b]) => b.action === 'create')).toHaveLength(phase === 'unknown' ? 1 : 0);
    expect(s.sent.filter(m => m.type === 'PUBLISH_START' && !m.command.inspectOnly)).toHaveLength(phase === 'unknown' ? 1 : 0);
  } finally { s.publisher.disconnect(); vi.useRealTimers(); }
});

it.each(['disconnect', 'timeout', 'context'] as const)('等待核对时 %s 不会随后偷偷重发', async cause => {
  vi.useFakeTimers();
  const s = setup();
  try {
    s.job.channel = 'douyin';
    Object.assign(s.job.payload.extension!, { phase: 'unknown', submittedAt: 1 });
    await s.publisher.receive({ type: 'PUBLISH_CAPABILITIES', version: 7 });
    await s.publisher.inspect('job', true);
    const rejected = expect(s.publisher.retrySubmitted('job')).rejects.toThrow('没有重发');
    if (cause === 'disconnect') s.publisher.disconnect();
    if (cause === 'context') s.api.getContextKey.mockReturnValue('changed');
    await vi.advanceTimersByTimeAsync(cause === 'timeout' ? 60_000 : 100);
    await rejected;
    expect(s.api.extensionPublish.mock.calls.some(([b]) => b.action === 'create')).toBe(false);
    expect(s.sent.filter(m => m.type === 'PUBLISH_START')).toHaveLength(1);
  } finally { s.publisher.disconnect(); vi.useRealTimers(); }
});

it('真实上传期间不抢占、不排入自动重发', async () => {
  const s = setup();
  try {
    await s.publisher.start({ taskId: 't', accountId: 'a', payload: s.payload });
    await expect(s.publisher.retrySubmitted('job')).rejects.toThrow('正在上传或提交');
    expect(s.sent.filter(m => m.type === 'PUBLISH_START')).toHaveLength(1);
  } finally { s.publisher.disconnect(); }
});
it('暂停拦截新派发，但已提交投稿仍允许只读核对',async()=>{
 const s=setup();const guard=vi.fn(()=>{throw new Error('本机发布已暂停');});
 const p=new ExtensionPublisher(s.api,s.root,guard);p.connect(m=>s.sent.push(m));await p.receive({type:'PUBLISH_CAPABILITIES',version:7});
 try{
  await expect(p.start({taskId:'t',accountId:'a',payload:s.payload})).rejects.toThrow('已暂停');expect(s.api.extensionPublish).not.toHaveBeenCalled();
  s.job.payload.extension!.submittedAt=Date.now();await p.resume('job');
  expect(s.sent.at(-1).command.inspectOnly).toBe(true);
 }finally{p.disconnect();}
});
it('安全验证未确认时不恢复上传，确认后才派发原保存版本',async()=>{
 const s=setup();s.job.payload.extension!.phase='needs_action';s.job.payload.extension!.message='需要短信验证码';
 try{
  await expect(s.publisher.resume('job')).rejects.toThrow('原投稿页');expect(s.sent).toHaveLength(0);
  await s.publisher.resume('job',true);expect(s.sent.at(-1).command.title).toBe(s.payload.title);
 }finally{s.publisher.disconnect();}
});

it.each(['start','resume','dispatchQueued'] as const)('小红书视频 %s 要求 v8，检查通过后才创建或认领',async operation=>{
 const s=setup();
 try {
  const video=join(s.root,'xhs.mp4');writeFileSync(video,Buffer.concat([Buffer.alloc(4),Buffer.from('ftyp'),Buffer.alloc(100)]));
  s.job.payload={...s.job.payload,format:'video_script',coverPaths:[],videoPath:video};
  s.api.listAssets.mockResolvedValue({assets:[{filePath:video,type:'video',kind:'real'}] as Asset[]});
  const action=()=>operation==='start'?s.publisher.start({taskId:'t',accountId:'a',payload:s.job.payload}):s.publisher[operation]('job');
  await s.publisher.receive({type:'PUBLISH_CAPABILITIES',version:7});
  await expect(action()).rejects.toThrow('小红书视频需要新版插件');
  expect(s.api.extensionPublish.mock.calls.every(([body])=>body.action==='get')).toBe(true);expect(s.sent).toEqual([]);
  await s.publisher.receive({type:'PUBLISH_CAPABILITIES',version:8});
  confirmVideoReview("t","a",s.job.payload,videoDigest(readFileSync(video)));
  await action();expect(s.sent[0].command).toMatchObject({channel:'xiaohongshu',format:'video_script',images:[{mime:'video/mp4',kind:'video'}],mediaChunkBytes:65536});
 }finally{s.publisher.disconnect();}
});
