// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { PlanTask } from '@gravity/core';
import StudioPanel from './StudioPanel';

const card = { heading: '开发费用', takeaway: '费用取决于需求范围', points: ['先明确功能再估价'] };
const blankCard = { heading: '', takeaway: '', points: [''] };
const task: PlanTask = { id:'t1', planId:'p1', date:'2026-10-15', channel:'xiaohongshu', format:'note', topic:'开发费用', goal:'推广', status:'ready' };
afterEach(()=>{cleanup();localStorage.clear();vi.unstubAllGlobals();});

function fixture(layout: 'card' | 'model' = 'card', jobs: any[] = [], status = task.status, shortDraft = false) {
  localStorage.setItem('gravity:workshop:image-layout', layout);
  const key = 'gravity:image-prompt-draft:' + JSON.stringify(['p1','t1',undefined,'default','illustration','']);
  const imagePrompts = layout === 'card'
    ? [{title:'第一页',prompt:'',card}, {title:'第二页',prompt:'',card:blankCard}, {title:'第三页',prompt:'',card:blankCard}]
    : [{title:'第一页',prompt:''}, {title:'第二页',prompt:'用户端与管理后台的对比插画'}, {title:'第三页',prompt:''}];
  localStorage.setItem(key,JSON.stringify({version:1,prompt:'',imageCount:3,imagePrompts:shortDraft?imagePrompts.slice(0,1):imagePrompts,imageLayout:layout,sourceImageCount:0,promptEdited:true,editedPages:[0],failedOptimizations:[],singleImageDraft:{prompt:''}}));
  const start=vi.fn(async(_request:any)=>({id:'new-job'})),resume=vi.fn(async()=>{}),generate=vi.fn();
  vi.stubGlobal('gravity',undefined);
  Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},image:{generate},mediaJobs:{start,resume,list:async()=>jobs,onChanged:()=>()=>{}}}});
  render(<StudioPanel kind="image" tasks={[{...task,status}]} imagePurpose="illustration" onClose={vi.fn()}/>);
  return {start,resume,generate};
}

it('只填写第一页即可试样，整组提示缺失页，空白卡片保留为待补草稿',async()=>{
  const {start,generate}=fixture();
  const sample=await screen.findByRole('button',{name:'先生成第 1 张试样'});
  expect(sample).toBeDisabled();
  fireEvent.change(screen.getByLabelText('第 1 张画面构思'),{target:{value:'工程师在白板上拆解报价明细'}});
  expect(sample).toBeEnabled();expect(screen.getByRole('button',{name:'生成 3 张图片'})).toBeDisabled();
  expect(screen.getByText('第 2 张：标题应为 1–40 字')).toBeInTheDocument();
  expect(screen.getByText('第 3 张：标题应为 1–40 字')).toBeInTheDocument();
  fireEvent.click(sample);
  await waitFor(()=>expect(start).toHaveBeenCalledOnce());
  expect(start.mock.calls[0][0]).toMatchObject({sampleIndex:0,pages:[{index:0,input:{card}},{index:1,input:{card:blankCard}},{index:2,input:{card:blankCard}}]});
  expect(generate).not.toHaveBeenCalled();
});
it('定位缺失页面并逐字段补齐，试样只受当前页校验限制',async()=>{
  fixture();await screen.findByRole('button',{name:'先生成第 1 张试样'});
  fireEvent.click(screen.getByRole('button',{name:'去填写第 2 张'}));
  expect(screen.getByLabelText('第 2 张卡片标题')).toHaveFocus();
  expect(screen.getByRole('button',{name:'先生成第 2 张试样'})).toBeDisabled();
  fireEvent.change(screen.getByLabelText('第 2 张卡片标题'),{target:{value:'后台功能'}});
  expect(screen.getByText('第 2 张：核心观点应为 1–90 字')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('第 2 张核心观点'),{target:{value:'后台增加开发工作量'}});
  expect(screen.getByText('第 2 张：图片要点需要 1–9 条，每条不超过 70 字')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('第 2 张卡片要点'),{target:{value:'先确认管理范围'}});
  expect(screen.getByRole('button',{name:'先生成第 2 张试样'})).toBeDisabled();
  fireEvent.change(screen.getByLabelText('第 2 张画面构思'),{target:{value:'管理员在电脑前核对后台功能清单'}});
  expect(screen.getByRole('button',{name:'先生成第 2 张试样'})).toBeEnabled();
  expect(screen.getByRole('button',{name:'生成 3 张图片'})).toBeDisabled();
});
it('旧草稿只保存部分页面时，试样仍保留完整页数与空白待补页',async()=>{
  const {start}=fixture('card',[],'ready',true);
  fireEvent.change(await screen.findByLabelText('第 1 张画面构思'),{target:{value:'工程师在白板上拆解报价明细'}});
  fireEvent.click(await screen.findByRole('button',{name:'先生成第 1 张试样'}));
  await waitFor(()=>expect(start).toHaveBeenCalledOnce());
  expect(start.mock.calls[0][0].pages).toMatchObject([{index:0,input:{card}},{index:1,input:{card:blankCard}},{index:2,input:{card:blankCard}}]);
});
it('纯模型绘图可对非首页试样，不要求其他页面已有描述',async()=>{
  const {start}=fixture('model');await screen.findByRole('button',{name:'先生成第 1 张试样'});
  expect(screen.getByRole('button',{name:'先生成第 1 张试样'})).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'编辑第 2 张'}));
  fireEvent.click(screen.getByRole('button',{name:'先生成第 2 张试样'}));
  await waitFor(()=>expect(start).toHaveBeenCalledOnce());expect(start.mock.calls[0][0].sampleIndex).toBe(1);
});
it('补齐试样草稿后仅提交剩余页面，保留试样及原模型画风',async()=>{
  const job={id:'sample',taskId:'t1',variantId:'default',kind:'image',sampleIndex:0,state:'paused',createdAt:1,updatedAt:1,pages:[
    {index:0,input:{card,prompt:'原画面',modelId:'image-01'},state:'succeeded',result:{ok:true,filePath:'/sample.png',mimeType:'image/png'}},
    ...[1,2].map(index=>({index,input:{card:blankCard,prompt:'中文内容卡片',modelId:'image-01',style:'水彩'},state:'queued'})),
  ]};
  const {start,resume}=fixture('card',[job]);
  const next=await screen.findByRole('button',{name:'试样满意，继续剩余 2 张'});
  expect(next).toBeDisabled();expect(resume).not.toHaveBeenCalled();
  for(const index of [2,3]){
    fireEvent.click(screen.getByRole('button',{name:`去填写第 ${index} 张`}));
    fireEvent.change(screen.getByLabelText(`第 ${index} 张卡片标题`),{target:{value:`范围说明${index}`}});
    fireEvent.change(screen.getByLabelText(`第 ${index} 张核心观点`),{target:{value:'先确认需求范围'}});
    fireEvent.change(screen.getByLabelText(`第 ${index} 张卡片要点`),{target:{value:'接口集成也要评估'}});
    fireEvent.change(screen.getByLabelText(`第 ${index} 张画面构思`),{target:{value:'工程师在展示接口对接流程图'}});
  }
  expect(next).toBeEnabled();fireEvent.click(next);
  await waitFor(()=>expect(start).toHaveBeenCalledOnce());
  expect(start.mock.calls[0][0]).toMatchObject({baseJobId:'sample',pages:[{index:1,input:{modelId:'image-01',style:'水彩'}},{index:2,input:{modelId:'image-01',style:'水彩'}}]});
  expect(start.mock.calls[0][0].pages).toHaveLength(2);expect(resume).not.toHaveBeenCalled();
});
it('画面描述为空时拦截重做，补齐后可单张重做，其他空白页不拦截',async()=>{
  const job={id:'done',taskId:'t1',variantId:'default',kind:'image',state:'succeeded',createdAt:1,updatedAt:1,pages:[{index:0,input:{card,prompt:'旧画面'},state:'succeeded',result:{ok:true,filePath:'/sample.png'}}]};
  const {start}=fixture('card',[job]);
  const redo=await screen.findByRole('button',{name:'按当前描述只重做第 1 张'});
  expect(redo).toBeDisabled();
  fireEvent.change(screen.getByLabelText('第 1 张画面构思'),{target:{value:'团队在讨论业务流程图'}});
  expect(redo).toBeEnabled();fireEvent.click(redo);
  await waitFor(()=>expect(start).toHaveBeenCalledOnce());expect(start.mock.calls[0][0]).toMatchObject({baseJobId:'done',pages:[{index:0,input:{card}}]});
  expect(start.mock.calls[0][0].pages).toHaveLength(1);
});
it('只读任务即使当前页完整也不能创建试样',async()=>{
  const {start}=fixture('card',[],'published');
  expect(await screen.findByRole('button',{name:'先生成第 1 张试样'})).toBeDisabled();expect(start).not.toHaveBeenCalled();
});
