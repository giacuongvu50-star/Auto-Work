// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { locateComplianceForVariant } from "@gravity/core";
import TaskDetail from "./TaskDetail";

vi.mock("@/components/content/workspace/conversation/AssistedCreativePanel",()=>({default:({tasks,kind}:any)=><section aria-label="任务对话引导">{tasks[0].id}:{kind}</section>}));
vi.mock("@/components/publish/ExtensionPublishPanel", () => ({ ExtensionPublishPanel: ({ variant, zhihuImages }: { variant: { body: string }; zhihuImages?: { filePath?: string }[] }) => <><div data-testid="publish-body">{variant.body}</div><div data-testid="publish-images">{zhihuImages?.map(image => image?.filePath).join(",")}</div></> }));
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.setAttribute("open", ""); }) });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.removeAttribute("open"); }) });
});
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });
it.each(['note','video_script'])('统一修改入口直接打开 %s 的现有编辑器并定位',async format=>{
 const task={id:'edit-entry',planId:'plan',contentId:'c',channel:'xiaohongshu',format,status:'review',date:'2026-11-02',topic:'日常记录',goal:'记录生活'};
 const content={id:'c',channel:'xiaohongshu',format,variants:[{id:'v',title:'出门',body:'原始正文',hashtags:[]}],usedAssetIds:[]};
 Object.defineProperty(window,'gravity',{configurable:true,value:{
   content:{get:async()=>content},plan:{get:async()=>({tasks:[task]})},workbench:{state:async()=>({profile:null})},publish:{listForTask:async()=>[]},
 }});
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);
 await screen.findByRole('button',{name:format==='note'?'修改文案':'修改脚本'});
 fireEvent.click(screen.getByRole('button',{name:'修改任务'}));
 fireEvent.click(screen.getByRole('button',{name:format==='note'?'改配图':'改画面、分镜或台词'}));
 expect(screen.getByLabelText('任务对话引导').textContent).toContain(format==='note'?'image':'video');
 expect(document.activeElement).toBe(screen.getByLabelText(format==='note'?'配图制作区':'视频制作区'));
 fireEvent.click(screen.getByRole('button',{name:'修改任务'}));
 fireEvent.click(screen.getByRole('button',{name:format==='note'?'改文案内容':'改脚本内容'}));
 expect((screen.getByLabelText('正文') as HTMLTextAreaElement).value).toBe('原始正文');
 expect(document.activeElement).toBe(screen.getByLabelText(format==='note'?'文案编辑区':'脚本编辑区'));
});
it("知乎素材链接选图后修改正文，保存与重新打开任务都保留图片", async () => {
  const task = { id: "keep-image", contentId: "c", channel: "zhihu", format: "article", status: "ready", topic: "选图后改文案" };
  let content = { id: "c", channel: "zhihu", variants: [{ id: "v", title: "标题", body: "原文。\n[素材：步骤图]", hashtags: [] }], usedAssetIds: [] };
  const image = { id: "picked", title: "已选截图", type: "screenshot", filePath: "/picked.png", tags: [] };
  let assets: typeof image[] = [];
  const update = vi.fn(async (_id, patch) => { content = { ...content, ...patch }; return {}; });
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => content, update },
    plan: { get: async () => ({ tasks: [task] }) },
    workbench: { state: async () => ({ profile: null }) },
    publish: { listForTask: async () => [] },
    assets: { list: async () => assets, addFile: async () => { assets = [image]; return assets; } },
  } });
  const view = render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /素材：步骤图/ }));
  fireEvent.click(await screen.findByRole("button", { name: "从电脑导入" }));
  await waitFor(() => expect(screen.getByTestId("publish-images").textContent).toBe("/picked.png"));
  fireEvent.click(screen.getByRole("button", { name: "修改文案" }));
  fireEvent.change(screen.getByLabelText("正文"), { target: { value: "修改后的说明。\n[素材：步骤图]" } });
  fireEvent.click(screen.getByRole("button", { name: "保存并检查合规" }));
  await waitFor(() => expect(update).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByTestId("publish-images").textContent).toBe("/picked.png"));
  expect(screen.getByRole("img", { name: "已选截图" })).toBeTruthy();
  view.unmount();
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  await waitFor(() => expect(screen.getByTestId("publish-images").textContent).toBe("/picked.png"));
  expect(screen.getByRole("img", { name: "已选截图" })).toBeTruthy();
});
it("工作台改稿后，即使任务和内容 id 不变，发布助手也立即加载新默认方案", async () => {
  const task = { id: "t", contentId: "c", channel: "xiaohongshu", format: "note", status: "ready", topic: "教程" };
  const original = { id: "v1", title: "原稿", body: "旧正文", hashtags: [] };
  let content = { id: "c", channel: "xiaohongshu", variants: [original], usedAssetIds: [] };
  const handlers = new Set<() => void>();
  let changed: () => void = () => {};
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => content },
    plan: { get: async () => ({ tasks: [task] }), onEvent: (handler: () => void) => { handlers.add(handler); changed = () => handlers.forEach(fn => fn()); return () => { handlers.delete(handler); }; } },
    workbench: { state: async () => ({ profile: null }) }, publish: { listForTask: async () => [] },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  await waitFor(() => expect(screen.getByTestId("publish-body").textContent).toBe("旧正文"));
  content = { ...content, variants: [{ ...original, id: "new", title: "新稿", body: "根据采集数据改写的新正文" }, original] };
  await act(async () => { changed(); });
  await waitFor(() => expect(screen.getByTestId("publish-body").textContent).toBe("根据采集数据改写的新正文"));
  expect(content.variants[1]).toEqual(original);
});
it("旧知乎问答可以一键改成纯文字长文", async () => {
  const task = { id: "zhihu-answer-repair", planId: "plan", contentId: "c", channel: "zhihu", format: "answer", status: "review", date: "2026-11-09", topic: "外包项目需求梳理怎么做才不返工", goal: "讲清验收标准" };
  let content = {
    id: "c", channel: "zhihu", format: "answer", revision: "r1", usedAssetIds: [],
    variants: [{ id: "v", title: "外包项目需求梳理怎么做才不返工", body: "第一段\n[素材：截图]\n第二段", hashtags: [] }],
  };
  const repair = vi.fn(async () => {
    content = { ...content, format: "article", variants: [{ ...content.variants[0], body: "第一段\n\n第二段" }] };
    return { contentId: "c" };
  });
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => content },
    plan: { get: async () => ({ tasks: [task] }), repairLegacyZhihuAnswer: repair },
    workbench: { state: async () => ({ profile: null }) },
    publish: { listForTask: async () => [] },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "发布" }));
  expect(await screen.findByText(/知乎问答暂不支持插件代发/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "改为知乎长文（移除素材占位）" }));
  await waitFor(() => expect(repair).toHaveBeenCalledWith("zhihu-answer-repair"));
  await waitFor(() => expect(screen.queryByText(/知乎问答暂不支持插件代发/)).toBeNull());
  // 任务/内容都变成长文；但状态仍是「待审核」，发布助手要审核通过后才出现。
  expect(screen.getAllByText("长文").length).toBeGreaterThan(0);
  expect(document.body.textContent).toContain("第一段");
  expect(document.body.textContent).toContain("第二段");
  expect(document.body.textContent).not.toContain("[素材");
});

it("知乎问答不进入插件发布，明确引导手动发布并回填链接", async () => {
  const task = { id: "zhihu-answer", planId: "plan", contentId: "c", channel: "zhihu", format: "answer", status: "ready", date: "2026-11-09", topic: "外包项目需求梳理怎么做才不返工", goal: "讲清验收标准" };
  const content = { id: "c", channel: "zhihu", format: "answer", variants: [{ id: "v", title: "外包项目需求梳理怎么做才不返工", body: "正文", hashtags: [] }], usedAssetIds: [] };
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => content },
    plan: { get: async () => ({ tasks: [task] }) },
    workbench: { state: async () => ({ profile: null }) },
    publish: { listForTask: async () => [] },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "发布" }));
  expect(await screen.findByText(/知乎问答暂不支持插件代发/)).toBeTruthy();
  // 插件面板不能出现 —— 一旦出现，用户就会点「发布到知乎」，结果发成文章而不是回答。
  expect(screen.queryByTestId("publish-body")).toBeNull();
  expect(screen.getAllByText(/手动发布与链接补录/).length).toBeGreaterThan(0);
});

it("知乎任务正文素材可上传，选图结果与紧凑正文同步给发布助手", async () => {
  const task = { id: "t", contentId: "c", channel: "zhihu", format: "article", status: "ready", date: "2026-10-02", topic: "测试", goal: "测试" };
  const content = { id: "c", channel: "zhihu", variants: [{ id: "v", title: "标题", body: "## 方法\n\n正文。\n\n[素材：]", hashtags: [] }], usedAssetIds: [] };
  const image = { id: "new", type: "screenshot", title: "上传的截图", filePath: "/new.png" };
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => content, update: vi.fn(async () => ({})) },
    plan: { get: async () => ({ tasks: [task] }) },
    workbench: { state: async () => ({ profile: null }) },
    publish: { listForTask: async () => [] },
    assets: { list: async () => [], addFile: vi.fn(async () => [image]) },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /素材：图片/ }));
  fireEvent.click(await screen.findByRole("button", { name: "从电脑导入" }));
  await waitFor(() => expect(screen.getByTestId("publish-images").textContent).toBe("/new.png"));
  expect(screen.getByTestId("publish-body").textContent).toBe("方法\n正文。\n[素材：]");
  fireEvent.click(screen.getByRole("button", { name: "修改文案" }));
  fireEvent.change(screen.getByRole("textbox", { name: "正文" }), { target: { value: "## 新方法\n\n新正文。\n\n[素材:新图]" } });
  fireEvent.click(screen.getByRole("button", { name: "保存并检查合规" }));
  await waitFor(() => expect(screen.getByTestId("publish-body").textContent).toBe("新方法\n新正文。\n[素材:新图]"));
  expect(screen.getByTestId("publish-images").textContent).toBe("");
});
it("任务内修改保存后，发布入口收到新正文；编辑中不显示发布入口", async () => {
  const task = { id: "t", contentId: "c", channel: "xiaohongshu", format: "image_text", status: "ready", date: "2026-09-12", topic: "测试", goal: "测试" };
  const content = { id: "c", channel: "xiaohongshu", variants: [{ id: "v", title: "使用体验", body: "旧正文", hashtags: [] }], usedAssetIds: [] };
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => content, update: vi.fn(async () => ({})) },
    plan: { get: async () => ({ tasks: [task] }) },
    workbench: { state: async () => ({ profile: null }) },
    publish: { listForTask: async () => [] },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "修改文案" }));
  expect(screen.queryByTestId("publish-body")).toBeNull();
  fireEvent.change(screen.getByLabelText("正文"), { target: { value: "修改后的正文" } });
  fireEvent.click(screen.getByRole("button", { name: "保存并检查合规" }));
  expect(await screen.findByTestId("publish-body")).toHaveProperty("textContent", "修改后的正文");
});

it("生成后显示命中原句、位置和 AI 改写建议", async () => {
  const task = { id: "t", contentId: "c", channel: "xiaohongshu", format: "image_text", status: "review", date: "2026-09-12", topic: "测试", goal: "测试" };
  // 样本原先是「第一**步**调整曝光」—— 那是序号,极限词命中它属于误报,2026-09-24
  // 加了语境豁免后不再命中(见 packages/core/src/publishing/review/compliance.context.test.ts)。
  // 这条测的是**命中原句怎么显示**,所以换成一处真的排名宣称。
  const variant = { id: "v", title: "修图指南", body: "这套方法行业第一。", hashtags: [] };
  const guidance = locateComplianceForVariant(variant, "xiaohongshu");
  guidance.findings[0].verdict = "risk";
  guidance.findings[0].aiExplanation = "「行业第一」是排名宣称，广告法下要有依据。";
  guidance.findings[0].aiRewrite = "这套方法我用了三年。";
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => ({ id: "c", channel: "xiaohongshu", variants: [{ ...variant, complianceGuidance: guidance }], usedAssetIds: [] }) },
    workbench: { state: async () => ({ profile: null }) },
    publish: { listForTask: async () => [] },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  expect(await screen.findByText("文案合规检测 · 请修改以下原文")).toBeTruthy();
  expect(screen.getByText("正文第 1 行 · 命中「第一」")).toBeTruthy();
  expect(screen.getByText("「行业第一」是排名宣称，广告法下要有依据。", { exact: false })).toBeTruthy();
  expect(screen.getByText("建议改写：这套方法我用了三年。")).toBeTruthy();
});

/**
 * 2026-09-23 实机:知乎的作品删了,Gravity 里却出不来 —— 那一块确认 UI 原先写死
 * `task.channel === "xiaohongshu"`,而「我已在知乎删除」这条路**本来就是用户断言**
 * (服务端从不核对平台,小红书也一样)。这条锁的是:**别的渠道也看得见这个入口**。
 */
it("知乎的原作品删除同样能给确认入口，勾选后才可点", async () => {
  const task = { id: "t", contentId: "c", channel: "zhihu", format: "article", status: "published", date: "2026-09-23", topic: "测试", goal: "测试" };
  const record = { id: "r", taskId: "t", channel: "zhihu", url: "https://zhuanlan.zhihu.com/p/1", publishedAt: 1 };
  const confirmDeleted = vi.fn(async (_id: string, _opts?: unknown) => ({ ok: true }));
  let deleted = false;
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => ({ id: "c", channel: "zhihu", variants: [{ id: "v", title: "标题", body: "正文", hashtags: [] }], usedAssetIds: [] }) },
    workbench: { state: async () => ({ profile: null }) },
    publish: { listForTask: async () => [{ ...record, ...(deleted ? { deletedAt: 2 } : {}) }], confirmDeleted: async (id: string, opts?: unknown) => { deleted = true; return confirmDeleted(id, opts); } },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "发布" }));
  const confirm = await screen.findByRole("button", { name: "删除，稍后重发" }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "我已在知乎删除" }));
  fireEvent.click(confirm);
  await waitFor(() => expect(confirmDeleted).toHaveBeenCalledWith("r", { retireTask: false }));
});

it("原作品删除后需要显式勾选确认，保留历史并通知任务看板", async () => {
  const task = { id: "t", contentId: "c", channel: "xiaohongshu", format: "image_text", status: "published", date: "2026-09-12", topic: "测试", goal: "测试" };
  const record = { id: "r", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/old", publishedAt: 1 };
  const confirmDeleted = vi.fn(async (_id: string, _opts?: unknown) => ({ ok: true }));
  const onChanged = vi.fn();
  let deleted = false;
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => ({ id: "c", channel: "xiaohongshu", variants: [{ id: "v", title: "标题", body: "正文", hashtags: [] }], usedAssetIds: [] }) },
    workbench: { state: async () => ({ profile: null }) },
    publish: { listForTask: async () => [{ ...record, ...(deleted ? { deletedAt: 2 } : {}) }], confirmDeleted: async (id: string, opts?: unknown) => { deleted = true; return confirmDeleted(id, opts); } },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={onChanged} />);
  fireEvent.click(screen.getByRole("button", { name: "发布" }));
  const confirm = await screen.findByRole("button", { name: "删除，稍后重发" }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "我已在小红书删除" }));
  fireEvent.click(confirm);
  await waitFor(() => expect(confirmDeleted).toHaveBeenCalledWith("r", { retireTask: false }));
  expect(await screen.findByText("已删除")).toBeTruthy();
  expect(onChanged).toHaveBeenCalled();
});

it("小红书探不出链接状态时说明需自行确认，不谎报链接失效", async () => {
  // 2026-09-23:桌面端无登录态 HEAD 对小红书恒 404，主进程改回 unverifiable。
  const task = { id: "t", contentId: "c", channel: "xiaohongshu", format: "image_text", status: "published", date: "2026-09-12", topic: "测试", goal: "测试" };
  const record = { id: "r", taskId: "t", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/old", publishedAt: 1 };
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => ({ id: "c", channel: "xiaohongshu", variants: [{ id: "v", title: "标题", body: "正文", hashtags: [] }], usedAssetIds: [] }) },
    workbench: { state: async () => ({ profile: null }) },
    publish: { listForTask: async () => [record], checkLinks: async () => [{ id: "r", url: record.url, status: "unverifiable" }] },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "发布" }));
  fireEvent.click(await screen.findByRole("button", { name: "检查链接" }));
  expect(await screen.findByText("— 需自行打开确认")).toBeTruthy();
  expect(screen.queryByText("✗ 链接失效")).toBeNull();
  expect(screen.getByText(/要重发请先在下方确认原作品已删除/)).toBeTruthy();
});

it("知乎探不出结论时只出一条提示，不是两条 —— 那次 rebase 调和把新旧文案都留下了", async () => {
  // 2026-09-24 实机:知乎记录点「检查链接」后同时蹦出「? 平台不给答案，需浏览器核对」与
  // 旧的「? 无法确认」两条徽标(9d69dad 的重复)。同一件事说两遍,还互相矛盾。
  const task = { id: "t", contentId: "c", channel: "zhihu", format: "article", status: "published", date: "2026-09-23", topic: "测试", goal: "测试" };
  const record = { id: "r", taskId: "t", channel: "zhihu", url: "https://zhuanlan.zhihu.com/p/1", publishedAt: 1 };
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => ({ id: "c", channel: "zhihu", variants: [{ id: "v", title: "标题", body: "正文", hashtags: [] }], usedAssetIds: [] }) },
    workbench: { state: async () => ({ profile: null }) },
    publish: { listForTask: async () => [record], checkLinks: async () => [{ id: "r", url: record.url, status: "unknown" }] },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "发布" }));
  fireEvent.click(await screen.findByRole("button", { name: "检查链接" }));
  expect(await screen.findByText("? 平台不给答案，需浏览器核对")).toBeTruthy();
  expect(screen.queryByText("? 无法确认")).toBeNull();
});

vi.mock("@/components/content/video/studio/ExplainerPanel", () => ({ default: ({ tasks, sourceVariant }: { tasks: { id: string }[]; sourceVariant: { id: string } }) => <div data-testid="video-studio">{tasks[0].id}:{sourceVariant.id}</div> }));
it("B站脚本可进入视频生成，并区分普通重新生成与按检查问题生成新方案", async () => {
  const task = { id: "t", contentId: "c", channel: "bilibili", format: "video_script", status: "review", date: "2026-10-06", topic: "测试", goal: "测试" };
  const scriptVariant = { id: "v", title: "测试", body: "行业第一。", hashtags: [] };
  const scriptGuidance = locateComplianceForVariant(scriptVariant, "bilibili");
  scriptGuidance.findings.forEach(finding => { finding.verdict = "risk"; });
  let content = { id: "c", channel: "bilibili", variants: [{ ...scriptVariant, complianceGuidance: scriptGuidance } as typeof scriptVariant], usedAssetIds: [] };
  const generate = vi.fn();
  const rewriteCompliance = vi.fn(async () => {
    content = { ...content, variants: [...content.variants, { id: "fixed", title: "测试", body: "介绍实际使用过程。", hashtags: [] }] };
    return { ok: true, variantId: "fixed", contentId: "c" };
  });
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => content, generate, rewriteCompliance },
    workbench: { state: async () => ({ profile: null }) }, publish: { listForTask: async () => [] },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "用此脚本生成视频" }));
  expect(screen.getByTestId("video-studio").textContent).toBe("t:v");
  expect(screen.getByText("脚本内容检查 · 请修改以下表述")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "文案" }));
  expect(screen.getByRole("button", { name: "重新生成脚本" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "根据脚本检查要求生成新方案" }));
  await waitFor(() => expect(rewriteCompliance).toHaveBeenCalledWith({ taskId: "t", contentId: "c", variantId: "v" }));
  expect(generate).not.toHaveBeenCalled();
  expect(await screen.findByText("介绍实际使用过程。")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "根据脚本检查要求生成新方案" })).toBeNull();
  expect(screen.getByRole("button", { name: "方案 1" })).toBeTruthy();
});

it("迟到的初次读取不会把刚更新的发布草稿覆盖成旧稿，无关事件不重置所选方案",async()=>{
 const task={id:"race",contentId:"c-race",channel:"xiaohongshu",format:"note",status:"ready",topic:"教程"};
 const original={id:"old",title:"旧稿",body:"较早请求的旧正文",hashtags:[]};
 const latest={id:"c-race",channel:"xiaohongshu",variants:[{...original,id:"new",title:"新稿",body:"最新默认正文"},original],usedAssetIds:[]};
 let resolveOld!:(value:unknown)=>void, changed:()=>void=()=>{};const handlers=new Set<()=>void>();
 const get=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{resolveOld=resolve;})).mockResolvedValue(latest);
 Object.defineProperty(window,"gravity",{configurable:true,value:{content:{get},plan:{get:async()=>({tasks:[task]}),onEvent:(callback:()=>void)=>{handlers.add(callback);changed=()=>handlers.forEach(fn=>fn());return ()=>{handlers.delete(callback);};}},workbench:{state:async()=>({profile:null})},publish:{listForTask:async()=>[]}}});
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);
 await waitFor(()=>expect(screen.getByTestId("publish-body").textContent).toBe("最新默认正文"));
 await act(async()=>resolveOld({...latest,variants:[original]}));
 expect(screen.getByTestId("publish-body").textContent).toBe("最新默认正文");
 fireEvent.click(screen.getByRole("button",{name:"方案 2"}));
 expect(screen.getByTestId("publish-body").textContent).toBe(original.body);
 await act(async()=>changed());
 expect(screen.getByTestId("publish-body").textContent).toBe(original.body);
});

vi.mock("@/components/content/video/studio/StudioPanel", () => ({ default: ({ tasks, sourceVariantId, imagePurpose, onClose }: { tasks: { id: string }[]; sourceVariantId: string; imagePurpose?: string; onClose: () => void }) => <section aria-label="任务配图工作区" data-fixed-purpose={imagePurpose ?? ""}>{tasks.map(t => t.id).join(",")} · {sourceVariantId}<button onClick={onClose}>返回任务方案</button></section> }));
it.each(['douyin', 'bilibili'])('%s 图文方案可进入配图工作区并携带当前任务与所选方案', async channel => {
  const task = { id: "note-task", contentId: "c", channel, format: "note", status: "ready", topic: "上线检查" };
  const content = { id: "c", channel, format: "note", variants: [{ id: "v1", title: "方案一", body: "正文一", hashtags: [], mediaKind: "images" }, { id: "v2", title: "方案二", body: "正文二", hashtags: [], mediaKind: "images" }], usedAssetIds: [] };
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => content }, plan: { get: async () => ({ tasks: [task] }) },
    workbench: { state: async () => ({ profile: null }) }, publish: { listForTask: async () => [] },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  await screen.findByRole('button', { name: '用此方案生成配图' });
  fireEvent.click(screen.getByRole('button', { name: '方案 2' }));
  fireEvent.click(screen.getByRole('button', { name: '用此方案生成配图' }));
  expect(screen.getByText('用参考作品和自己的素材制作图片')).toBeTruthy();
  expect(screen.getByRole('region', { name: '任务配图工作区' }).textContent).toContain('note-task · v2');
  expect(screen.getByRole('region', { name: '任务配图工作区' }).getAttribute('data-fixed-purpose')).toBe('');
  expect(screen.queryByRole('button', { name: '用此脚本生成视频' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回任务方案' }));
  expect(screen.queryByRole('region', { name: '任务配图工作区' })).toBeNull();
});
it('选中的方案在离开任务后恢复，不被普通刷新重置到第一份',async()=>{
 const task={id:'remember-task',contentId:'c',channel:'xiaohongshu',format:'note',status:'ready',topic:'方案保留'};
 const content={id:'c',channel:'xiaohongshu',variants:[{id:'v1',title:'首份',body:'第一份正文',hashtags:[]},{id:'v2',title:'第二份',body:'第二份正文',hashtags:[]}],usedAssetIds:[]};
 Object.defineProperty(window,'gravity',{configurable:true,value:{content:{get:async()=>content},plan:{get:async()=>({tasks:[task]})},workbench:{state:async()=>({profile:null})},publish:{listForTask:async()=>[]}}});
 const props={task:task as never,onClose:vi.fn(),onChanged:vi.fn()};const view=render(<TaskDetail {...props}/>);
 fireEvent.click(await screen.findByRole('button',{name:'方案 2'}));expect(screen.getByTestId('publish-body').textContent).toBe('第二份正文');
 view.unmount();render(<TaskDetail {...props}/>);
 await waitFor(()=>expect(screen.getByTestId('publish-body').textContent).toBe('第二份正文'));
});

it('优化此方案先预览，保存仅替换选中的方案', async () => {
 const task={id:'optimize-task',contentId:'c',channel:'xiaohongshu',format:'note',status:'review',topic:'产品推广'};
 let content={id:'c',channel:'xiaohongshu',variants:[{id:'v1',title:'第一版',body:'原文一',hashtags:[]},{id:'v2',title:'第二版',body:'原文二',hashtags:[]}],usedAssetIds:[]};
 const optimizeVariant=vi.fn(async()=>({ok:true,draft:{title:'优化第二版',body:'优化正文',hashtags:[]}}));
 const update=vi.fn(async(_id,patch)=>{content={...content,...patch};return patch;});
 Object.defineProperty(window,'gravity',{configurable:true,value:{
  content:{get:async()=>content,optimizeVariant,update},plan:{get:async()=>({tasks:[task]})},
  workbench:{state:async()=>({profile:null})},publish:{listForTask:async()=>[]},
 }});
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'方案 2'}));
 fireEvent.click(screen.getByRole('button',{name:'优化此方案'}));
 fireEvent.change(screen.getByRole('textbox',{name:/补充要求/}),{target:{value:'保留角度，写具体操作'}});
 fireEvent.click(screen.getByRole('button',{name:'生成优化稿'}));
 await screen.findByDisplayValue('优化正文');
 expect(optimizeVariant).toHaveBeenCalledWith({taskId:'optimize-task',contentId:'c',variantId:'v2',instruction:expect.stringContaining('用户补充要求（优先遵循）：保留角度，写具体操作')});
 expect(update).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'保存并检查合规'}));
 await waitFor(()=>expect(update).toHaveBeenCalled());
 expect(content.variants).toEqual([{id:'v1',title:'第一版',body:'原文一',hashtags:[]},{id:'v2',title:'优化第二版',body:'优化正文',hashtags:[]}]);
});

it("任务生成先展示引导，要求传给生成接口，失败后保留输入供重试", async () => {
  const task = { id: "guided", planId: "plan", profileId: "profile", channel: "xiaohongshu", format: "note", status: "todo", topic: "介绍计划书用途", goal: "介绍产品" };
  const generate = vi.fn().mockRejectedValueOnce(new Error("连接中断"));
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { generate, get: async () => null },
    plan: { get: async () => ({ tasks: [task] }) },
    workbench: { state: async () => ({ profile: {kind:"product"} }) }, publish: { listForTask: async () => [] },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "生成内容" }));
  expect(generate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /介绍新东西/ }));
  fireEvent.click(screen.getByRole("button", { name: "简短说清" }));
  fireEvent.change(screen.getByRole("textbox", { name: /还有什么想法/ }), { target: { value: "不要教人做事" } });
  fireEvent.click(screen.getByRole("button", { name: "生成文案" }));
  await waitFor(() => expect(generate).toHaveBeenCalledWith("guided", undefined, expect.stringContaining("不要教人做事")));
  await waitFor(() => expect(screen.getByRole("button", { name: "生成文案" }).hasAttribute("disabled")).toBe(false));
  expect((screen.getByRole("textbox", { name: /还有什么想法/ }) as HTMLTextAreaElement).value).toBe("不要教人做事");
});

it.each(['xiaohongshu','douyin'])('%s 当前任务制作入口默认对话，不挂载专业表单',async channel=>{
 const task={id:'guided-entry',contentId:'c',channel,format:'video_script',status:'review',topic:'计划书案例'};
 const content={id:'c',channel,format:'video_script',variants:[{id:'v',title:'标题',body:'内容',hashtags:[]}],usedAssetIds:[]};
 Object.defineProperty(window,'gravity',{configurable:true,value:{content:{get:async()=>content},plan:{get:async()=>({tasks:[task]})},workbench:{state:async()=>({profile:null})},publish:{listForTask:async()=>[]}}});
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);await screen.findByText('标题');expect(screen.queryByLabelText('任务进度')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'视频'}));
 expect(screen.getByRole('region',{name:'任务对话引导'}).textContent).toBe('guided-entry:video');expect(screen.queryByTestId('video-studio')).toBeNull();
});

function intentTaskSetup(intent='只参考下面那版的节奏，不露脸'){
 const task={id:'intent-video',planId:'plan',profileId:'p',channel:'douyin',format:'video_script',status:'todo',topic:'下班生活'};
 const generate=vi.fn().mockResolvedValue({ok:false,error:'测试未生成'}),saveIntent=vi.fn().mockResolvedValue(undefined);
 const state=vi.fn().mockResolvedValue({intent,references:[],drafts:[]});
 Object.defineProperty(window,'gravity',{configurable:true,value:{content:{generate,get:async()=>null},creative:{state,saveIntent,onChanged:()=>()=>{}},plan:{get:async()=>({tasks:[task]})},workbench:{state:async()=>({profile:{kind:'personal'}})},publish:{listForTask:async()=>[]}}});
 return {task,generate,saveIntent,state};
}
it('已有创作想法直接保存并生成脚本，不再填写方向，任务视频形式默认选中',async()=>{
 const {task,generate,saveIntent}=intentTaskSetup();render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);
 const primary=await screen.findByRole('button',{name:'按我的想法生成脚本'});
 expect(screen.getByRole('button',{name:'生成视频'}).getAttribute('aria-pressed')).toBe('true');expect(screen.queryByRole('region',{name:'生成要求调整'})).toBeNull();
 fireEvent.change(screen.getByLabelText('我的创作想法 可选'),{target:{value:'改成我的夜班生活，保留环境声'}});fireEvent.click(primary);
 await waitFor(()=>expect(generate).toHaveBeenCalledWith('intent-video','video_script',undefined));expect(saveIntent).toHaveBeenCalledWith('intent-video','video','改成我的夜班生活，保留环境声');expect(saveIntent.mock.invocationCallOrder[0]).toBeLessThan(generate.mock.invocationCallOrder[0]);
 expect(screen.queryByRole('region',{name:'生成要求调整'})).toBeNull();
});
it('已有想法可展开视频选项，不出现第二个想法输入框',async()=>{
 const {task,generate}=intentTaskSetup();render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'调整生成要求'}));expect(screen.getByRole('region',{name:'生成要求调整'})).toBeTruthy();expect(screen.queryByLabelText(/还有什么想法/)).toBeNull();expect(screen.queryByRole('button',{name:/介绍新东西/})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'30—60 秒'}));fireEvent.click(screen.getByRole('button',{name:'生成脚本'}));await waitFor(()=>expect(generate).toHaveBeenCalledWith('intent-video','video_script',expect.stringContaining('30—60秒')));
});
it('保存创作想法失败时阻止直接生成并保留原输入',async()=>{
 const {task,generate,saveIntent}=intentTaskSetup();saveIntent.mockRejectedValue(Error('想法保存失败'));render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);
 await screen.findByRole('button',{name:'按我的想法生成脚本'});fireEvent.change(screen.getByLabelText('我的创作想法 可选'),{target:{value:'最新想法'}});fireEvent.click(screen.getByRole('button',{name:'按我的想法生成脚本'}));
 await screen.findByText('想法保存失败');expect(generate).not.toHaveBeenCalled();expect((screen.getByLabelText('我的创作想法 可选') as HTMLTextAreaElement).value).toBe('最新想法');
});
it('切换任务后不会沿用上一个任务的创作想法或形式',async()=>{
 const {task,state}=intentTaskSetup();const view=render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);await screen.findByRole('button',{name:'按我的想法生成脚本'});
 state.mockResolvedValue({intent:'',references:[],drafts:[]});view.rerender(<TaskDetail task={{...task,id:'other',format:'note'} as never} onClose={vi.fn()} onChanged={vi.fn()}/>);
 await waitFor(()=>expect(screen.queryByRole('button',{name:'按我的想法生成脚本'})).toBeNull());expect(screen.getByRole('button',{name:'图文笔记'}).getAttribute('aria-pressed')).toBe('true');expect((screen.getByLabelText('我的创作想法 可选') as HTMLTextAreaElement).value).toBe('');
});

it('模型理解为参考复刻后展示目标与指定版本，不把它显示成普通生成失败',async()=>{
 const {task,generate}=intentTaskSetup('我想复刻下面那版astra+seedance的视频');
 generate.mockResolvedValue({ok:false,error:'需要先拆解指定版本的画面、动作和声音',nextAction:'reference_replica',understanding:{action:'reference_replica',goal:'复刻参考视频下方版本的成片表现',subject:'参考成片',referenceFocus:'下方 Astra+Seedance 那一版',keep:[],change:[],avoid:[],needsReferenceUnderstanding:true,question:''}} as never);
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);fireEvent.click(await screen.findByRole('button',{name:'按我的想法生成脚本'}));
 const notice=await screen.findByRole('status',{name:'本次创作目标'});
 expect(notice.textContent).toContain('下方 Astra+Seedance 那一版');expect(notice.textContent).toContain('需要先拆解');expect(screen.queryByRole('button',{name:'进入参考拆解'})).toBeNull();
});

it('个人视频任务优化入口使用脚本方向，不展示产品营销选项', async () => {
 const task={id:'personal-video-optimize',contentId:'c',channel:'douyin',format:'video_script',status:'review',topic:'下班生活'};
 const content={id:'c',channel:'douyin',variants:[{id:'v1',title:'第一版',body:'原文',hashtags:[],mediaPlan:['走在街上']}],usedAssetIds:[]};
 Object.defineProperty(window,'gravity',{configurable:true,value:{content:{get:async()=>content},plan:{get:async()=>({tasks:[task]})},workbench:{state:async()=>({profile:{kind:'personal'}})},publish:{listForTask:async()=>[]}}});
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);
 fireEvent.click(await screen.findByRole('button',{name:'优化此方案'}));
 expect(screen.getByRole('heading',{name:'优化视频脚本 1'})).toBeTruthy();
 expect(screen.getByRole('checkbox',{name:/镜头与动作/})).toBeTruthy();
 expect(screen.getByRole('checkbox',{name:/声音与台词/})).toBeTruthy();
 expect(screen.queryByRole('checkbox',{name:/产品卖点/})).toBeNull();
});
it('遗留生成状态显示恢复入口，恢复后可重试且不自动提交模型',async()=>{
 let task={id:'stale-copy',planId:'p',channel:'xiaohongshu',format:'video_script',status:'generating',topic:'通勤包',date:'2026-11-01'};
 const generate=vi.fn(),onChanged=vi.fn(),stopGeneration=vi.fn(async()=>{task={...task,status:'todo'};return {stopping:false};});
 Object.defineProperty(window,'gravity',{configurable:true,value:{
  content:{get:async()=>null,generate,generationState:async()=>({running:false}),stopGeneration},
  plan:{get:async()=>({tasks:[task]})},workbench:{state:async()=>({profile:null})},publish:{listForTask:async()=>[]},
 }});
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={onChanged}/>);
 fireEvent.click(await screen.findByRole('button',{name:'恢复为可重试'}));
 await waitFor(()=>expect(onChanged).toHaveBeenCalled());expect(stopGeneration).toHaveBeenCalledWith('stale-copy');
 expect(generate).not.toHaveBeenCalled();expect(screen.queryByText('生成已中断，等待恢复')).toBeNull();
});
it('运行中的任务展示实际阶段并允许停止，未停止前不解除生成锁',async()=>{
 const task={id:'running-copy',planId:'p',channel:'xiaohongshu',format:'video_script',status:'generating',topic:'通勤包'};
 const stopGeneration=vi.fn(async()=>({stopping:true})),onChanged=vi.fn();
 Object.defineProperty(window,'gravity',{configurable:true,value:{
  content:{get:async()=>null,generationState:async()=>({running:true,stage:'正在核对方案是否符合你的想法'}),stopGeneration},
  plan:{get:async()=>({tasks:[task]})},workbench:{state:async()=>({profile:null})},publish:{listForTask:async()=>[]},
 }});
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={onChanged}/>);
 expect((await screen.findByRole('button',{name:'正在核对方案是否符合你的想法'})).hasAttribute('disabled')).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'停止生成'}));
 await waitFor(()=>expect(stopGeneration).toHaveBeenCalledWith('running-copy'));
 expect(onChanged).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'正在停止…'}).hasAttribute('disabled')).toBe(true);
});

it('已保存草稿读取失败后提供恢复入口，不误报空任务或开始新生成',async()=>{
 const task={id:'load-retry',contentId:'c',format:'note',channel:'xiaohongshu',status:'review'};
 const get=vi.fn().mockRejectedValueOnce(Error('暂时离线')).mockResolvedValue({id:'c',format:'note',variants:[{id:'v',title:'原稿',body:'保存的内容',hashtags:[]}],usedAssetIds:[]});
 const generate=vi.fn();Object.defineProperty(window,'gravity',{configurable:true,value:{content:{get,generate},workbench:{state:async()=>({profile:null})},publish:{listForTask:async()=>[]}}});
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);
 expect(screen.getByText('正在读取已保存的文案与方案，请稍候…')).toBeTruthy();
 fireEvent.click(await screen.findByRole('button',{name:'重新读取草稿'}));
 await screen.findByRole('button',{name:'修改文案'});expect(generate).not.toHaveBeenCalled();expect(screen.queryByText('还没有生成内容。生成后可在这里比较和修改方案。')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'发布'}));
 expect(screen.getByText('任务参考与原始想法').closest('details')?.open).toBe(false);
 expect(screen.getByRole('button',{name:'去审核文案'})).toBeTruthy();
});

it('草稿初次读取与计划事件刷新交错时结束加载，并保留最新版本',async()=>{
 const task={id:'load-race',contentId:'c',format:'note',channel:'xiaohongshu',status:'review'};
 let event:()=>void=()=>{};let resolveInitial!:(value:unknown)=>void;const handlers=new Set<()=>void>();
 const content={id:'c',format:'note',variants:[{id:'v',title:'最新草稿',body:'内容',hashtags:[]}],usedAssetIds:[]};
 const get=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{resolveInitial=resolve;})).mockResolvedValue(content);
 Object.defineProperty(window,'gravity',{configurable:true,value:{content:{get},plan:{get:async()=>({tasks:[task]}),onEvent:(fn:()=>void)=>{handlers.add(fn);event=()=>handlers.forEach(handler=>handler());return()=>{handlers.delete(fn);};}},workbench:{state:async()=>({profile:null})},publish:{listForTask:async()=>[]}}});
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);
 await act(async()=>{event();});await screen.findByText('最新草稿');
 await act(async()=>{resolveInitial({...content,variants:[{...content.variants[0],title:'过时草稿'}]});});
 expect(screen.queryByText('正在读取已保存的文案与方案，请稍候…')).toBeNull();expect(screen.queryByText('过时草稿')).toBeNull();expect(screen.getByText('最新草稿')).toBeTruthy();
});

it('审核通过后直接进入发布阶段，不要求用户再找一次发布入口', async () => {
 const task = { id: 'ready-flow', planId: 'plan', contentId: 'c', channel: 'xiaohongshu', format: 'note', status: 'review', date: '2026-11-06', topic: '主题', goal: '目标' };
 const content = { id: 'c', channel: 'xiaohongshu', format: 'note', variants: [{ id: 'v', title: '标题', body: '正文', hashtags: [] }], usedAssetIds: [] };
 const updateTaskStatus = vi.fn().mockResolvedValue(undefined);
 Object.defineProperty(window, 'gravity', { configurable: true, value: {
   content: { get: async () => content },
   plan: { get: async () => ({ tasks: [task] }), updateTaskStatus },
   workbench: { state: async () => ({ profile: null }) },
   publish: { listForTask: async () => [] },
 } });
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
 fireEvent.click(await screen.findByRole('button', { name: /审核通过/ }));
 await waitFor(() => expect(updateTaskStatus).toHaveBeenCalledWith('ready-flow', 'ready'));
 expect(screen.getByRole('button', { name: '发布' }).getAttribute('aria-current')).toBe('step');
});

it('发布成功后只有一个「读取这篇数据」入口，并带上任务上下文', async () => {
 const task = { id: 'published-flow', planId: 'plan', contentId: 'c', channel: 'xiaohongshu', format: 'note', status: 'published', date: '2026-11-06', topic: '主题', goal: '目标' };
 const content = { id: 'c', channel: 'xiaohongshu', format: 'note', variants: [{ id: 'v', title: '标题', body: '正文', hashtags: [] }], usedAssetIds: [] };
 const record = { id: 'r', taskId: 'published-flow', profileId: 'p', channel: 'xiaohongshu', url: 'https://example.com/post', publishedAt: 1 };
 const onOpenData = vi.fn();
 Object.defineProperty(window, 'gravity', { configurable: true, value: {
   content: { get: async () => content },
   plan: { get: async () => ({ tasks: [task] }) },
   workbench: { state: async () => ({ profile: null }) },
   publish: { listForTask: async () => [record] },
 } });
 render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} onOpenData={onOpenData} />);
 fireEvent.click(await screen.findByRole('button', { name: '发布' }));
 expect(await screen.findByText('作品已经发出')).toBeTruthy();
 const entries = screen.getAllByRole('button', { name: '读取这篇数据' });
 expect(entries).toHaveLength(1);
 fireEvent.click(entries[0]);
 expect(onOpenData).toHaveBeenCalledWith('published-flow');
});

function mediaGuideState(taskId: string, guideStage: 'media' | 'review') {
  return {
    content: { get: async () => ({ id: 'c', channel: 'douyin', format: 'video_script', variants: [{ id: 'v', title: '标题', body: '正文', hashtags: [], mediaKind: 'video' }], usedAssetIds: [] }) },
    plan: { get: async () => ({ tasks: [{ id: taskId, planId: 'plan', contentId: 'c', channel: 'douyin', format: 'video_script', status: 'review', date: '2026-11-09', topic: '主题', goal: '目标' }] }) },
    workbench: { state: async () => ({ profile: null }), guide: async () => ({ profileId: 'p', stage: guideStage, title: '', why: '', question: '', how: '', actions: [] }) },
    publish: { listForTask: async () => [] },
  };
}

it('素材未完成时隐藏审核通过，发布页只提供去准备素材', async () => {
  Object.defineProperty(window, 'gravity', { configurable: true, value: mediaGuideState('media-first', 'media') });
  render(<TaskDetail task={{ id: 'media-first', planId: 'plan', contentId: 'c', channel: 'douyin', format: 'video_script', status: 'review', date: '2026-11-09', topic: '主题', goal: '目标' } as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  expect(await screen.findByText(/先完成视频，再审核文案/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /审核通过/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '发布' }));
  expect(screen.getByText(/先完成视频，再审核文案并准备发布/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '去准备素材' })).toBeTruthy();
});

it('素材完成后恢复审核通过，发布页提供去审核文案', async () => {
  Object.defineProperty(window, 'gravity', { configurable: true, value: mediaGuideState('review-first', 'review') });
  render(<TaskDetail task={{ id: 'review-first', planId: 'plan', contentId: 'c', channel: 'douyin', format: 'video_script', status: 'review', date: '2026-11-09', topic: '主题', goal: '目标' } as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  const approval = await screen.findByRole('button', { name: /审核通过/ });
  expect(approval).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '发布' }));
  fireEvent.click(screen.getByRole('button', { name: '去审核文案' }));
  expect(screen.getByRole('button', { name: '文案' }).getAttribute('aria-current')).toBe('step');
  expect(screen.getByRole('button', { name: /审核通过/ })).toBeTruthy();
});

it('浏览器里没有登录记录时先给登录入口，不把插件发布面板摆出来', async () => {
  const task = { id: 'login-gate', profileId: 'p', planId: 'plan', contentId: 'c-login', channel: 'xiaohongshu', format: 'note', status: 'ready', date: '2026-11-10', topic: '登录准备', goal: '发布' };
  const content = { id: 'c-login', channel: 'xiaohongshu', format: 'note', variants: [{ id: 'v-login', title: '标题', body: '正文', hashtags: [] }], usedAssetIds: [] };
  const open = vi.fn(async () => {});
  Object.defineProperty(window, 'gravity', { configurable: true, value: {
    browserWorkspace: { command: open },
    content: { get: async () => content },
    plan: { get: async () => ({ tasks: [task] }) },
    workbench: { state: async () => ({ profile: null }), guide: async () => ({ profileId: 'p', stage: 'publish', title: '', why: '', question: '', how: '', actions: [] }) },
    publish: { listForTask: async () => [] },
    accounts: { list: async () => [{ id: 'a-login', channel: 'xiaohongshu', displayName: '我的账号', profileUrl: 'https://www.xiaohongshu.com/user/profile/' + 'b'.repeat(24) }] },
    collection: {
      status: async () => ({ state: 'idle', message: '', online: true, publishReady: true, pairCode: 'p'.repeat(48), apiMode: true, authenticated: true }),
      hostStatus: async () => ({ supported: true, hostReady: true, registered: true, allowedIds: [], browsers: [] }),
      loginStatus: async () => ({ known: true, loggedIn: false }),
    },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '发布' }));
  expect(await screen.findByText(/浏览器里还没有登录小红书/)).toBeTruthy();
  expect(screen.queryByTestId('publish-body')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '打开登录页' }));
  expect(open).toHaveBeenCalledWith('p', { kind: 'open', accountId: 'a-login', url: 'https://creator.xiaohongshu.com/publish/publish' });
});

it('连接未就绪时发布阶段先给准备清单，不把插件发布面板摆出来', async () => {
  const task = { id: 'connection-gate', planId: 'plan', contentId: 'c-conn', channel: 'xiaohongshu', format: 'note', status: 'ready', date: '2026-11-10', topic: '连接准备', goal: '发布' };
  const content = { id: 'c-conn', channel: 'xiaohongshu', format: 'note', variants: [{ id: 'v-conn', title: '标题', body: '正文', hashtags: [] }], usedAssetIds: [] };
  Object.defineProperty(window, 'gravity', { configurable: true, value: {
    content: { get: async () => content },
    plan: { get: async () => ({ tasks: [task] }) },
    workbench: { state: async () => ({ profile: null }), guide: async () => ({ profileId: 'p', stage: 'publish', title: '', why: '', question: '', how: '', actions: [] }) },
    publish: { listForTask: async () => [] },
    accounts: { list: async () => [{ id: 'a-conn', channel: 'xiaohongshu', displayName: '我的账号', profileUrl: 'https://www.xiaohongshu.com/user/profile/' + 'b'.repeat(24) }] },
    collection: {
      status: async () => ({ state: 'idle', message: '', online: false, publishReady: false, pairCode: 'p'.repeat(48), apiMode: true, authenticated: true }),
      hostStatus: async () => ({ supported: true, hostReady: true, registered: true, allowedIds: [], browsers: [{ browser: 'chrome', label: 'Chrome', installed: true, registered: true, extensionIds: ['c'.repeat(32)] }] }),
    },
  } });
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '发布' }));
  expect(await screen.findByText('发布前准备')).toBeTruthy();
  expect(screen.queryByTestId('publish-body')).toBeNull();
  expect(screen.getByText(/准备完成后，这里会出现/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '连接并准备发布' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByText('填写配对码')).toBeTruthy();
});

it('在任务详情补素材后沿用首次生成要求，失败仍可重试',async()=>{
  const task={id:'followup',planId:'p',profileId:'a',channel:'xiaohongshu',format:'note',status:'todo',topic:'按反馈重录',goal:'展示报表'};
  const question='能贴一下原始反馈吗？';
  const generate=vi.fn().mockResolvedValueOnce({ok:false,materialQuestion:question}).mockRejectedValueOnce(Error('网络中断'));
  Object.defineProperty(window,'gravity',{configurable:true,value:{content:{generate,get:async()=>null},plan:{get:async()=>({tasks:[task]})},workbench:{state:async()=>({profile:{kind:'product'}})},publish:{listForTask:async()=>[]}}});
  render(<TaskDetail task={task as never} onClose={vi.fn()} onChanged={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button',{name:'生成内容'}));
  fireEvent.change(screen.getByRole('textbox',{name:/还有什么想法/}),{target:{value:'只讲导出'}});
  fireEvent.click(screen.getByRole('button',{name:'生成文案'}));
  fireEvent.change(await screen.findByLabelText(question),{target:{value:'开头太长'}});
  fireEvent.click(screen.getByRole('button',{name:'用这份素材生成'}));
  await screen.findByText('网络中断');
  expect(generate).toHaveBeenLastCalledWith('followup',undefined,expect.stringContaining('只讲导出'),{question,answer:'开头太长'});
  expect((screen.getByLabelText(question) as HTMLTextAreaElement).value).toBe('开头太长');
});
