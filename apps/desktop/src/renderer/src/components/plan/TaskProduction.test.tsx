// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import type {PlanTask} from '@gravity/core';
import TaskProduction from './TaskProduction';

afterEach(()=>{cleanup();vi.unstubAllGlobals()});

it('creates a draft without starting media jobs, then resumes that same task after confirmation',async()=>{
 const task={id:'local',format:'note',topic:'产品提醒',channel:'xiaohongshu'} as PlanTask;
 const draft={id:'draft',taskId:'local',profileId:'p',name:'提醒草稿',runState:{status:'idle'}};
 const canvas={
   list:vi.fn().mockResolvedValueOnce([]).mockResolvedValue([draft]),
   get:vi.fn().mockResolvedValue(draft),
   dispatchAndRun:vi.fn().mockResolvedValue({canvas:draft}),
   runAll:vi.fn().mockResolvedValue({})
 };
 vi.stubGlobal('gravity',{canvas,assets:{list:async()=>[]}});
 const panel=<TaskProduction task={task} disabled={false} open={vi.fn()}/>;
 const first=render(panel);
 const create=await screen.findByText('建立画布草稿');
 await waitFor(()=>expect(create.hasAttribute('disabled')).toBe(false));
 fireEvent.click(create);
 await screen.findByText('提醒草稿');
 expect(canvas.dispatchAndRun).toHaveBeenCalledWith(expect.objectContaining({taskId:task.id,reuseTask:true,autoRun:false,mode:'photo_carousel'}));
 first.unmount();
 render(panel);
 await screen.findByText('提醒草稿');
 fireEvent.click(screen.getByText('开始制作'));
 expect(canvas.runAll).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('确认执行'));
 await waitFor(()=>expect(canvas.runAll).toHaveBeenCalledWith('draft',{forceRerun:false}));
 expect(canvas.dispatchAndRun).toHaveBeenCalledTimes(1);
});

it('retries unfinished nodes when a completed run still contains failures',async()=>{
 const task={id:'video',format:'video_script',channel:'douyin',topic:'比价'} as PlanTask;
 const existing={id:'v',name:'比价分镜',taskId:task.id,profileId:'p',runState:{status:'completed',failedCount:2,totalCount:6,completedCount:4}};
 const canvas={list:async()=>[existing],get:async()=>existing,runAll:vi.fn()};
 vi.stubGlobal('gravity',{canvas,assets:{list:async()=>[]}});
 render(<TaskProduction task={task} disabled={false} open={vi.fn()}/>);
 fireEvent.click(await screen.findByText('重试未完成节点'));
 expect(canvas.runAll).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('确认执行'));
 await waitFor(()=>expect(canvas.runAll).toHaveBeenCalledWith('v',{forceRerun:false}));
});
