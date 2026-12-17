// @vitest-environment jsdom
import { selectWorkshopTask } from "../../workspace/tasks/workshopTaskSelect.testHelpers";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { PresenterPanel as ExplainerPanel } from "./ExplainerPanel";
vi.mock("../../generation/OpenInPlayer", () => ({ default: () => <div>打开成片</div> }));
afterEach(() => { cleanup(); localStorage.clear(); });
it("已有脚本先生成人物试片，确认后才生成完整视频", async () => {
  const explain = vi.fn().mockResolvedValue({ ok: true, filePath: "/tmp/video.mp4", durationSec: 9, previewToken: "p" });
  const onGenerated = vi.fn();
  Object.defineProperty(window, "gravity", { configurable: true, value: { video: { explain, onExplainProgress: () => () => {} }, content: { get: vi.fn() } } });
  render(<ExplainerPanel tasks={[{ id: "t", channel: "bilibili", status: "ready", contentId: "c", format: "video_script", topic: "部署" } as never]} sourceVariant={{ id: "v", title: "部署检查", body: "上线前备份旧版本，再核对环境变量。", hashtags: [] }} onClose={vi.fn()} onGenerated={onGenerated} />);
  await waitFor(() => expect(screen.getByLabelText("讲解文案")).toHaveValue("上线前备份旧版本，再核对环境变量。"));
  expect(screen.queryByLabelText("Prompt")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "生成人物口播试片" }));
  await waitFor(() => expect(explain).toHaveBeenCalledWith({ taskId: "t", script: "上线前备份旧版本，再核对环境变量。", title: "部署检查", targetSeconds: 120, voice: "male", presenter: { quality: "standard", kind: "generic", portraitId: undefined, cutawayIds: [], preview: true }, previewToken: undefined }));
  expect(await screen.findByText(/视频已生成 · 9 秒/)).toBeInTheDocument();
  const full = screen.getByRole("button", { name: "生成完整人物视频" });
  expect(full).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(full).toBeEnabled();
  fireEvent.click(full);
  await waitFor(() => expect(explain).toHaveBeenLastCalledWith(expect.objectContaining({ previewToken: "p", presenter: expect.objectContaining({ preview: false }) })));
  fireEvent.change(screen.getByLabelText("生成质量"), { target: { value: "ultra" } });
  expect(localStorage.getItem("gravity:workshop:presenter-quality:t")).toBe("ultra");
  expect(full).toBeDisabled();
  expect(onGenerated).toHaveBeenCalledWith({ filePath: "/tmp/video.mp4", mimeType: "video/mp4" });
});

it("选择自己的肖像时必须先提供照片，切换到通用主持人可直接试片", async () => {
  Object.defineProperty(window, "gravity", { configurable: true, value: { video: { onExplainProgress: () => () => {}, pickPresenterMedia: vi.fn().mockResolvedValue({ ok: true, files: [{ id: "photo", name: "me.png" }] }) }, content: { get: vi.fn() } } });
  render(<ExplainerPanel tasks={[{ id: "t", channel: "bilibili", status: "ready", format: "video_script", topic: "部署" } as never]} sourceVariant={{ id: "v", title: "部署", body: "上线前先备份旧版本。", hashtags: [] }} onClose={vi.fn()} />);
  await screen.findByDisplayValue("上线前先备份旧版本。");
  fireEvent.change(screen.getByLabelText("出镜人物"), { target: { value: "self" } });
  expect(screen.getByRole("button", { name: "生成人物口播试片" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "选择肖像照片" }));
  await screen.findByText(/me.png/);
  expect(screen.getByRole("button", { name: "生成人物口播试片" })).toBeEnabled();
});


it("视频来源仅选择视频脚本；失效的选择回落并载入对应脚本", async () => {
  const get = vi.fn(async (id: string) => ({ variants: [{id, title:id, body:`脚本-${id}`, hashtags:[]}] }));
  Object.defineProperty(window, "gravity", {configurable:true,value:{video:{onExplainProgress:()=>()=>{}},content:{get}}});
  const tasks = [
    {id:"image",channel:"xiaohongshu",format:"note",status:"review",topic:"图文任务",contentId:"ci"},
    {id:"article",channel:"zhihu",format:"article",status:"review",topic:"长文任务",contentId:"ca"},
    {id:"one",channel:"bilibili",format:"video_script",status:"review",topic:"B站脚本",contentId:"c1"},
    {id:"two",channel:"douyin",format:"video_script",status:"todo",topic:"抖音脚本",contentId:"c2"},
  ];
  localStorage.setItem("gravity:workshop:task:video","image");
  const {rerender}=render(<ExplainerPanel tasks={tasks as never} onClose={vi.fn()} />);
  await waitFor(()=>expect(screen.getByLabelText("讲解文案")).toHaveValue("脚本-c1"));
  expect(screen.getByRole("combobox",{name:"来源任务"})).toHaveAttribute("value", "one");
  fireEvent.click(screen.getByRole("combobox",{name:"来源任务"}));
  expect(screen.queryByRole("option",{name:/图文任务|长文任务/})).not.toBeInTheDocument();
  expect(within(screen.getByRole("listbox")).getAllByRole("option")).toHaveLength(2);
  fireEvent.keyDown(screen.getByRole("combobox",{name:"来源任务"}),{key:"Escape"});
  selectWorkshopTask("来源任务", "two");
  await waitFor(()=>expect(screen.getByLabelText("讲解文案")).toHaveValue("脚本-c2"));
  rerender(<ExplainerPanel tasks={tasks.filter(task=>task.id!=="two") as never} onClose={vi.fn()} />);
  await waitFor(()=>expect(screen.getByLabelText("讲解文案")).toHaveValue("脚本-c1"));
  expect(screen.getByRole("combobox",{name:"来源任务"})).toHaveAttribute("value", "one");
  rerender(<ExplainerPanel tasks={[] as never} onClose={vi.fn()} />);
  expect(screen.getByRole("combobox",{name:"来源任务"})).toHaveAttribute("value", "");
  await waitFor(()=>expect(screen.getByLabelText("讲解文案")).toHaveValue(""));
  expect(screen.getByRole("button",{name:"生成人物口播试片"})).toBeDisabled();
});

it("人物视频重新打开后恢复上次任务并读取对应脚本", async () => {
  const tasks = ["one", "two"].map(id => ({id,channel:"bilibili",format:"video_script",status:"review",topic:id,contentId:`c-${id}`}));
  const get = vi.fn(async (id: string) => ({variants:[{id,title:id,body:`脚本-${id}`,hashtags:[]}]}));
  Object.defineProperty(window,"gravity",{configurable:true,value:{video:{onExplainProgress:()=>()=>{}},content:{get}}});
  const view=render(<ExplainerPanel tasks={tasks as never} onClose={vi.fn()} />);
  selectWorkshopTask("来源任务", "two");
  await waitFor(()=>expect(screen.getByLabelText("讲解文案")).toHaveValue("脚本-c-two"));
  view.unmount();
  render(<ExplainerPanel tasks={tasks as never} onClose={vi.fn()} />);
  expect(screen.getByLabelText("来源任务")).toHaveAttribute("value", "two");
  await waitFor(()=>expect(screen.getByLabelText("讲解文案")).toHaveValue("脚本-c-two"));
});

it("视频任务提供全部渠道与已发布任务查看，限制再次生成",async()=>{
 const onNavigate=vi.fn();Object.defineProperty(window,"gravity",{configurable:true,value:{video:{onExplainProgress:()=>()=>{}},content:{get:async()=>({variants:[{title:"知乎正文",body:"可以用于讲解的原始文案"}]})}}});
 render(<ExplainerPanel tasks={[{id:"x",channel:"bilibili",format:"video_script",status:"review",topic:"视频任务"},{id:"z",channel:"zhihu",status:"published",format:"video_script",topic:"知乎视频",contentId:"c"}] as never} onNavigate={onNavigate} onClose={vi.fn()}/>);
 fireEvent.click(screen.getByRole("button",{name:/知乎/}));
 expect(screen.getByRole("combobox",{name:"来源任务"})).toHaveAttribute("value","z");
 await screen.findByDisplayValue("可以用于讲解的原始文案");expect(screen.getByLabelText("讲解文案")).toBeDisabled();
 expect(screen.getByRole("button",{name:"生成人物口播试片"})).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:/新建创作任务/}));expect(onNavigate).toHaveBeenCalledWith("calendar");
 fireEvent.click(screen.getByRole("button",{name:/全部渠道/}));expect(screen.getByRole("combobox",{name:"来源任务"})).toHaveAttribute("value","x");
});
it('重开恢复后台试片时仍需人工观看确认，试片不会作为完整成片交接',async()=>{
 const source={id:'v',title:'部署检查',body:'先检查环境变量。',hashtags:[]};
 Object.defineProperty(window,'gravity',{configurable:true,value:{video:{onExplainProgress:()=>()=>{}},mediaJobs:{list:async()=>[{id:'j',taskId:'t',variantId:'v',kind:'explain',state:'succeeded',updatedAt:1,pages:[{index:0,state:'succeeded',input:{script:source.body,title:source.title,voice:'male',presenter:{kind:'generic',preview:true,cutawayIds:[]}},result:{ok:true,filePath:'/trial.mp4',previewToken:'ticket',durationSec:8}}]}],onChanged:()=>()=>{}}}});
 render(<ExplainerPanel tasks={[{id:'t',channel:'bilibili',status:'ready',format:'video_script',topic:'部署'} as never]} sourceVariant={source} onClose={vi.fn()} onUseMedia={vi.fn()}/>);
 await screen.findByText(/视频已生成 · 8 秒/);
 expect(screen.queryByRole('button',{name:'使用成片准备发布'})).toBeNull();
 expect(screen.getByRole('button',{name:'生成完整人物视频'})).toBeDisabled();
 fireEvent.click(screen.getByRole('checkbox'));expect(screen.getByRole('button',{name:'生成完整人物视频'})).toBeEnabled();
 fireEvent.change(screen.getByLabelText('出镜人物'),{target:{value:'self'}});
 expect(screen.getByRole('button',{name:'生成完整人物视频'})).toBeDisabled();
});
