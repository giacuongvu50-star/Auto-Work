import "@testing-library/jest-dom/vitest";
// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ZhihuArticle, { type ZhihuImages } from "./ZhihuArticle";

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.setAttribute("open", ""); }) });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.removeAttribute("open"); }) });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const first = { id: "one", type: "image", title: "步骤图", filePath: "/one.png" };
const second = { id: "two", type: "image", title: "结果图", filePath: "/two.png" };

function setup(addFile = vi.fn().mockResolvedValueOnce([first]).mockResolvedValueOnce([first, second])) {
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    assets: { list: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValue([first]), addFile },
  } });
  function Harness() {
    const [images, setImages] = useState<ZhihuImages>([]);
    return <><ZhihuArticle body={"## 方法\n\n正文。\n[素材：步骤]\n\n结果。\n[素材:结果]"} images={images} onChange={setImages} />
      <output>{images.map(asset => asset?.filePath ?? "").join(",")}</output></>;
  }
  render(<Harness />);
  return addFile;
}

it("每个素材链接可以从电脑单选图片，分别绑定对应位置", async () => {
  const addFile = setup();
  expect(screen.getByTestId("zhihu-article").textContent).not.toContain("##");
  fireEvent.click(screen.getByRole("button", { name: /素材：步骤/ }));
  fireEvent.click(await screen.findByRole("button", { name: "从电脑导入" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("/one.png"));
  fireEvent.click(screen.getByRole("button", { name: /素材：结果/ }));
  fireEvent.click(await screen.findByRole("button", { name: "从电脑导入" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("/one.png,/two.png"));
  expect(addFile).toHaveBeenCalledTimes(2);
  expect(addFile).toHaveBeenCalledWith({ single: true });
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("取消文件选择保留原图片", async () => {
  const addFile = vi.fn().mockResolvedValueOnce([first]).mockResolvedValueOnce([first]);
  setup(addFile);
  fireEvent.click(screen.getByRole("button", { name: /素材：步骤/ }));
  fireEvent.click(await screen.findByRole("button", { name: "从电脑导入" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("/one.png"));
  fireEvent.click(screen.getByRole("button", { name: /素材：步骤/ }));
  fireEvent.click(await screen.findByRole("button", { name: "从电脑导入" }));
  await waitFor(() => expect(addFile).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("status").textContent).toBe("/one.png");
});

it("文件导入失败显示错误并允许重试", async () => {
  setup(vi.fn(async () => { throw new Error("文件读取失败"); }));
  fireEvent.click(screen.getByRole("button", { name: /素材：步骤/ }));
  fireEvent.click(await screen.findByRole("button", { name: "从电脑导入" }));
  expect((await screen.findByRole("alert")).textContent).toContain("文件读取失败");
  expect((screen.getByRole("button", { name: /素材：步骤/ }) as HTMLButtonElement).disabled).toBe(false);
});

it("相邻素材标记显示为两个可分别点击的选图按钮", () => {
  Object.defineProperty(window, "gravity", { configurable: true, value: { assets: { list: async () => [] } } });
  render(<ZhihuArticle body="[素材:图一][素材:图二]" images={[]} onChange={vi.fn()} />);
  expect(screen.getByRole("button", { name: /素材：图一/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /素材：图二/ })).toBeTruthy();
  expect(screen.getByTestId("zhihu-article").textContent).toContain("图一] 点此选图　[素材：图二");
});

it("一个素材标记中的两张文件名显示为两个选图按钮", () => {
  render(<ZhihuArticle body="对比\n[素材:修前.jpg、修完.JPG]" images={[]} onChange={vi.fn()} />);
  expect(screen.getByRole("button", { name: /素材：修前.jpg/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /素材：修完.JPG/ })).toBeTruthy();
});

it("素材库支持搜索并复用生成图片和截图，排除视频、删除和占位素材", async () => {
  const addFile = setup();
  Object.assign(window.gravity.assets, { list: vi.fn().mockResolvedValue([
    { ...first, tags: ["generated"] }, { ...second, type: "screenshot" },
    { ...first, id: "video", title: "视频", type: "video" },
    { ...first, id: "deleted", title: "已删除图", deletedAt: 1 },
    { ...first, id: "placeholder", title: "占位图", tags: ["placeholder"] },
  ]) });
  fireEvent.click(screen.getByRole("button", { name: /素材：步骤/ }));
  expect(await screen.findByRole("button", { name: "使用图片：步骤图" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "使用图片：视频" })).toBeNull();
  expect(screen.queryByRole("button", { name: "使用图片：已删除图" })).toBeNull();
  expect(screen.queryByRole("button", { name: "使用图片：占位图" })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "搜索素材库图片" }), { target: { value: "步骤" } });
  expect(screen.queryByRole("button", { name: "使用图片：结果图" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "使用图片：步骤图" }));
  fireEvent.click(screen.getByRole("button", { name: /素材：结果/ }));
  fireEvent.click(await screen.findByRole("button", { name: "使用图片：结果图" }));
  expect(screen.getByRole("status").textContent).toBe("/one.png,/two.png");
  expect(addFile).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /素材：步骤/ }));
  fireEvent.click(screen.getByRole("button", { name: "关闭选图" }));
  expect(screen.getByRole("status").textContent).toBe("/one.png,/two.png");
});

it("素材库读取失败可以重试，取消弹窗不会改变已选图片", async () => {
  setup();
  Object.assign(window.gravity.assets, { list: vi.fn().mockRejectedValueOnce(new Error("素材库暂不可用")).mockResolvedValue([first]) });
  fireEvent.click(screen.getByRole("button", { name: /素材：步骤/ }));
  await screen.findByText("素材库暂不可用");
  fireEvent.click(screen.getByRole("button", { name: "重新读取素材库" }));
  fireEvent.click(await screen.findByRole("button", { name: "使用图片：步骤图" }));
  fireEvent.click(screen.getByRole("button", { name: /素材：步骤/ }));
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { bubbles: false, cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("/one.png");
});

it("重开选图标记当前图片与其他位置已用图片，替换和移除后同步",async()=>{
 Object.defineProperty(window,"gravity",{configurable:true,value:{assets:{list:async()=>[first,second]}}});
 function Harness(){const [images,setImages]=useState<ZhihuImages>([first as never]);return <><ZhihuArticle body="[素材:步骤]\n[素材:结果]" images={images} onChange={setImages}/><button onClick={()=>setImages([])}>清空测试选择</button></>}
 render(<Harness/>);
 fireEvent.click(screen.getByRole("button",{name:/素材：步骤/}));
 expect(await screen.findByTestId("image-used-one")).toHaveTextContent("当前已选");
 expect(screen.getByRole("button",{name:"使用图片：步骤图"})).toHaveAttribute("aria-pressed","true");
 fireEvent.click(screen.getByRole("button",{name:"使用图片：结果图"}));
 fireEvent.click(screen.getByRole("button",{name:/素材：结果/}));
 expect(await screen.findByTestId("image-used-two")).toHaveTextContent("第 1 处 · 步骤");
 expect(screen.queryByTestId("image-used-one")).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"关闭选图"}));fireEvent.click(screen.getByRole("button",{name:"清空测试选择"}));
 fireEvent.click(screen.getByRole("button",{name:/素材：步骤/}));
 await screen.findByRole("button",{name:"使用图片：步骤图"});expect(screen.queryByTestId("image-used-two")).toBeNull();
});
