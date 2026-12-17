// @vitest-environment jsdom
import { selectWorkshopTask } from "../tasks/workshopTaskSelect.testHelpers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { GeneratedContent, PlanTask } from "@gravity/core";
import WorkshopDraft from "./WorkshopDraft";

afterEach(() => { cleanup(); localStorage.clear(); });
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute("open", ""); } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute("open"); } });
});
const task = { id: "task", contentId: "draft", status: "review", channel: "xiaohongshu", topic: "主题", date: "2026-09-30" } as PlanTask;
it.each(["bilibili", "douyin"] as const)("%s 点击渠道后先选择形式，图文选择传入生成流程", async channel => {
  const generate = vi.fn().mockResolvedValue({ ok: true });
  Object.defineProperty(window, "gravity", { configurable: true, writable: true, value: { content: { generate } } });
  const row = { ...task, channel, status: "todo" as const, contentId: undefined, format: "video_script" as const };
  render(<WorkshopDraft tasks={[row]} contents={[]} onSaved={vi.fn().mockResolvedValue(undefined)} onNavigate={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: channel === "bilibili" ? /B站/ : /抖音/ }));
  expect(screen.queryByRole("button", { name: "生成文案" })).toBeNull();
  expect(generate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "图文笔记" }));
  fireEvent.click(screen.getByRole("button", { name: "生成文案" }));
  await waitFor(() => expect(generate).toHaveBeenCalledWith("task", "note"));
});
const content = { id: "draft", taskId: "task", channel: "xiaohongshu", variants: [{ id: "v1", title: "原标题", body: "原正文", hashtags: ["话题"], complianceGuidance: "旧建议" }, { id: "v2", title: "第二版", body: "保留" }], usedAssetIds: ["asset"] } as unknown as GeneratedContent;
it("知乎预览选图后继续编辑正文，图片保留并随草稿保存", async () => {
  const row = { ...task, channel: "zhihu" as const, format: "article" as const };
  const draft = { ...content, channel: "zhihu" as const, variants: [{ id: "v", title: "标题", body: "原文。\n[素材：步骤图]", hashtags: [] }], usedAssetIds: [] };
  const image = { id: "picked", title: "已选步骤图", type: "screenshot", filePath: "/picked.png", tags: [] };
  const update = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    plan: { get: async () => ({ tasks: [row] }) },
    content: { list: async () => [draft], update },
    assets: { list: async () => [], addFile: async () => [image] },
  } });
  render(<WorkshopDraft contents={[draft]} tasks={[row]} onSaved={vi.fn().mockResolvedValue(undefined)} onNavigate={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /素材：步骤图/ }));
  fireEvent.click(await screen.findByRole("button", { name: "从电脑导入" }));
  expect(await screen.findByRole("img", { name: "已选步骤图" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("作品正文"), { target: { value: "修改后的文案。\n[素材：步骤图]" } });
  expect(screen.getByRole("img", { name: "已选步骤图" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(update).toHaveBeenCalledOnce());
  expect(update.mock.calls[0][1].variants[0].materialImages).toEqual({ body: "修改后的文案。\n[素材：步骤图]", assetIds: ["picked"] });
});
function setup(freshTask = task) {
  const update = vi.fn().mockResolvedValue(undefined);
  (window as unknown as { gravity: unknown }).gravity = { plan: { get: vi.fn().mockResolvedValue({ tasks: [freshTask] }) }, content: { update, list: vi.fn().mockResolvedValue([content]) }, assets: { list: vi.fn().mockResolvedValue([]) } };
  const onSaved = vi.fn().mockResolvedValue(undefined);
  render(<WorkshopDraft contents={[content]} tasks={[task]} onSaved={onSaved} onNavigate={vi.fn()} />);
  return { update, onSaved };
}

it("小标题先输入再确认，在光标处插入并恢复编辑焦点，取消不改正文", () => {
  setup();
  const editor = screen.getByLabelText("作品正文") as HTMLTextAreaElement;
  editor.focus(); editor.setSelectionRange(1, 1); fireEvent.select(editor);
  fireEvent.click(screen.getByRole("button", { name: "插入小标题" }));
  expect(screen.getByRole("dialog", { name: "插入小标题" })).toBeVisible();
  expect(screen.getByRole("button", { name: "插入标题" })).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox", { name: "小标题内容" }), { target: { value: "部署检查" } });
  fireEvent.click(screen.getByRole("button", { name: "插入标题" }));
  expect(editor).toHaveValue("原\n## 部署检查\n正文");
  expect(editor).toHaveFocus();
  expect(editor.selectionStart).toBe("原\n## 部署检查\n".length);
  expect(screen.getByRole("status")).toHaveTextContent("已插入小标题：部署检查");
  fireEvent.click(screen.getByRole("button", { name: "插入小标题" }));
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(editor).toHaveValue("原\n## 部署检查\n正文");
});

it("连续点击列表依次插入 1、2、3，已有内容之后继续编号", () => {
  setup();
  const editor = screen.getByLabelText("作品正文") as HTMLTextAreaElement;
  const list = screen.getByRole("button", { name: "插入有序列表项" });
  fireEvent.click(list); fireEvent.click(list); fireEvent.click(list);
  expect(editor).toHaveValue("原正文\n1. \n2. \n3. ");
  expect(editor).toHaveFocus();
  expect(screen.getByRole("status")).toHaveTextContent("已插入第 3 项列表");
  fireEvent.change(editor, { target: { value: "原正文\n1. 准备\n2. 检查\n3. 发布", selectionStart: 22, selectionEnd: 22 } });
  editor.setSelectionRange(editor.value.length, editor.value.length); fireEvent.select(editor);
  fireEvent.click(list);
  expect(editor.value.endsWith("\n4. ")).toBe(true);
});

it("只读内容不允许插入小标题或列表", () => {
  render(<WorkshopDraft contents={[content]} tasks={[{ ...task, status: "ready" }]} onSaved={vi.fn()} onNavigate={vi.fn()} />);
  expect(screen.getByRole("button", { name: "插入小标题" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "插入有序列表项" })).toBeDisabled();
});

it("保存当前草稿并保留其他版本和关联素材", async () => {
  const { update, onSaved } = setup();
  fireEvent.change(screen.getByLabelText("作品标题"), { target: { value: "新标题" } });
  fireEvent.change(screen.getByLabelText("作品正文"), { target: { value: "新正文" } });
  fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(update).toHaveBeenCalledWith("draft", { variants: [{ id: "v1", title: "新标题", body: "新正文", hashtags: ["话题"] }, content.variants[1]], usedAssetIds: ["asset"] }));
  expect(onSaved).toHaveBeenCalledOnce();
});

it("内容已重新生成时拒绝覆盖旧稿", async () => {
  const { update } = setup({ ...task, contentId: "new-draft" });
  fireEvent.click(screen.getByRole("button", { name: "保存草稿" }));
  expect(await screen.findByText(/这条内容的状态已变化，请刷新后再编辑。/)).toBeInTheDocument();
  expect(update).not.toHaveBeenCalled();
});

it("已发布内容只读查看，不能保存或插入格式", () => {
  render(<WorkshopDraft contents={[content]} tasks={[{ ...task, status: "published" }]} onSaved={vi.fn()} onNavigate={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "保存草稿" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("作品正文")).toHaveAttribute("readonly");
  expect(screen.getByRole("combobox", { name: "选择创作任务" })).toBeInTheDocument();
});

it("文案重新打开恢复上次任务，而不是内容列表第一项", async () => {
  const secondTask={...task,id:"second",contentId:"second-content",topic:"第二条任务"};
  const secondContent={...content,id:"second-content",taskId:"second",variants:[{id:"second-variant",title:"第二条草稿",body:"正文",hashtags:[]}]};
  const props={contents:[content,secondContent],tasks:[task,secondTask],onSaved:vi.fn(),onNavigate:vi.fn()};
  const view=render(<WorkshopDraft {...props} />);
  selectWorkshopTask("选择创作任务", "second");
  await waitFor(()=>expect(screen.getByLabelText("作品标题")).toHaveValue("第二条草稿"));
  view.unmount();
  render(<WorkshopDraft {...props} />);
  expect(screen.getByLabelText("选择创作任务")).toHaveAttribute("value", "second");
  expect(screen.getByLabelText("作品标题")).toHaveValue("第二条草稿");
});

it("每个任务分别恢复内容方案，重新打开也保留最后方案", async () => {
  const props={contents:[content],tasks:[task],onSaved:vi.fn(),onNavigate:vi.fn()};
  const view=render(<WorkshopDraft {...props}/>);
  fireEvent.change(screen.getByLabelText("选择内容方案"), {target:{value:"1"}});
  await waitFor(()=>expect(screen.getByLabelText("作品标题")).toHaveValue("第二版"));
  view.unmount(); render(<WorkshopDraft {...props}/>);
  expect(screen.getByLabelText("作品标题")).toHaveValue("第二版");
});

 it("全部状态均可选择，未生成可生成、发布后只读、跳过可恢复", async () => {
  const states = ["todo", "generating", "review", "ready", "published", "skipped"] as const;
  const tasks = states.map(status => ({ ...task, id: status, status, contentId: status === "todo" || status === "generating" ? undefined : status + "-content" }));
  const contents = tasks.filter(row => row.contentId).map(row => ({ ...content, id: row.contentId!, taskId: row.id }));
  const generate = vi.fn().mockResolvedValue({ok:true,contentId:"new"});
  const updateTaskStatus = vi.fn().mockResolvedValue(undefined);
  Object.assign(window, { gravity: { plan: {get:vi.fn().mockResolvedValue({tasks}),updateTaskStatus}, content: {generate}, assets:{list:vi.fn().mockResolvedValue([])} } });
  render(<WorkshopDraft tasks={tasks} contents={contents} onSaved={vi.fn().mockResolvedValue(undefined)} onNavigate={vi.fn()}/>);
  fireEvent.click(screen.getByRole("button",{name:"生成文案"}));
  await waitFor(()=>expect(generate).toHaveBeenCalledWith("todo", undefined));
  await waitFor(()=>expect(screen.getByRole("combobox",{name:"选择创作任务"})).not.toBeDisabled());
  for (const status of states) {
    selectWorkshopTask("选择创作任务", status);
    expect(screen.getByRole("combobox",{name:"选择创作任务"})).toHaveAttribute("value",status);
    if(status === "published" || status === "skipped") {
      expect(screen.getByLabelText("作品标题")).toHaveAttribute("readonly");
      expect(screen.queryByRole("button",{name:"保存草稿"})).not.toBeInTheDocument();
    }
  }
  fireEvent.click(screen.getByRole("button",{name:"恢复任务"}));
  await waitFor(()=>expect(updateTaskStatus).toHaveBeenCalledWith("skipped","todo"));
 });


it('独立文案和脚本同时保留时，各自记住作品，不互相改写当前选择',()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{}});
 const first={...task,id:'copy',contentId:undefined,planId:'creation:p',status:'todo' as const,format:'article' as const};
 const second={...first,id:'script',format:'video_script' as const};
 render(<><WorkshopDraft independent memoryKey="copy" tasks={[first]} contents={[]} onSaved={async()=>{}} onNavigate={()=>{}}/><WorkshopDraft independent memoryKey="script" tasks={[second]} contents={[]} onSaved={async()=>{}} onNavigate={()=>{}}/></>);
 expect(localStorage.getItem('gravity:workshop:task:draft:copy')).toBe('copy');
 expect(localStorage.getItem('gravity:workshop:task:draft:script')).toBe('script');
 expect(screen.getByRole('button',{name:'生成视频脚本'})).toBeDisabled();
 expect(screen.getByRole('button',{name:'生成文案'})).toBeDisabled();
 const inputs=screen.getAllByLabelText('你打算做什么？');fireEvent.change(inputs[0],{target:{value:'写一篇春日散步记录'}});expect(screen.getByRole('button',{name:'生成文案'})).toBeEnabled();expect(screen.getByRole('button',{name:'生成视频脚本'})).toBeDisabled();
});
it('独立文案保存检查作品范围，不要求存在发布计划',async()=>{
 const row={...task,planId:'creation:p',channel:'zhihu' as const,format:'article' as const};
 const draft={...content,channel:'zhihu' as const,format:'article' as const};const update=vi.fn(async()=>undefined),get=vi.fn(async()=>null);
 Object.defineProperty(window,'gravity',{configurable:true,value:{creations:{tasks:async()=>[row]},plan:{get},content:{list:async()=>[draft],update},assets:{list:async()=>[]}}});
 render(<WorkshopDraft independent memoryKey="saved" tasks={[row]} contents={[draft]} onSaved={async()=>{}} onNavigate={()=>{}}/>);
 fireEvent.change(screen.getByLabelText('作品正文'),{target:{value:'独立编辑后的文案'}});fireEvent.click(screen.getByRole('button',{name:'保存草稿'}));
 await waitFor(()=>expect(update).toHaveBeenCalled());expect(get).not.toHaveBeenCalled();
});

it.each(['先展示导出的结果',''])('首次写稿按需追问，补充或跳过后继续同一任务',async answer=>{
  const question='能贴出让你重录演示的那条反馈吗？';
  const generate=vi.fn().mockResolvedValueOnce({ok:false,materialQuestion:question}).mockResolvedValueOnce({ok:true});
  const onSaved=vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window,'gravity',{configurable:true,value:{content:{generate}}});
  const row={...task,id:'material',channel:'douyin' as const,format:'video_script' as const,status:'todo' as const,contentId:undefined};
  render(<WorkshopDraft tasks={[row]} contents={[]} onSaved={onSaved} onNavigate={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:/抖音/}));
  fireEvent.click(screen.getByRole('button',{name:'图文笔记'}));
  fireEvent.click(screen.getByRole('button',{name:'生成文案'}));
  const input=await screen.findByLabelText(question);
  expect(onSaved).not.toHaveBeenCalled();
  if(answer)fireEvent.change(input,{target:{value:answer}});
  fireEvent.click(screen.getByRole('button',{name:answer?'用这份素材生成':'跳过，按已有资料生成'}));
  await waitFor(()=>expect(onSaved).toHaveBeenCalledTimes(1));
  expect(generate).toHaveBeenLastCalledWith('material','note',undefined,{question,answer});
});
