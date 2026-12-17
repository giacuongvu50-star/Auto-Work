// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { Asset } from "@gravity/core";
import PublishImagePicker from "./PublishImagePicker";
const assets=[{id:"one",title:"小程序费用的产品图",filePath:"/素材 文件/第一张.png",type:"image"},{id:"two",title:"功能范围对比图",filePath:"/two.png",type:"image"}] as Asset[];
afterEach(cleanup);
it("显示可读取的缩略图，按勾选顺序编号；取消后顺序同步更新", () => {
 function Picker(){const [paths,setPaths]=useState<string[]>([]);return <PublishImagePicker assets={assets} paths={paths} onChange={setPaths}/>;}
 render(<Picker/>);
 expect(screen.getByRole("img",{name:assets[0].title})).toHaveAttribute("src","file:///"+encodeURIComponent("素材 文件")+"/"+encodeURIComponent("第一张.png"));
 fireEvent.click(screen.getByRole("checkbox",{name:assets[1].title}));
 fireEvent.click(screen.getByRole("checkbox",{name:assets[0].title}));
 expect(screen.getByRole("checkbox",{name:assets[1].title}).closest("label")).toHaveTextContent("1");
 expect(screen.getByRole("checkbox",{name:assets[0].title}).closest("label")).toHaveTextContent("2");
 fireEvent.click(screen.getByRole("checkbox",{name:assets[1].title}));
 expect(screen.getByRole("checkbox",{name:assets[0].title}).closest("label")).toHaveTextContent("1");
 expect(screen.getByText(/已选 1 张/)).toBeInTheDocument();
});
it("图片读取失败显示可辨认的占位信息；发布过程中不能改选",()=>{
 render(<PublishImagePicker assets={assets} paths={[]} onChange={vi.fn()} disabled/>);
 fireEvent.error(screen.getByRole("img",{name:assets[0].title}));
 expect(screen.getByText("图片暂时无法读取")).toBeInTheDocument();
 expect(screen.getByRole("checkbox",{name:assets[0].title})).toBeDisabled();
});
it("查看大图不勾选图片，关闭后返回选择区",()=>{
 const showModal=vi.fn();Object.defineProperty(HTMLDialogElement.prototype,"showModal",{configurable:true,value:function(this:HTMLDialogElement){showModal();this.setAttribute('open','');}});
 const change=vi.fn();render(<PublishImagePicker assets={assets} paths={[]} onChange={change}/>);
 fireEvent.click(screen.getByRole("button",{name:`查看大图：${assets[0].title}`}));
 expect(screen.getByRole("dialog",{name:"配图大图预览"})).toBeInTheDocument();
 expect(showModal).toHaveBeenCalledOnce();expect(change).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"关闭图片预览"}));
 expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
