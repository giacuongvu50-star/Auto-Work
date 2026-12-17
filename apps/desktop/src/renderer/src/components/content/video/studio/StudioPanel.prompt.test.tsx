// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { PlanTask } from '@gravity/core';
import StudioPanel from './StudioPanel';

const task: PlanTask = {id:'t1',planId:'p1',channel:'xiaohongshu',format:'note',topic:'开发费用',goal:'推广',status:'ready',date:'2026-10-15'};
const key='gravity:image-prompt-draft:'+JSON.stringify(['p1','t1',undefined,'default','illustration','']);
const card={heading:'需求范围',takeaway:'范围决定费用',points:['先确认功能']};
const generated={heading:'接口集成',takeaway:'集成也需要评估',points:['确认第三方接口']};
const props={kind:'image' as const,tasks:[task],imagePurpose:'illustration' as const,onClose:()=>{}};
afterEach(()=>{cleanup();localStorage.clear();vi.restoreAllMocks();});
function fixture(background=false, short=false){
  localStorage.setItem('gravity:workshop:image-layout','card');
  const pages=[{title:'第一页',prompt:'保留第一页',card},{title:'第二页',prompt:'',card:{heading:'',takeaway:'',points:['']}},{title:'第三页',prompt:'保留第三页',card}];
  localStorage.setItem(key,JSON.stringify({version:1,prompt:'',imageCount:3,imagePrompts:short?pages.slice(0,1):pages,imageLayout:'card',sourceImageCount:0,promptEdited:true,editedPages:[0,1,2],failedOptimizations:[],singleImageDraft:{prompt:''}}));
  let jobs:any[]=[];let changed=()=>{};
  const generatePrompt=vi.fn(async(_input:any)=>({ok:true,prompt:'接口协作插画',card:generated}));
  const start=vi.fn(async(request:any)=>{jobs=[{...request,id:'prompt-job',state:'running',createdAt:1,updatedAt:1,pages:request.pages.map((page:any)=>({...page,state:'running'}))}];return{id:'prompt-job'};});
  const imageGenerate=vi.fn(),mediaStart=vi.fn();
  Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},plan:{generatePrompt},image:{generate:imageGenerate},mediaJobs:{list:async()=>[],onChanged:()=>()=>{},start:mediaStart},...(background?{promptJobs:{start,list:async()=>jobs,onChanged:(fn:()=>void)=>{changed=fn;return()=>{};}}}:{})}});
  const view=render(<StudioPanel {...props}/>);
  return {view,start,generatePrompt,imageGenerate,mediaStart,complete:async(ok=true,terminal=true)=>{
    jobs=jobs.map(job=>({...job,state:terminal?(ok?'succeeded':'partial'):'running',updatedAt:2,pages:job.pages.map((page:any)=>({...page,state:ok?'succeeded':'failed',output:ok?{ok:true,prompt:'接口协作插画',card:generated}:{ok:false,error:'模型服务超时'}}))}));
    await act(async()=>changed());
  }};
}
function selectSecond(){fireEvent.click(screen.getByRole('button',{name:'去填写第 2 张'}));}
function feedback(){return screen.getByLabelText('描述生成反馈');}

it('第二页即使被手动清空也能独立生成；其他页与生图队列均不受影响',async()=>{
  const {generatePrompt,imageGenerate,mediaStart}=fixture();selectSecond();
  fireEvent.click(screen.getByRole('button',{name:'自动生成 prompt · 第 2 张'}));
  await waitFor(()=>expect(screen.getByLabelText('第 2 张卡片标题')).toHaveValue('接口集成'));
  expect(generatePrompt).toHaveBeenCalledOnce();
  expect(generatePrompt).toHaveBeenCalledWith(expect.objectContaining({imageCount:1,imageModelId:'image-01',imageAspectRatio:'4:3',imageConcept:'',imageContext:expect.stringContaining('整组第 2/3 张')}));
  expect(screen.getByLabelText('第 1 张卡片标题')).toHaveValue(card.heading);
  expect(screen.getByLabelText('第 3 张画面构思')).toHaveValue('保留第三页');
  expect(feedback()).toHaveTextContent('第 2 张描述已填入');
  expect(imageGenerate).not.toHaveBeenCalled();expect(mediaStart).not.toHaveBeenCalled();
});
it('填写入口有明确按钮外观，定位字段后立即反馈当前位置',()=>{
  fixture();const button=screen.getByRole('button',{name:'去填写第 2 张'});
  expect(button).toHaveAttribute('data-variant','outline');fireEvent.click(button);
  expect(screen.getByLabelText('第 2 张卡片标题')).toHaveFocus();expect(feedback()).toHaveTextContent('已定位第 2 张');
});
it('生成过程中显示当前页进度并防止重复提交，失败后可只重试描述',async()=>{
  const {generatePrompt,imageGenerate,mediaStart}=fixture();selectSecond();
  let reject!:(error:Error)=>void;
  generatePrompt.mockImplementationOnce(()=>new Promise((_resolve,fail)=>{reject=fail;}));
  fireEvent.click(screen.getByRole('button',{name:'自动生成 prompt · 第 2 张'}));
  expect(feedback()).toHaveTextContent('正在生成第 2 张描述');
  expect(screen.getByRole('button',{name:'生成中…'})).toBeDisabled();
  await act(async()=>reject(new Error('模型服务超时')));
  expect(feedback()).toHaveAttribute('role','alert');expect(feedback()).toHaveTextContent('原内容已保留');
  expect(screen.getByLabelText('第 2 张卡片标题')).toHaveValue('');
  fireEvent.click(within(feedback()).getByRole('button',{name:'重试当前页描述'}));
  await waitFor(()=>expect(screen.getByLabelText('第 2 张卡片标题')).toHaveValue('接口集成'));
  expect(generatePrompt).toHaveBeenCalledTimes(2);expect(imageGenerate).not.toHaveBeenCalled();expect(mediaStart).not.toHaveBeenCalled();
});
it('后台以第二页索引提交单页，完成后填回第二页并显示成功',async()=>{
  const f=fixture(true);selectSecond();fireEvent.click(screen.getByRole('button',{name:'自动生成 prompt · 第 2 张'}));
  await waitFor(()=>expect(f.start).toHaveBeenCalledOnce());
  expect(f.start.mock.calls[0][0]).toMatchObject({mode:'pages',count:3,pages:[{index:1,input:{imageCount:1,imageModelId:'image-01',imageAspectRatio:'4:3'}}]});
  expect(f.start.mock.calls[0][0].pages).toHaveLength(1);
  await f.complete();await waitFor(()=>expect(screen.getByLabelText('第 2 张卡片标题')).toHaveValue('接口集成'));
  expect(feedback()).toHaveTextContent('第 2 张描述已填入');expect(f.generatePrompt).not.toHaveBeenCalled();
});
it('后台失败在工具栏直接显示原因，不要求滚到底部查找',async()=>{
  const f=fixture(true);selectSecond();fireEvent.click(screen.getByRole('button',{name:'自动生成 prompt · 第 2 张'}));
  await waitFor(()=>expect(f.start).toHaveBeenCalledOnce());await f.complete(false);
  await waitFor(()=>expect(feedback()).toHaveTextContent('模型服务超时'));
  expect(feedback()).toHaveAttribute('role','alert');expect(screen.getByLabelText('第 2 张卡片标题')).toHaveValue('');
});
it('离页后修改的草稿不被后台结果覆盖，并可在反馈处明确采用',async()=>{
  const f=fixture(true);selectSecond();fireEvent.click(screen.getByRole('button',{name:'自动生成 prompt · 第 2 张'}));
  await waitFor(()=>expect(f.start).toHaveBeenCalledOnce());f.view.unmount();
  const draft=JSON.parse(localStorage.getItem(key)!);draft.imagePrompts[1].card={...generated,heading:'后来编辑的标题'};localStorage.setItem(key,JSON.stringify(draft));
  await f.complete();render(<StudioPanel {...props}/>);
  await waitFor(()=>expect(feedback()).toHaveTextContent('尚未覆盖'));
  expect(screen.getByLabelText('第 2 张卡片标题')).toHaveValue('后来编辑的标题');
  fireEvent.click(within(feedback()).getByRole('button',{name:'填入第 2 张生成结果'}));
  expect(screen.getByLabelText('第 2 张卡片标题')).toHaveValue('接口集成');expect(feedback()).toHaveTextContent('已采用');
});
it('旧短草稿可在第三页生成并补齐数组，结果不会丢到不存在的索引',async()=>{
  const f=fixture(true,true);fireEvent.click(screen.getByRole('button',{name:'去填写第 3 张'}));
  fireEvent.click(screen.getByRole('button',{name:'自动生成 prompt · 第 3 张'}));await waitFor(()=>expect(f.start).toHaveBeenCalledOnce());await f.complete();
  await waitFor(()=>expect(screen.getByLabelText('第 3 张卡片标题')).toHaveValue('接口集成'));
  expect(JSON.parse(localStorage.getItem(key)!).imagePrompts).toHaveLength(3);
});

it('后台逐步完成后清除处理中反馈，不让已填入结果仍显示正在生成',async()=>{
  const f=fixture(true);selectSecond();fireEvent.click(screen.getByRole('button',{name:'自动生成 prompt · 第 2 张'}));
  await waitFor(()=>expect(f.start).toHaveBeenCalledOnce());await f.complete(true,false);
  await waitFor(()=>expect(screen.getByLabelText('第 2 张卡片标题')).toHaveValue('接口集成'));
  await f.complete();await waitFor(()=>expect(feedback()).toHaveTextContent('第 2 张描述已填入'));
  expect(feedback()).not.toHaveTextContent('正在后台');expect(screen.getByRole('button',{name:'自动生成 prompt · 第 2 张'})).toBeEnabled();
});
