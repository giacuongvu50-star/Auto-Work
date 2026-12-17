// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import GeneratedImagePreview from "./GeneratedImagePreview";

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype,"showModal",{configurable:true,value:function(this:HTMLDialogElement){this.setAttribute("open","")}});
  Object.defineProperty(HTMLDialogElement.prototype,"close",{configurable:true,value:function(this:HTMLDialogElement){this.removeAttribute("open")}});
});
afterEach(cleanup);
it("点击生成图片打开预览，可放大、缩小及适应窗口，关闭后再次打开", () => {
  render(<GeneratedImagePreview filePath="/tmp/a b.png" title="小程序费用" />);
  fireEvent.click(screen.getByRole("button",{name:"放大查看生成图片"}));
  let dialog=screen.getByRole("dialog",{name:"图片预览：小程序费用"});
  expect(dialog).toHaveAttribute("open");
  const image=within(dialog).getByTestId("studio-preview-image");
  expect(image).toHaveAttribute("src","file:///tmp/a%20b.png");
  fireEvent.click(within(dialog).getByRole("button",{name:"放大图片"}));
  expect(image.parentElement).toHaveStyle({transform:"translate(0px, 0px) scale(1.5)"});
  fireEvent.click(within(dialog).getByRole("button",{name:"适应窗口"}));
  expect(image.style.width).toBe("");
  expect(within(dialog).getByRole("button",{name:"缩小图片"})).toBeDisabled();
  fireEvent.click(within(dialog).getByRole("button",{name:"关闭图片预览"}));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"放大查看生成图片"}));
  dialog=screen.getByRole("dialog",{name:"图片预览：小程序费用"});
  fireEvent(dialog,new Event("cancel",{bubbles:true}));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
it("点图像本身保持打开，点遮罩关闭", () => {
  render(<GeneratedImagePreview filePath="/tmp/image.png" title="预览" />);
  fireEvent.click(screen.getByRole("button",{name:"放大查看生成图片"}));
  fireEvent.click(screen.getByTestId("studio-preview-image"));
  const dialog=screen.getByRole("dialog");
  fireEvent.click(dialog);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

 it("展示原始像素并可在原尺寸和适应窗口之间切换",()=>{
 render(<GeneratedImagePreview filePath="/tmp/card.png" title="中文卡片"/>);
 fireEvent.click(screen.getByRole("button",{name:"放大查看生成图片"}));
 const image=screen.getByTestId("studio-preview-image");
 Object.defineProperties(image,{naturalWidth:{value:1600},naturalHeight:{value:1200}});fireEvent.load(image);
 expect(screen.getByText(/1600.*1200.*像素/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button",{name:"原始尺寸"}));expect(image).toHaveStyle({width:"1600px"});
 fireEvent.click(screen.getByRole("button",{name:"适应窗口"}));expect(image.style.width).toBe("");
 });

it("预览文件加载失败时显示错误，避免空白预览",()=>{render(<GeneratedImagePreview filePath="/tmp/missing.png" title="缺失图片"/>);fireEvent.error(screen.getByTestId("studio-result-image"));expect(screen.getByRole("alert")).toHaveTextContent("图片预览加载失败");});


it("滚轮围绕光标缩放，拖拽连续平移，双击复位且不会滚动页面", () => {
  Object.defineProperty(window,"PointerEvent",{configurable:true,value:MouseEvent});
  render(<GeneratedImagePreview filePath="/tmp/detail.png" title="细节"/>);
  fireEvent.click(screen.getByRole("button",{name:"放大查看生成图片"}));
  const viewer=screen.getByRole("region",{name:"图片查看区域"});
  Object.defineProperty(viewer,"getBoundingClientRect",{value:()=>({left:0,top:0,width:600,height:400})});
  const event=new WheelEvent("wheel",{deltaY:-100,clientX:450,clientY:200,bubbles:true,cancelable:true});
  fireEvent(viewer,event);
  expect(event.defaultPrevented).toBe(true);
  const stage=screen.getByTestId("studio-preview-image").parentElement!;
  expect(stage.style.transform).toContain("scale(1.221");
  expect(stage.style.transform).not.toContain("translate(0px, 0px)");
  fireEvent.click(screen.getByRole("button",{name:"适应窗口"}));
  fireEvent.pointerDown(viewer,{button:0,clientX:10,clientY:20});
  fireEvent.pointerMove(viewer,{clientX:130,clientY:80});
  expect(stage.style.transform).toContain("translate(120px, 60px)");
  fireEvent.pointerMove(viewer,{clientX:190,clientY:110});
  expect(stage.style.transform).toContain("translate(180px, 90px)");
  fireEvent.pointerUp(viewer);
  expect(viewer).not.toHaveClass("is-dragging");
  fireEvent.doubleClick(viewer);
  expect(stage.style.transform).toBe("translate(0px, 0px) scale(1)");
  fireEvent.keyDown(viewer,{key:"+"});
  expect(stage.style.transform).toContain("scale(1.5)");
  fireEvent.keyDown(viewer,{key:"0"});
  expect(stage.style.transform).toContain("scale(1)");
});
