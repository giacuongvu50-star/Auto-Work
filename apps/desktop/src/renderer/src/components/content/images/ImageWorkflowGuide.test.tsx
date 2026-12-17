// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { PlanTask } from '@gravity/core';
import StudioPanel from '../video/studio/StudioPanel';
import { imageIdeaSuggestions } from '../../../../../../../../packages/core/src/prompts/imageIdeaSuggestions';
const task: PlanTask = {id:'image-task',planId:'p',topic:'小程序报价为什么差十倍',angle:'比较需求范围',goal:'解释差异',format:'note',channel:'xiaohongshu',date:'2026-11-04',status:'todo'};
afterEach(()=>{cleanup();localStorage.clear();});
function setup(background=false) {
  localStorage.setItem('gravity:workshop:image-layout','model');
  const generatePrompt=vi.fn(async()=>({ok:true,prompt:'按功能范围分组的对比插画'}));
  const generate=vi.fn(async()=>({ok:true,filePath:'/tmp/image.png',mimeType:'image/png',assetId:'image'}));
  const start=vi.fn(async()=>({id:'prompt-job'}));
  Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},plan:{generatePrompt},image:{generate},...(background?{promptJobs:{start,list:async()=>[],onChanged:()=>()=>{}}}:{})}});
  const onOpenAssets=vi.fn();
  const props={guidedImage:true,kind:'image' as const,tasks:[task],onClose:vi.fn(),onOpenAssets};
  const view=render(<StudioPanel {...props}/>);
  return {generatePrompt,generate,start,view,props,onOpenAssets};
}
function prepare() {
  fireEvent.click(screen.getByRole('button',{name:/做一张对比图/}));
  fireEvent.click(within(screen.getByRole('group',{name:'图片用途'})).getByRole('radio',{name:/正文配图/}));
  fireEvent.click(screen.getByRole('button',{name:'根据想法整理图片方案'}));
}
it('建议取自当前任务，不为报价任务塞入自拍人物',()=>{
  const ideas=imageIdeaSuggestions(task);
  expect(ideas.every(x=>x.intent.includes(task.topic)&&x.intent.includes(task.angle!))).toBe(true);
  expect(ideas.map(x=>x.intent).join('')).not.toMatch(/自拍|女孩子|卧室/);
  expect(imageIdeaSuggestions({...task,topic:'人物自拍'})[0].id).toBe('natural');
});
it('整理方案携带选中想法，只有确认生图才调用模型；成图可预览并进入素材库',async()=>{
  const m=setup();prepare();
  await waitFor(()=>expect(m.generatePrompt).toHaveBeenCalledWith(expect.objectContaining({taskId:task.id,kind:'image',imagePurpose:'illustration',imageConcept:expect.stringContaining(task.topic)})));
  expect(m.generate).not.toHaveBeenCalled();
  await waitFor(()=>expect(screen.getByRole('button',{name:'生成图片'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'生成图片'}));
  await screen.findByTestId('studio-result-image');
  fireEvent.click(screen.getByRole('button',{name:/3\s*查看图片/}));
  expect(screen.getByRole('button',{name:'返回方案调整'})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'到素材库查看'}));expect(m.onOpenAssets).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button',{name:'返回方案调整'}));
  expect(screen.getByRole('button',{name:'生成图片'})).toBeVisible();
});
it('后台规划使用同一想法，不提交图片任务',async()=>{
  const m=setup(true);prepare();
  await waitFor(()=>expect(m.start).toHaveBeenCalledWith(expect.objectContaining({kind:'image',mode:'plan',pages:[expect.objectContaining({input:expect.objectContaining({imageConcept:expect.stringContaining(task.topic)})})]})));
  expect(m.generate).not.toHaveBeenCalled();
});
it('手写想法不会被建议直接覆盖；换任务后隔离并可恢复',()=>{
  const m=setup();const input=screen.getByLabelText('你希望图片表达什么');
  fireEvent.change(input,{target:{value:'保留我自己的产品布局'}});
  fireEvent.click(screen.getByRole('button',{name:/做一张对比图/}));
  expect(input).toHaveValue('保留我自己的产品布局');
  fireEvent.click(screen.getByRole('button',{name:'补充到原想法'}));
  expect((input as HTMLTextAreaElement).value).toContain('保留我自己的产品布局');
  m.view.rerender(<StudioPanel {...m.props} tasks={[{...task,id:'second',topic:'人物自拍'}]}/>);
  expect(screen.getByLabelText('你希望图片表达什么')).toHaveValue('');
  expect(screen.getByRole('button',{name:/自然生活感/})).toBeVisible();
  m.view.rerender(<StudioPanel {...m.props}/>);
  expect((screen.getByLabelText('你希望图片表达什么') as HTMLTextAreaElement).value).toContain('保留我自己的产品布局');
});
it('方案失败保留想法，展示错误且不调用生图',async()=>{
  const m=setup();m.generatePrompt.mockResolvedValueOnce({ok:false,error:'服务暂不可用'} as never);prepare();
  expect(await screen.findAllByText(/服务暂不可用/)).not.toHaveLength(0);
  expect(m.generate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:/1\s*想法与用途/}));
  expect((screen.getByLabelText('你希望图片表达什么') as HTMLTextAreaElement).value).toContain(task.topic);
});
