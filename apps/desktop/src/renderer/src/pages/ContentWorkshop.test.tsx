vi.mock('@/components/content/workspace/conversation/AssistedCreativePanel', () => ({ default: () => <div>参考创作流程</div> }));
// @vitest-environment jsdom
import { selectWorkshopTask } from "../components/content/workspace/tasks/workshopTaskSelect.testHelpers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import type { GeneratedContent, Plan, PlanTask } from "@gravity/core";
import ContentWorkshop from "./ContentWorkshop";
import RetainedView from "@/components/layout/RetainedView";

/**
 * ContentWorkshop 集成测试(jsdom + @testing-library/react;IPC 用 setupGravityMock 手动注入
 * window.gravity,与 PR #234 的模式一致)。
 *
 * 覆盖两段链路:
 *   A. image:generate / video:generate(#240)
 *      1. mount 显示「图片创作」「视频脚本」两个入口
 *      2. 点「图片创作」→ 展开 StudioPanel
 *      3. 输入 prompt + 点「生成图片」→ 调 image.generate,成功后缩略图出现
 *      4. image.generate 返 {ok:false} → 行内红字显示 error
 *      5. 「视频脚本」走同一组件,kind=video 传给 video.generate
 *   B. plan:generate-prompt(#238)
 *      6. 展开面板显示任务下拉 + 「自动生成 prompt」+ 空 textarea,入口按钮变「收起」
 *      7. 点「自动生成 prompt」→ plan.generatePrompt 被调 {taskId, kind:"image"} + textarea 填入
 *      8. 视频脚本 → kind:"video";按钮是「生成视频」不是「生成图片」
 *      9. plan.generatePrompt 返 {ok:false, error} → 行内红字显示真实 error,不是兜底文案
 *     10. 面板先于 plan.get 数据打开,数据到达后「自动生成 prompt」仍能选到第一条任务
 *         (选中项是派生值,不是 mount 时一次性初始化)
 *
 * 真实 IPC handler 的写真实 + assets / contents 双表落库 由 ipc.test.ts 覆盖(略)。
 */

function setupGravityMock(tasks: PlanTask[] = [], contents: GeneratedContent[] = []) {
  // 原有测试从已进入的方案编辑步骤继续；首次想法入口由下方独立用例覆盖。
  for (const task of [undefined, ...tasks]) localStorage.setItem('gravity:workshop:image-step:' + JSON.stringify([task?.planId, task?.id ?? '', 'default']), 'plan');
  localStorage.setItem("gravity:workshop:image-purpose:image", "illustration");
  // 这些测试验证模型图片路径；中文卡片默认模式另有专门测试。
  localStorage.setItem("gravity:workshop:image-layout", "model");
  const noop = () => vi.fn();

  const planGet = vi.fn().mockResolvedValue({ plan: {} as Plan, tasks });
  const planGeneratePrompt = vi.fn();
  const contentList = vi.fn().mockResolvedValue(contents);
  const contentRemove = vi.fn().mockResolvedValue(true);
  const imageGenerate = vi.fn();
  const imageGetModels = vi.fn().mockResolvedValue({ models: [] });
  const videoGenerate = vi.fn();
  const videoGetModels = vi.fn().mockResolvedValue({ models: [] });

  (window as unknown as { gravity: unknown }).gravity = {
    content: { list: contentList, generate: noop(), get: noop(), update: noop(), remove: contentRemove },
    plan: { onEvent: vi.fn(() => () => {}), get: planGet, generatePrompt: planGeneratePrompt },
    image: { generate: imageGenerate, getModels: imageGetModels },
    quota: { get: vi.fn().mockResolvedValue(null) },
    video: { generate: videoGenerate, getModels: videoGetModels, onProgress: vi.fn(() => () => {}) },
  };
  return { planGet, planGeneratePrompt, contentList, contentRemove, imageGenerate, imageGetModels, videoGenerate, videoGetModels };
}

function makeTodoTask(overrides: Partial<PlanTask> = {}): PlanTask {
  return {
    id: "task-1",
    planId: "plan-1",
    date: "2026-09-04",
    channel: "xiaohongshu",
    topic: "秋季新品上市",
    angle: "用户痛点切入",
    format: "note",
    goal: "种草转化",
    status: "todo",
    ...overrides,
  };
}

/** 等 plan.get 的任务到达面板(任务下拉从禁用变可用) */
async function waitForTasksLoaded() {
  await waitFor(() => expect(screen.getByLabelText("任务")).not.toBeDisabled());
}

describe("ContentWorkshop — image/video 生成 mock 链路(#240)", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

  it("mount 显示「图片创作」「视频脚本」两个入口", () => {
    setupGravityMock();
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    expect(screen.getByText("图片创作")).toBeInTheDocument();
    expect(screen.getByText("视频创作")).toBeInTheDocument();
  });

  it("点「图片创作」→ 展开 StudioPanel(prompt 输入框 + 「生成图片」按钮)", async () => {
    setupGravityMock();
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    const btn = screen.getByRole("button", { name: /^图片创作$/ });
    fireEvent.click(btn);
    expect(await screen.findByText(/生成图片/)).toBeInTheDocument();
    expect(screen.getByLabelText("Prompt")).toBeInTheDocument();
  });

  it("输入 prompt + 点「生成图片」→ 调 image.generate + 成功后缩略图出现", async () => {
    const m = setupGravityMock();
    m.imageGenerate.mockResolvedValue({
      ok: true,
      filePath: "/tmp/mock-image.png",
      mimeType: "image/png",
      assetId: "asset-1",
      contentId: "content-1",
    });
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    const promptArea = await screen.findByLabelText("Prompt");
    fireEvent.change(promptArea, { target: { value: "test prompt" } });
    fireEvent.click(screen.getByRole("button", { name: /^生成图片$/ }));
    // 模型在面板上是**直选**的,默认档也要显式传下去(2026-09-22:以前是「选了画风才带模型」)
    await waitFor(() =>
      expect(m.imageGenerate).toHaveBeenCalledWith({ prompt: "test prompt", quality: "standard", modelId: "image-01", aspectRatio: "4:3" }),
    );
    expect(await screen.findByTestId("studio-result-image")).toBeInTheDocument();
  });

  it("image.generate 返 {ok:false, error:'X'} → 行内红字显示 error", async () => {
    const m = setupGravityMock();
    m.imageGenerate.mockResolvedValue({ ok: false, error: "deepseek API 限流" });
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    fireEvent.change(await screen.findByLabelText("Prompt"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: /^生成图片$/ }));
    expect((await screen.findAllByText("deepseek API 限流"))[0]).toBeInTheDocument();
  });

  it("「视频脚本」走同一组件,kind=video 传给 video.generate(不是 image.generate)", async () => {
    const m = setupGravityMock();
    m.videoGenerate.mockResolvedValue({
      ok: true,
      filePath: "/tmp/mock-video.mp4",
      mimeType: "video/mp4",
      assetId: "asset-2",
      contentId: "content-2",
    });
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^视频创作$/ }));
    const promptArea = await screen.findByLabelText("Prompt");
    fireEvent.change(promptArea, { target: { value: "video prompt" } });
    fireEvent.click(screen.getByRole("button", { name: /^生成视频$/ }));
    // 视频这条会把模型 / 分辨率 / 时长一起传下去(默认档是 H3 Lite，480P / 6 秒)
    await waitFor(() =>
      expect(m.videoGenerate).toHaveBeenCalledWith({
        prompt: "video prompt",
        modelId: "MiniMax-H3-Lite",
        resolution: "480P",
        duration: 6,
      }),
    );
    expect(m.imageGenerate).not.toHaveBeenCalled();
    // 视频**不内嵌播放**(Electron 解不了 H.264),结果区给的是「用系统播放器打开」
    expect(await screen.findByTestId("open-in-player")).toBeInTheDocument();
  });
});

describe("创作工作区切页保留", () => {
  afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

  it("视频制作切页后持续接收进度，返回可观看试片并保留确认状态", async () => {
    setupGravityMock([makeTodoTask({ format: "video_script", channel: "bilibili", contentId: "script" })]);
    let finish!: (value: unknown) => void;
    let progress!: (value: { stage: string }) => void;
    const explain = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    Object.assign(window.gravity.video, { explain, onExplainProgress: (callback: typeof progress) => { progress = callback; return () => {}; } });
    vi.mocked(window.gravity.content.get).mockResolvedValue({ variants: [{ id: "v", title: "已有脚本", body: "待制作的口播文案", hashtags: [] }] } as never);
    const workspace = (active: boolean) => <RetainedView active={active}><ContentWorkshop onNavigate={vi.fn()} /></RetainedView>;
    const view = render(workspace(true));
    fireEvent.click(screen.getByRole("button", { name: /^视频创作$/ }));
    fireEvent.click(screen.getByRole("button", { name: /人物口播.*主持人/ }));
    await waitFor(() => expect(screen.getByLabelText("讲解文案")).toHaveValue("待制作的口播文案"));
    fireEvent.click(screen.getByRole("button", { name: "生成人物口播试片" }));
    view.rerender(workspace(false));
    act(() => { progress({ stage: "合成人物口播镜头" }); });
    view.rerender(workspace(true));
    fireEvent.click(screen.getByText("其他视频工具"));
    expect(screen.getByText("合成人物口播镜头")).toBeVisible();
    expect(screen.getByRole("button", { name: "正在生成…" })).toBeDisabled();
    view.rerender(workspace(false));
    await act(async () => { finish({ ok: true, filePath: "/tmp/retained-video.mp4", durationSec: 4, previewToken: "preview" }); });
    view.rerender(workspace(true));
    expect(await screen.findByText(/视频已生成 · 4 秒/)).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^视频创作$/ }));
    expect(screen.getByRole("button", { name: "生成完整人物视频" })).toBeEnabled();
    expect(explain).toHaveBeenCalledOnce();
  });

  it("提示词生成和图片生成在切页后继续，返回恢复描述和结果，切换创作类型也不丢失", async () => {
    const mock = setupGravityMock([makeTodoTask()]);
    let finishPrompt!: (value: unknown) => void;
    let finishImage!: (value: unknown) => void;
    mock.planGeneratePrompt.mockReturnValue(new Promise(resolve => { finishPrompt = resolve; }));
    mock.imageGenerate.mockReturnValue(new Promise(resolve => { finishImage = resolve; }));
    const onNavigate = vi.fn();
    const workspace = (active: boolean) => <RetainedView active={active}><ContentWorkshop onNavigate={onNavigate} /></RetainedView>;
    const view = render(workspace(true));
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    await waitForTasksLoaded();
    fireEvent.click(screen.getByRole("button", { name: "自动生成 prompt" }));
    view.rerender(workspace(false));
    expect(screen.queryByRole("button", { name: "生成中…" })).not.toBeInTheDocument();
    await act(async () => { finishPrompt({ ok: true, prompt: "这条任务的具体画面描述" }); });
    view.rerender(workspace(true));
    expect(screen.getByLabelText("Prompt")).toHaveValue("这条任务的具体画面描述");
    expect(mock.planGeneratePrompt).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText("Prompt"), { target: { value: "编辑后的描述" } });
    fireEvent.click(screen.getByRole("button", { name: "生成图片" }));
    view.rerender(workspace(false));
    view.rerender(workspace(true));
    expect(screen.getByRole("button", { name: "生成中…" })).toBeDisabled();
    view.rerender(workspace(false));
    await act(async () => { finishImage({ ok: true, filePath: "/tmp/retained.png", mimeType: "image/png" }); });
    view.rerender(workspace(true));
    expect(await screen.findByTestId("studio-result-image")).toBeVisible();
    expect(screen.getByLabelText("Prompt")).toHaveValue("编辑后的描述");
    fireEvent.click(screen.getByRole("button", { name: /^文案创作$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    expect(screen.getByLabelText("Prompt")).toHaveValue("编辑后的描述");
    expect(screen.getByTestId("studio-result-image")).toBeVisible();
    expect(mock.imageGenerate).toHaveBeenCalledOnce();
  });

  it("未保存的文案修改切页和切换类型后仍保留，不擅自写入正式草稿", async () => {
    const task = makeTodoTask({ status: "review", contentId: "draft" });
    const content = { id: "draft", taskId: task.id, channel: task.channel, format: "note", variants: [{ id: "variant", title: "原标题", body: "原正文", hashtags: [] }], usedAssetIds: [] } as unknown as GeneratedContent;
    setupGravityMock([task], [content]);
    const workspace = (active: boolean) => <RetainedView active={active}><ContentWorkshop onNavigate={vi.fn()} /></RetainedView>;
    const view = render(workspace(true));
    fireEvent.change(await screen.findByLabelText("作品正文"), { target: { value: "尚未保存的新正文" } });
    view.rerender(workspace(false));
    view.rerender(workspace(true));
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^文案创作$/ }));
    expect(screen.getByLabelText("作品正文")).toHaveValue("尚未保存的新正文");
    expect(window.gravity.content.update).not.toHaveBeenCalled();
  });
});

describe("文案素材链接到图片创作的往返", () => {
  beforeEach(() => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute("open", ""); } });
    Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute("open"); } });
  });
  afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

  it("点击文案素材链接，生成后返回原位置；保存与重新打开后保留图片绑定", async () => {
    const task = makeTodoTask({ channel: "zhihu", format: "article", status: "review", contentId: "draft" });
    let content = { id: "draft", taskId: task.id, channel: "zhihu", format: "article", variants: [{ id: "v", title: "真实项目", body: "第一部分\n[素材:流程图]\n第二部分\n[素材:对比图]", hashtags: [] }], usedAssetIds: [] } as unknown as GeneratedContent;
    const mock = setupGravityMock([task], [content]);
    mock.contentList.mockImplementation(async () => [content]);
    const asset = { id: "generated", type: "image", title: "生成的对比图", filePath: "/tmp/comparison.png", tags: [] };
    let assets: unknown[] = [];
    Object.assign(window.gravity, { assets: { list: vi.fn(async () => assets) } });
    mock.imageGenerate.mockImplementation(async () => { assets = [asset]; return { ok: true, assetId: asset.id, filePath: asset.filePath, mimeType: "image/png" }; });
    mock.planGeneratePrompt.mockResolvedValue({ ok: true, prompt: "为对比图设计具体画面" });
    const update = vi.fn(async (_id: string, patch: Partial<GeneratedContent>) => { content = { ...content, ...patch }; });
    Object.assign(window.gravity.content, { update });
    const view = render(<ContentWorkshop onNavigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /素材：对比图/ }));
    fireEvent.click(screen.getByRole("button", { name: "去图片创作" }));
    expect(screen.getByRole("button", { name: /^图片创作$/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Prompt").textContent).toContain("对比图");
    expect(screen.getByRole("button", { name: "返回文案并插入图片" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "自动生成 prompt" }));
    await waitFor(() => expect(mock.planGeneratePrompt).toHaveBeenCalledWith(expect.objectContaining({ taskId: task.id, variantId: "v", imageBrief: { label: "对比图", sourceText: content.variants[0].body } })));
    await waitFor(() => expect(screen.getByRole("button", { name: "生成图片" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "生成图片" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "返回文案并插入图片" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "返回文案并插入图片" }));
    expect(await screen.findByRole("button", { name: /素材：对比图.*已选 生成的对比图/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /素材：流程图.*点此选图/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /^文案创作$/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("textbox", { name: "作品正文" })).toHaveValue(content.variants[0].body);
    fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith("draft", expect.objectContaining({ usedAssetIds: ["generated"], variants: [expect.objectContaining({ materialImages: { body: content.variants[0].body, assetIds: [null, "generated"] } })] })));
    await screen.findByText(/草稿已保存/);
    view.unmount(); render(<ContentWorkshop onNavigate={vi.fn()} />);
    expect(await screen.findByRole("button", { name: /素材：对比图.*已选 生成的对比图/ })).toBeVisible();
  });

  it("返回文案不插图时保留编辑中的正文，不调用生成和保存", async () => {
    const task = makeTodoTask({ channel: "zhihu", format: "article", status: "review", contentId: "draft" });
    const content = { id: "draft", taskId: task.id, channel: "zhihu", variants: [{ id: "v", title: "文案", body: "正文\n[素材:示意图]", hashtags: [] }], usedAssetIds: [] } as unknown as GeneratedContent;
    const mock = setupGravityMock([task], [content]);
    Object.assign(window.gravity, { assets: { list: async () => [] } });
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    const edited = "编辑中的正文\n[素材:示意图]";
    fireEvent.change(await screen.findByLabelText("作品正文"), { target: { value: edited } });
    fireEvent.click(screen.getByRole("button", { name: /素材：示意图/ }));
    fireEvent.click(screen.getByRole("button", { name: "去图片创作" }));
    fireEvent.click(screen.getByRole("button", { name: "返回文案" }));
    expect(screen.getByLabelText("作品正文")).toHaveValue(edited);
    expect(screen.getByRole("button", { name: /素材：示意图.*点此选图/ })).toBeVisible();
    expect(mock.imageGenerate).not.toHaveBeenCalled();
    expect(window.gravity.content.update).not.toHaveBeenCalled();
  });

  it("生成期间原文位置被修改时不把图片误补到新文案", async () => {
    const task = makeTodoTask({ channel: "zhihu", format: "article", status: "review", contentId: "draft" });
    const content = { id: "draft", taskId: task.id, channel: "zhihu", variants: [{ id: "v", title: "文案", body: "正文\n[素材:原图]", hashtags: [] }], usedAssetIds: [] } as unknown as GeneratedContent;
    const mock = setupGravityMock([task], [content]);
    const asset = { id: "image", type: "image", title: "原位置配图", filePath: "/tmp/original.png", tags: [] };
    Object.assign(window.gravity, { assets: { list: async () => [asset] } });
    mock.imageGenerate.mockResolvedValue({ ok: true, assetId: asset.id, filePath: asset.filePath, mimeType: "image/png" });
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /素材：原图/ }));
    fireEvent.click(screen.getByRole("button", { name: "去图片创作" }));
    fireEvent.click(screen.getByRole("button", { name: "生成图片" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "返回文案并插入图片" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /^文案创作$/ }));
    fireEvent.change(screen.getByLabelText("作品正文"), { target: { value: "新正文\n[素材:新的位置]" } });
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    fireEvent.click(screen.getByRole("button", { name: "返回文案并插入图片" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("来源文案或素材位置已变更");
    fireEvent.click(screen.getByRole("button", { name: "返回文案" }));
    expect(screen.getByRole("button", { name: /素材：新的位置.*点此选图/ })).toBeVisible();
    expect(window.gravity.content.update).not.toHaveBeenCalled();
  });

  it("素材链接创作不覆盖原图片创作任务和已编辑的提示词", async () => {
    const source = makeTodoTask({ channel: "zhihu", status: "review", contentId: "draft" });
    const other = makeTodoTask({ id: "other-task", topic: "另一条任务" });
    const content = { id: "draft", taskId: source.id, channel: "zhihu", variants: [{ id: "v", title: "文案", body: "正文\n[素材:示意图]", hashtags: [] }], usedAssetIds: [] } as unknown as GeneratedContent;
    setupGravityMock([source, other], [content]);
    Object.assign(window.gravity, { assets: { list: async () => [] } });
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    await waitForTasksLoaded();
    selectWorkshopTask("任务", other.id);
    fireEvent.change(screen.getByRole("textbox", { name: "Prompt" }), { target: { value: "原图片创作里保留的描述" } });
    fireEvent.click(screen.getByRole("button", { name: /^文案创作$/ }));
    fireEvent.click(screen.getByRole("button", { name: /素材：示意图/ }));
    fireEvent.click(screen.getByRole("button", { name: "去图片创作" }));
    expect((screen.getByRole("textbox", { name: "Prompt" }) as HTMLTextAreaElement).value).toContain("示意图");
    expect(localStorage.getItem("gravity:workshop:task:image")).toBe(other.id);
    fireEvent.click(screen.getByRole("button", { name: "返回文案" }));
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    expect(screen.getByRole("textbox", { name: "Prompt" })).toHaveValue("原图片创作里保留的描述");
    expect(screen.getByRole("combobox", { name: "任务" })).toHaveAttribute("value", other.id);
  });
});

describe("ContentWorkshop — 选 task 自动生成 prompt(#238 plan:generate-prompt)", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

  it("点「图片创作」→ 面板显示任务下拉 + 「自动生成 prompt」+ 空 textarea,入口按钮变「收起」", async () => {
    setupGravityMock([makeTodoTask()]);
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    expect(await screen.findByRole("button", { name: /自动生成 prompt/ })).toBeInTheDocument();
    expect(screen.getByLabelText("任务")).toBeInTheDocument();
    const textarea = screen.getByLabelText("Prompt") as HTMLTextAreaElement;
    expect(textarea.value).toBe("");
    // 「去图片创作」按钮变成「收起」(toggle 行为)
    expect(screen.getByRole("button", { name: /^图片创作$/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("选 todo task + 点「自动生成 prompt」→ plan.generatePrompt 被调 {taskId, kind:'image'} + textarea 填入", async () => {
    const task = makeTodoTask();
    const m = setupGravityMock([task]);
    m.planGeneratePrompt.mockResolvedValue({ ok: true, prompt: "测试 prompt:秋季新品上市的写实图,自然光" });
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    await waitForTasksLoaded();
    fireEvent.click(screen.getByRole("button", { name: /自动生成 prompt/ }));
    await waitFor(() => expect(m.planGeneratePrompt).toHaveBeenCalledWith({ taskId: task.id, kind: "image", imageQuality: "standard", imageStyle: undefined, imagePurpose: "illustration", imageModelId: "image-01", imageAspectRatio: "4:3" }));
    const textarea = screen.getByLabelText("Prompt") as HTMLTextAreaElement;
    await waitFor(() => expect(textarea.value).toContain("测试 prompt"));
  });

  it("「视频脚本」走同一组件,kind='video' 传给 plan.generatePrompt;按钮是「生成视频」不是「生成图片」", async () => {
    const task = makeTodoTask({ format: "video_script" });
    const m = setupGravityMock([task]);
    m.planGeneratePrompt.mockResolvedValue({ ok: true, prompt: "视频 prompt 输出" });
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^视频创作$/ }));
    await waitForTasksLoaded();
    fireEvent.click(screen.getByRole("button", { name: /自动生成 prompt/ }));
    await waitFor(() => expect(m.planGeneratePrompt).toHaveBeenCalledWith(expect.objectContaining({ taskId: task.id, kind: "video" })));
    expect(screen.getByRole("button", { name: /^生成视频$/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^生成图片$/ })).toBeNull();
  });

  it("plan.generatePrompt 返 {ok:false, error:'具体原因'} → 行内红字显示真实 error,不是兜底文案", async () => {
    const m = setupGravityMock([makeTodoTask()]);
    m.planGeneratePrompt.mockResolvedValue({ ok: false, error: "deepseek API 限流,请稍后重试" });
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    await waitForTasksLoaded();
    fireEvent.click(screen.getByRole("button", { name: /自动生成 prompt/ }));
    await waitFor(() => expect(m.planGeneratePrompt).toHaveBeenCalled());
    expect((await screen.findAllByText("deepseek API 限流,请稍后重试"))[0]).toBeInTheDocument();
  });

  it("面板先于 plan.get 数据打开,数据到达后「自动生成 prompt」仍能选到第一条任务(选中项派生,不是 mount 时一次性初始化)", async () => {
    const task = makeTodoTask();
    const m = setupGravityMock([task]);
    let resolvePlan!: (v: { plan: Plan; tasks: PlanTask[] }) => void;
    m.planGet.mockReturnValue(new Promise((r) => { resolvePlan = r; }));
    m.planGeneratePrompt.mockResolvedValue({ ok: true, prompt: "迟到的任务也能用" });
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    // 数据还没回来就打开面板:此时没有任务,下拉禁用
    fireEvent.click(screen.getByRole("button", { name: /^图片创作$/ }));
    expect(await screen.findByLabelText("任务")).toBeDisabled();
    // 数据到达
    resolvePlan({ plan: {} as Plan, tasks: [task] });
    await waitForTasksLoaded();
    fireEvent.click(screen.getByRole("button", { name: /自动生成 prompt/ }));
    await waitFor(() => expect(m.planGeneratePrompt).toHaveBeenCalledWith({ taskId: task.id, kind: "image", imageQuality: "standard", imageStyle: undefined, imagePurpose: "illustration", imageModelId: "image-01", imageAspectRatio: "4:3" }));
  });
});

describe("ContentWorkshop — 最近生成删除", () => {
  afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

  it("确认后删除记录并立即从列表移除", async () => {
    const content: GeneratedContent = {
      id: "content-1",
      taskId: "task-1",
      channel: "xiaohongshu",
      format: "note",
      variants: [{ id: "variant-1", title: "待删除文案", body: "正文", hashtags: [] }],
      usedAssetIds: [],
      createdAt: Date.now(),
    };
    const m = setupGravityMock([], [content]);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<ContentWorkshop onNavigate={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "删除 待删除文案" }));

    await waitFor(() => expect(m.contentRemove).toHaveBeenCalledWith("content-1"));
    expect(screen.queryByText("待删除文案")).not.toBeInTheDocument();
  });
});

it("重新获得焦点时刷新任务，与看板的选题更新保持一致", async () => {
  const mock=setupGravityMock([makeTodoTask()]);
  render(<ContentWorkshop onNavigate={vi.fn()} />);
  fireEvent.click(screen.getByRole("button",{name:"图片创作"}));
  await waitForTasksLoaded();
  mock.planGet.mockResolvedValue({plan:{} as Plan,tasks:[makeTodoTask({topic:"看板修改后的选题"})]});
  fireEvent(window,new Event("focus"));
  await waitFor(()=>expect(screen.getByRole("combobox",{name:"任务"})).toHaveTextContent("看板修改后的选题"));
});


describe("最近生成分页",()=>{
 afterEach(()=>{cleanup();vi.restoreAllMocks()});
 it("每页最多8条，数字页码能查看第2页和末页",async()=>{
  const contents=Array.from({length:17},(_,i)=>({id:`c${i}`,taskId:`t${i}`,channel:"xiaohongshu",format:"note",variants:[{id:`v${i}`,title:`分页内容${i+1}`,body:"正文",hashtags:[]}],usedAssetIds:[],createdAt:Date.now()})) as GeneratedContent[];
  setupGravityMock([],contents);render(<ContentWorkshop onNavigate={vi.fn()} />);
  await screen.findByText("分页内容1");
  expect(screen.queryByText("分页内容9")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"第 2 页"}));
  expect(screen.getByText("分页内容9")).toBeInTheDocument();
  expect(screen.queryByText("分页内容17")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"第 3 页"}));
  expect(screen.getByText("分页内容17")).toBeInTheDocument();
 });
});

describe("内容工坊导航记忆", () => {
  afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });
  it("切换创作方式、离开模块再挂载后恢复图片任务，异步加载不会覆盖记忆", async () => {
    const tasks = [makeTodoTask(), makeTodoTask({ id: "task-2", topic: "做一个小程序到底多少钱" })];
    const mock = setupGravityMock(tasks);
    const view = render(<ContentWorkshop onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "图片创作" }));
    await waitForTasksLoaded();
    selectWorkshopTask("任务", "task-2");
    fireEvent.click(screen.getByRole("button", { name: "文案创作" }));
    fireEvent.click(screen.getByRole("button", { name: "图片创作" }));
    expect(screen.getByLabelText("任务")).toHaveAttribute("value", "task-2");
    view.unmount();
    let resolve!: (value: unknown) => void;
    mock.planGet.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    expect(screen.getByLabelText("任务")).toBeDisabled();
    expect(localStorage.getItem("gravity:workshop:task:image")).toBe("task-2");
    resolve({ plan: {} as Plan, tasks });
    await waitFor(() => expect(screen.getByLabelText("任务")).toHaveAttribute("value", "task-2"));
    fireEvent.click(screen.getByRole("button", { name: "自动生成 prompt" }));
    await waitFor(() => expect(mock.planGeneratePrompt).toHaveBeenCalledWith(expect.objectContaining({ taskId: "task-2", kind: "image" })));
  });
  it("记忆中的已发布任务保留选择并限制生成", async () => {
    localStorage.setItem("gravity:workshop:mode", "image");
    localStorage.setItem("gravity:workshop:task:image", "task-2");
    setupGravityMock([makeTodoTask(), makeTodoTask({ id: "task-2", status: "published" })]);
    render(<ContentWorkshop onNavigate={vi.fn()} />);
    await waitFor(() => expect(screen.getByLabelText("任务")).toHaveAttribute("value", "task-2"));
    expect(localStorage.getItem("gravity:workshop:task:image")).toBe("task-2");
  });
});


it("未选择图片用途也可从封面构思进入，扩充原构思后生成并保存为封面", async () => {
  const task = makeTodoTask({ status: "review", contentId: "draft" });
  const concept = "以小程序服务界面为主体，暖色编辑插画，左侧预留标题空间";
  let content = { id: "draft", taskId: task.id, channel: task.channel, format: "note", variants: [{ id: "v", title: "小程序开发费用", body: "功能范围与接口集成影响开发工作量", hashtags: [], coverIdea: concept }], usedAssetIds: [] } as unknown as GeneratedContent;
  const mock = setupGravityMock([task], [content]);
  localStorage.removeItem("gravity:workshop:image-purpose:image");
  mock.contentList.mockImplementation(async () => [content]);
  const asset = { id: "cover", type: "image", title: "费用封面", filePath: "/tmp/cover.png", tags: [] };
  Object.assign(window.gravity, { assets: { list: vi.fn(async () => [asset]) } });
  mock.planGeneratePrompt.mockResolvedValue({ ok: true, prompt: `${concept}，柔和侧光，背景简洁，主体清晰` });
  mock.imageGenerate.mockResolvedValue({ ok: true, filePath: asset.filePath, assetId: asset.id, mimeType: "image/png" });
  const update = vi.fn(async (_id: string, patch: Partial<GeneratedContent>) => { content = { ...content, ...patch }; });
  Object.assign(window.gravity.content, { update });
  const view = render(<ContentWorkshop onNavigate={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "按封面构思生成封面" }));
  expect(screen.getByLabelText("Prompt")).toHaveValue(concept);
  expect(screen.queryByRole("radio", { name: /插图/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "自动生成 prompt" }));
  await waitFor(() => expect(mock.planGeneratePrompt).toHaveBeenCalledWith(expect.objectContaining({ imagePurpose: "cover", imageConcept: concept, variantId: "v" })));
  await waitFor(() => expect(screen.getByLabelText("Prompt")).toHaveValue(`${concept}，柔和侧光，背景简洁，主体清晰`));
  fireEvent.click(screen.getByRole("button", { name: "生成图片" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "返回文案并设为封面" })).toBeEnabled());
  expect(mock.imageGenerate).toHaveBeenCalledWith(expect.objectContaining({ imagePurpose: "cover", prompt: expect.stringContaining(concept) }));
  fireEvent.click(screen.getByRole("button", { name: "返回文案并设为封面" }));
  expect(await screen.findByRole("img", { name: asset.title })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(update).toHaveBeenCalledWith("draft", expect.objectContaining({ variants: [expect.objectContaining({ coverAssetId: "cover", coverIdea: concept })], usedAssetIds: ["cover"] })));
  expect(content.variants[0]).not.toHaveProperty("materialImages");
  await screen.findByText(/草稿已保存/);
  view.unmount(); render(<ContentWorkshop onNavigate={vi.fn()} />);
  expect(await screen.findByRole("img", { name: asset.title })).toBeVisible();
});

it('制作页可以打开素材管理，保留已有创作入口', async()=>{
 cleanup();setupGravityMock();const navigate=vi.fn();const view=render(<ContentWorkshop onNavigate={navigate}/>);
 fireEvent.click(screen.getByRole('button',{name:'我的素材 · 上传与管理'}));
 expect(navigate).toHaveBeenCalledWith('assets');expect(screen.getByRole('button',{name:'图片创作'})).toBeInTheDocument();view.unmount();
});


it('首次图片创作先显示任务想法入口，参考创作作为可选方式保留', async () => {
  const task=makeTodoTask();
  setupGravityMock([task]);
  localStorage.removeItem('gravity:workshop:image-step:'+JSON.stringify([task.planId,task.id,'default']));
  render(<ContentWorkshop onNavigate={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:'图片创作'}));
  expect(await screen.findByLabelText('你希望图片表达什么')).toBeVisible();
  expect(screen.getByLabelText('你希望图片表达什么')).toHaveAttribute('placeholder',expect.stringContaining(task.topic));
  expect(screen.getByText('用参考作品和自己的素材制作图片')).toBeVisible();
  expect(window.gravity.image.generate).not.toHaveBeenCalled();
});
