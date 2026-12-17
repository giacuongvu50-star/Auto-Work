// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { GeneratedContent } from "@gravity/core";
import CopyEditor from "./CopyEditor";

const variant = { id: "v1", title: "最好", body: "正文", hashtags: [] };
const second = { id: "v2", title: "另一方案", body: "不应修改", hashtags: [] };
const content = { id: "c", channel: "xiaohongshu", variants: [variant, second], usedAssetIds: ["image"] } as unknown as GeneratedContent;
let update: ReturnType<typeof vi.fn>, plan: ReturnType<typeof vi.fn>;
beforeEach(() => {
  update = vi.fn(async () => ({})); plan = vi.fn(async () => ({ tasks: [{ id: "t", contentId: "c" }] }));
  Object.defineProperty(window, "gravity", { configurable: true, value: { plan: { get: plan }, content: { get: async () => content, update } } });
});
afterEach(cleanup);
it("知乎改文案时将临时选图随正文保存，保留素材位置而非清空图片", async () => {
  const original = { ...variant, body: "原来的说明。\n[素材：步骤图]" };
  const latest = { ...content, channel: "zhihu", variants: [original, second] } as GeneratedContent;
  const saved = vi.fn();
  window.gravity.content.get = async () => latest;
  render(<CopyEditor taskId="t" content={latest} variant={original} articleImages={[{ id: "picked", title: "已选图片", type: "screenshot", filePath: "/picked.png" } as never]} onSaved={saved} onCancel={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("正文"), { target: { value: "更新后的说明。\n[素材：步骤图]" } });
  fireEvent.click(screen.getByText("保存并检查合规"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  const edited = update.mock.calls[0][1].variants[0];
  expect(edited.materialImages).toEqual({ body: edited.body, assetIds: ["picked"] });
  expect(saved.mock.calls[0][0].variants[0].materialImages).toEqual(edited.materialImages);
  expect(update.mock.calls[0][1].variants[1]).toEqual(second);
});

it("知乎已保存的图片随素材位置重排，删除的素材不串到新位置", async () => {
  const original = { ...variant, body: "[素材：A]\n[素材：B]", materialImages: { body: "[素材：A]\n[素材：B]", assetIds: ["a", "b"] } };
  const latest = { ...content, channel: "zhihu", variants: [original] } as GeneratedContent;
  window.gravity.content.get = async () => latest;
  const saved = vi.fn();
  render(<CopyEditor taskId="t" content={latest} variant={original} onSaved={saved} onCancel={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("正文"), { target: { value: "[素材：B]\n[素材：C]" } });
  fireEvent.click(screen.getByText("保存并检查合规"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  const edited = update.mock.calls[0][1].variants[0];
  expect(edited.materialImages).toEqual({ body: edited.body, assetIds: ["b", null] });
});
function setup() {
  const saved = vi.fn(), cancel = vi.fn();
  render(<CopyEditor taskId="t" content={content} variant={variant} onSaved={saved} onCancel={cancel} />);
  return { saved, cancel };
}
it("保存修改后的当前方案，保留其他方案及素材，并重查合规", async () => {
  const { saved } = setup();
  fireEvent.change(screen.getByLabelText("标题"), { target: { value: "使用体验" } });
  fireEvent.change(screen.getByLabelText("正文"), { target: { value: "修改后的正文" } });
  fireEvent.click(screen.getByText("保存并检查合规"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(update).toHaveBeenCalledWith("c", { variants: [{ ...variant, title: "使用体验", body: "修改后的正文" }, second] });
  expect(saved.mock.calls[0][0]).toMatchObject({ usedAssetIds: ["image"], compliance: { passed: true } });
});
it("仅命中关键词但缺少 AI 结论时显示待复核，不认定违规", async () => {
  const { saved } = setup();
  fireEvent.click(screen.getByText("保存并检查合规"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(saved.mock.calls[0][0].compliance).toMatchObject({ passed: true, pending: true });
});
it("编辑后清除旧文案的 AI 说明", async () => {
  const stale = { ...variant, complianceGuidance: { signature: "old", findings: [] } };
  const latest = { ...content, variants: [stale, second] };
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    plan: { get: plan }, content: { get: async () => latest, update },
  } });
  const saved = vi.fn();
  render(<CopyEditor taskId="t" content={latest} variant={stale} onSaved={saved} onCancel={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("正文"), { target: { value: "更新后的正文" } });
  fireEvent.click(screen.getByText("保存并检查合规"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(update.mock.calls[0][1].variants[0]).not.toHaveProperty("complianceGuidance");
});
it("保存失败保留草稿", async () => {
  update.mockRejectedValue(new Error("服务端连接失败")); setup();
  fireEvent.change(screen.getByLabelText("正文"), { target: { value: "保留这段草稿" } });
  fireEvent.click(screen.getByText("保存并检查合规"));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "服务端连接失败");
  expect((screen.getByLabelText("正文") as HTMLTextAreaElement).value).toBe("保留这段草稿");
});
it("重新生成后拒绝保存旧内容", async () => {
  plan.mockResolvedValue({ tasks: [{ id: "t", contentId: "new" }] }); setup();
  fireEvent.click(screen.getByText("保存并检查合规"));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "任务内容已重新生成或档案已切换，请重新打开任务后修改");
  expect(update).not.toHaveBeenCalled();
});
it("取消修改不写入", () => {
  const { cancel } = setup(); fireEvent.click(screen.getByText("取消修改"));
  expect(cancel).toHaveBeenCalledOnce(); expect(update).not.toHaveBeenCalled();
});
it('历史文案只进入编辑，确认保存后才提交；并继续校验当前版本是否被改动',async()=>{
 const saved=vi.fn();render(<CopyEditor taskId="t" content={content} variant={variant} initialDraft={{title:'历史标题',body:'历史正文',hashtags:['旧话题']}} onSaved={saved} onCancel={vi.fn()}/>);
 expect((screen.getByLabelText('正文') as HTMLTextAreaElement).value).toBe('历史正文');expect(update).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('保存并检查合规'));
 await waitFor(()=>expect(update).toHaveBeenCalledOnce());expect(update.mock.calls[0][1].variants[0]).toMatchObject({id:'v1',title:'历史标题',body:'历史正文',hashtags:['旧话题']});
});
it('优化稿的封面与画面可预览并保存，旧促销信息不会被合并回来',async()=>{
 const old={...variant,coverIdea:'49元/月',mediaPlan:['体验版免费30天']};
 const latest={...content,variants:[old,second]};
 window.gravity.content.get=async()=>latest;
 const saved=vi.fn();
 render(<CopyEditor taskId="t" content={latest} variant={old} initialDraft={{title:'功能介绍',body:'计划书转PPT',hashtags:[],coverIdea:'产出预览',mediaPlan:['上传计划书','查看PPT']}} onSaved={saved} onCancel={vi.fn()}/>);
 expect((screen.getByLabelText('封面建议') as HTMLTextAreaElement).value).toBe('产出预览');
 expect((screen.getByLabelText('画面 2') as HTMLTextAreaElement).value).toBe('查看PPT');
 fireEvent.click(screen.getByText('保存并检查合规'));
 await waitFor(()=>expect(saved).toHaveBeenCalledOnce());
 expect(update.mock.calls[0][1].variants[0]).toMatchObject({coverIdea:'产出预览',mediaPlan:['上传计划书','查看PPT']});
 expect(update.mock.calls[0][1].variants[1]).toEqual(second);
});
