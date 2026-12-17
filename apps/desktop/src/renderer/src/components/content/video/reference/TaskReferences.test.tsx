// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PlanTask } from '@gravity/core';
import TaskReferences from './TaskReferences';
const task={id:'t',planId:'p',channel:'douyin',format:'video_script',status:'todo',topic:'下班的一天',date:'2026-10-29',goal:'记录'} as PlanTask;
const state=vi.fn(),importRef=vi.fn(),fetchRef=vi.fn(),search=vi.fn();
const empty={references:[],drafts:[]};
beforeEach(()=>{vi.clearAllMocks();state.mockResolvedValue(empty);importRef.mockResolvedValue(null);Object.defineProperty(window,'gravity',{configurable:true,value:{creative:{state,import:importRef,fetchReference:fetchRef,search,onChanged:()=>()=>{}}}});});
afterEach(cleanup);
it('空任务进入即可看到参考入口，不要求文案或自动搜参考',async()=>{
 render(<TaskReferences task={task}/>);
 expect(await screen.findByText('当前作品还没有参考视频，也可以直接按自己的想法创作。')).toBeVisible();
 expect(screen.getByRole('button',{name:'导入参考视频'})).toBeEnabled();
 expect(search).not.toHaveBeenCalled();expect(fetchRef).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'去平台找参考'}));
 await waitFor(()=>expect(search).toHaveBeenCalledWith('t','video','下班的一天'));
});
it('只显示本任务与本任务已采用的历史参考',async()=>{
 state.mockResolvedValue({references:[{id:'own',taskId:'t',title:'本任务参考',type:'video',filePath:'/tmp/own.mp4'},{id:'old',title:'历史已采用',type:'video',filePath:'/tmp/old.mp4'},{id:'other',taskId:'other',title:'别的任务参考',type:'video'}],drafts:[{referenceId:'old'}]});
 render(<TaskReferences task={task}/>);
 expect(await screen.findByText('本任务参考')).toBeVisible();
 expect(screen.getByText('历史已采用')).toBeVisible();expect(screen.queryByText('别的任务参考')).toBeNull();
});
it('图片导入和链接读取使用当前任务，取消文件选择不报成功',async()=>{
 render(<TaskReferences task={{...task,format:'note'}}/>);
 await screen.findByText('当前作品还没有参考图片，也可以直接按自己的想法创作。');
 fireEvent.click(screen.getByRole('button',{name:'导入参考图片'}));
 await waitFor(()=>expect(importRef).toHaveBeenCalledWith('t','image',''));
 await waitFor(()=>expect(screen.getByRole('button',{name:'粘贴参考链接'})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:'粘贴参考链接'}));
 fireEvent.change(screen.getByLabelText('参考图片链接'),{target:{value:'https://example.com/photo'}});
 fireEvent.click(screen.getByRole('button',{name:'读取参考'}));
 await waitFor(()=>expect(fetchRef).toHaveBeenCalledWith('t','image','https://example.com/photo','参考图片'));
});
it('切换任务后忽略旧请求，失败可重试且保留链接',async()=>{
 let resolveOld:(value:unknown)=>void=()=>{};
 state.mockImplementationOnce(()=>new Promise(resolve=>{resolveOld=resolve;}));
 const view=render(<TaskReferences task={task}/>);
 view.rerender(<TaskReferences task={{...task,id:'new'}}/>);
 await screen.findByText('当前作品还没有参考视频，也可以直接按自己的想法创作。');
 await act(async()=>resolveOld({references:[{id:'old',taskId:'t',title:'旧任务',type:'video'}],drafts:[]}));
 expect(screen.queryByText('旧任务')).toBeNull();
 fetchRef.mockRejectedValueOnce(new Error('平台暂时无法读取'));
 fireEvent.click(screen.getByRole('button',{name:'粘贴参考链接'}));
 fireEvent.change(screen.getByLabelText('参考视频链接'),{target:{value:'https://example.com/video'}});
 fireEvent.click(screen.getByRole('button',{name:'读取参考'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('平台暂时无法读取');
 expect(screen.getByLabelText('参考视频链接')).toHaveValue('https://example.com/video');
});
it('重新读取重试失败的下载而非仅刷新列表，并去掉IPC技术包装',async()=>{
 fetchRef.mockRejectedValueOnce(new Error("Error invoking remote method 'creative:fetchReference': Error: 请完成验证"));
 render(<TaskReferences task={task}/>);await screen.findByText('当前作品还没有参考视频，也可以直接按自己的想法创作。');
 fireEvent.click(screen.getByRole('button',{name:'粘贴参考链接'}));fireEvent.change(screen.getByLabelText('参考视频链接'),{target:{value:'分享作品 https://v.douyin.com/abc/'}});fireEvent.click(screen.getByRole('button',{name:'读取参考'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('请完成验证');expect(screen.getByRole('alert')).not.toHaveTextContent('Error invoking');
 fetchRef.mockResolvedValueOnce('r');fireEvent.click(screen.getByRole('button',{name:'重新读取'}));await waitFor(()=>expect(fetchRef).toHaveBeenCalledTimes(2));expect(fetchRef).toHaveBeenLastCalledWith('t','video','分享作品 https://v.douyin.com/abc/','参考视频');
});
it('想法独立于参考下载保存，生成前可刷新到后端且切任务隔离',async()=>{
 const saveIntent=vi.fn().mockResolvedValue(undefined);window.gravity.creative.saveIntent=saveIntent;
 const {createRef}=await import('react');const handle=createRef<import('./TaskReferences').TaskReferencesHandle>();
 state.mockResolvedValue({...empty,intent:'借鉴节奏'});const view=render(<TaskReferences ref={handle} task={task}/>);
 const input=await screen.findByLabelText('我的创作想法 可选');await waitFor(()=>expect(input).toHaveValue('借鉴节奏'));
 fireEvent.change(input,{target:{value:'用我的独居日常，不露脸'}});await act(()=>handle.current!.saveIntent());
 expect(saveIntent).toHaveBeenCalledWith('t','video','用我的独居日常，不露脸');expect(screen.getByRole('button',{name:'想法已保存'})).toBeDisabled();
 state.mockResolvedValue({...empty,intent:'另一任务自己的想法'});view.rerender(<TaskReferences ref={handle} task={{...task,id:'other'}}/>);await waitFor(()=>expect(screen.getByLabelText('我的创作想法 可选')).toHaveValue('另一任务自己的想法'));
});
it('想法保存失败向生成入口抛出错误，保留输入供重试',async()=>{
 window.gravity.creative.saveIntent=vi.fn().mockRejectedValue(new Error('保存失败'));
 const {createRef}=await import('react');const handle=createRef<import('./TaskReferences').TaskReferencesHandle>();
 render(<TaskReferences ref={handle} task={task}/>);await screen.findByText('当前作品还没有参考视频，也可以直接按自己的想法创作。');
 fireEvent.change(screen.getByLabelText('我的创作想法 可选'),{target:{value:'保留环境声'}});
 await expect(handle.current!.saveIntent()).rejects.toThrow('保存失败');expect(screen.getByLabelText('我的创作想法 可选')).toHaveValue('保留环境声');
});
it('视频链接只需读取一次，先保存想法，没有分开的录制或截图入口',async()=>{
 const saveIntent=vi.fn().mockResolvedValue(undefined);window.gravity.creative.saveIntent=saveIntent;fetchRef.mockResolvedValue('video');
 render(<TaskReferences task={task}/>);await screen.findByText('当前作品还没有参考视频，也可以直接按自己的想法创作。');
 fireEvent.change(screen.getByLabelText('我的创作想法 可选'),{target:{value:'只参考下面那一版'}});fireEvent.click(screen.getByRole('button',{name:'粘贴参考链接'}));fireEvent.change(screen.getByLabelText('参考视频链接'),{target:{value:'https://v.douyin.com/abc'}});fireEvent.click(screen.getByRole('button',{name:'读取参考'}));
 await waitFor(()=>expect(fetchRef).toHaveBeenCalledWith('t','video','https://v.douyin.com/abc','参考视频'));expect(saveIntent).toHaveBeenCalledWith('t','video','只参考下面那一版');
 expect(saveIntent.mock.invocationCallOrder[0]).toBeLessThan(fetchRef.mock.invocationCallOrder[0]);
 expect(screen.queryByRole('button',{name:'录制完整播放'})).toBeNull();expect(screen.queryByRole('button',{name:'读取播放画面'})).toBeNull();
});
it('采样参考显示时间和分析边界，不显示虚假的视频播放器',async()=>{
 state.mockResolvedValue({...empty,references:[{id:'frames',taskId:'t',type:'video',title:'网页播放画面',tags:['reference-playback-frames'],body:JSON.stringify({version:1,duration:30,sheetPath:'/tmp/sheet.png',frames:[{time:2,filePath:'/tmp/frame.png'}],analysis:'已分析'})}]});
 render(<TaskReferences task={task}/>);expect(await screen.findByText('已读取 1 个播放画面 · 未读取声音和连续动作')).toBeVisible();expect(screen.getByAltText('网页播放画面 2.0 秒')).toBeVisible();expect(document.querySelector('video')).toBeNull();
});

it('完整录制显示可播放视频，并引导到制作流程查看分析进度',async()=>{
 state.mockResolvedValue({...empty,references:[{id:'recorded',taskId:'t',type:'video',title:'参考视频 · 完整播放录制',filePath:'/tmp/recorded.webm',tags:['reference-playback-recording']}]});
 render(<TaskReferences task={task}/>);expect(await screen.findByText('连续视频和网页音轨已保存，可播放核对。参考分析与分镜进度请看制作流程。')).toBeVisible();expect(document.querySelector('video')).not.toBeNull();
});

it('同一来源有完整视频时隐藏旧截图，其他来源与已采用历史数据不受影响',async()=>{
 const frames={taskId:'t',type:'video',tags:['reference-playback-frames'],body:JSON.stringify({version:1,duration:30,sheetPath:'/tmp/sheet.png',frames:[{time:2,filePath:'/tmp/frame.png'}]})};
 state.mockResolvedValue({...empty,references:[
  {...frames,id:'old',title:'同源旧截图',sourceMeta:{platformUrl:'https://v.douyin.com/one'}},
  {...frames,id:'other',title:'另一个参考',sourceMeta:{platformUrl:'https://v.douyin.com/two'}},
  {id:'full',taskId:'t',type:'video',title:'完整参考',filePath:'/tmp/recorded.webm',sourceMeta:{platformUrl:'https://v.douyin.com/one'}}
 ],drafts:[{referenceId:'old'}]});
 render(<TaskReferences task={task}/>);expect(await screen.findByText('完整参考')).toBeVisible();expect(screen.queryByText('同源旧截图')).toBeNull();expect(screen.getByText('另一个参考')).toBeVisible();await waitFor(()=>expect(document.querySelectorAll('video')).toHaveLength(1));
});

it('reports unsaved intent and clears the guard only after saving succeeds',async()=>{
 state.mockResolvedValue({...empty,intent:'原来的想法'});
 const dirty=vi.fn();window.gravity.creative.saveIntent=vi.fn().mockRejectedValueOnce(Error('保存失败')).mockImplementation(async()=>{state.mockResolvedValue({...empty,intent:'新的想法'});});
 render(<TaskReferences task={task} onDirtyChange={dirty}/>);
 await screen.findByDisplayValue('原来的想法');expect(dirty).toHaveBeenLastCalledWith(false);
 fireEvent.change(screen.getByDisplayValue('原来的想法'),{target:{value:'新的想法'}});expect(dirty).toHaveBeenLastCalledWith(true);
 fireEvent.click(screen.getByRole('button',{name:'保存想法'}));await screen.findByRole('alert');expect(dirty).toHaveBeenLastCalledWith(true);
 fireEvent.click(screen.getByRole('button',{name:'保存想法'}));await waitFor(()=>expect(dirty).toHaveBeenLastCalledWith(false));
});
