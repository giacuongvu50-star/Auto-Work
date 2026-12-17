// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { PlanTask } from '@gravity/core';
import StudioPanel from './StudioPanel';

const task: PlanTask={id:'v-task',planId:'plan',date:'2026-10-15',channel:'douyin',format:'video_script',status:'ready',topic:'软件上线',goal:'推广'};
afterEach(()=>{cleanup();localStorage.clear();});
function fixture(){
  let jobs:any[]=[];let changed=()=>{};
  const start=vi.fn(async(request:any)=>{jobs=[{...request,id:'v-job',state:'running',createdAt:1,updatedAt:1,pages:request.pages.map((page:any)=>({...page,state:'running'}))}];return{id:'v-job'};});
  const generate=vi.fn(),mediaStart=vi.fn();
  Object.defineProperty(window,'gravity',{configurable:true,value:{quota:{get:async()=>null},video:{generate,onProgress:()=>()=>{}},mediaJobs:{list:async()=>[],onChanged:()=>()=>{},start:mediaStart},promptJobs:{start,list:async()=>jobs,onChanged:(fn:()=>void)=>{changed=fn;return()=>{};}}}});
  render(<StudioPanel kind="video" tasks={[task]} onClose={()=>{}}/>);
  return{start,generate,mediaStart,finish:async(error?:string)=>{
    jobs=jobs.map(job=>({...job,state:error?'partial':'succeeded',pages:job.pages.map((page:any)=>({...page,state:error?'failed':'succeeded',output:error?{ok:false,error}:{ok:true,prompt:'优化后的镜头描述'}}))}));
    await act(async()=>changed());
  }};
}
it('旧 fetch failed 记录显示可操作的视频反馈；原描述保留且不会提交生视频',async()=>{
  const f=fixture();fireEvent.change(screen.getByLabelText('Prompt'),{target:{value:'用户写好的原镜头'}});
  fireEvent.click(screen.getByRole('button',{name:'自动生成 prompt'}));
  await waitFor(()=>expect(f.start).toHaveBeenCalledOnce());await f.finish('fetch failed');
  const feedback=screen.getByLabelText('描述生成反馈');
  expect(feedback).toHaveTextContent('视频描述：描述优化服务连接失败');expect(feedback).toHaveTextContent('原视频描述已保留');expect(feedback).not.toHaveTextContent('整组');
  expect(screen.getByLabelText('Prompt')).toHaveValue('用户写好的原镜头');
  fireEvent.click(within(feedback).getByRole('button',{name:'编辑原视频描述'}));expect(screen.getByLabelText('Prompt')).toHaveFocus();
  expect(screen.getByRole('button',{name:'生成视频'})).toBeEnabled();
  expect(f.generate).not.toHaveBeenCalled();expect(f.mediaStart).not.toHaveBeenCalled();
  fireEvent.click(within(feedback).getByRole('button',{name:'重试视频描述'}));await waitFor(()=>expect(f.start).toHaveBeenCalledTimes(2));
  expect(f.start.mock.calls[1][0].kind).toBe('video');expect(f.generate).not.toHaveBeenCalled();expect(f.mediaStart).not.toHaveBeenCalled();
});
it('视频等待与成功反馈不再称为整组描述',async()=>{
  const f=fixture();fireEvent.click(screen.getByRole('button',{name:'自动生成 prompt'}));
  await waitFor(()=>expect(f.start).toHaveBeenCalledOnce());expect(screen.getByLabelText('描述生成反馈')).not.toHaveTextContent('整组');
  await f.finish();await waitFor(()=>expect(screen.getByLabelText('Prompt')).toHaveValue('优化后的镜头描述'));
  expect(screen.getByLabelText('描述生成反馈')).toHaveTextContent('视频描述已填入');
});
