import { expect, it } from "vitest";
import type { PlanTask, Profile } from "../types";
import { imagePromptTemplate } from "./imagePromptTemplate";
import { videoPromptTemplate } from "./videoPromptTemplate";
const task = {id:"mini",topic:"做一个小程序多少钱",angle:"功能范围决定开发成本",channel:"xiaohongshu",format:"note",status:"todo"} as PlanTask;
const profile = {kind:"personal",name:"开发者",background:"为商家开发微信小程序",strengths:"需求评估",interests:"咖啡",notes:"实际报价需要梳理需求"} as Profile;
it("图片和视频获得当前任务、档案事实与小程序的软件含义", () => {
  for (const prompt of [imagePromptTemplate(task,profile), videoPromptTemplate(task,profile)]) {
    expect(prompt).toContain(task.topic);
    expect(prompt).toContain(task.angle);
    expect(prompt).toContain("为商家开发微信小程序");
    expect(prompt).toContain("宿主平台内的轻量软件服务");
    expect(prompt).toContain("不是微型硬件");
  }
});
it("模型不可用时仍描述宿主容器里的软件页面和具体动作", () => {
  expect(imagePromptTemplate.mockRun(task,profile)).toContain("小程序用户端的软件页面示意");
  expect(imagePromptTemplate.mockRun(task,profile)).toContain("需求范围决定开发费用");
  expect(videoPromptTemplate.mockRun(task,profile)).toContain("手指轻触业务卡片");
});
it("档案提及小程序不会将其他任务改成小程序，对应文案可补充任务对象", () => {
  const coffee={...task,topic:"咖啡怎么选",angle:"深浅烘焙对比"};
  expect(imagePromptTemplate(coffee,profile)).not.toContain("这里的小程序指");
  expect(videoPromptTemplate.mockRun(coffee,profile)).not.toContain("小程序页面");
  const abstract={...task,topic:"需求范围影响费用",angle:"功能对比"};
  expect(videoPromptTemplate(abstract,profile,{sourceText:"微信小程序的订单功能需要接口集成"})).toContain("这里的小程序指");
});

it("报价配图采用正文具体需求，不额外编造后台或业务功能", () => {
  const source="只做用户端，还是需要商家端与管理后台。拼团、分销、预约必须定制。支付、地图、短信、物流接口增加工作量。";
  const full=imagePromptTemplate.mockRun(task,profile,undefined,source);
  for(const term of ["商家端的订单列表","管理后台的数据","多人头像","日历格","地图定位图标","物流包裹图标"])expect(full).toContain(term);
  const minimal=imagePromptTemplate.mockRun(task,profile,undefined,"用户端支付接口需要确认需求");
  expect(minimal).not.toContain("商家端的订单列表");
  expect(minimal).not.toContain("管理后台的数据");
  expect(minimal).not.toContain("日历格");
});
