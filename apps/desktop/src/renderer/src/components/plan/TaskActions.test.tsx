// @vitest-environment jsdom
import { beforeEach,afterEach,expect,it,vi } from 'vitest';
import { cleanup,fireEvent,render,screen,waitFor } from '@testing-library/react';
import { planTaskRevision,type PlanTask } from '@gravity/core';
import TaskActions from './TaskActions';
const task={id:'t',planId:'plan',date:'2026-10-26',channel:'xiaohongshu',format:'note',topic:'原主题',goal:'获客',status:'todo'} as PlanTask;
const manage=vi.fn(),propose=vi.fn(),done=vi.fn(),revise=vi.fn(),saved=vi.fn();
beforeEach(()=>{vi.clearAllMocks();HTMLDialogElement.prototype.showModal=function(){this.open=true;};Object.defineProperty(window,'gravity',{configurable:true,value:{plan:{manageTask:manage,proposeReplacement:propose,reviseTask:revise}}});manage.mockResolvedValue({});revise.mockResolvedValue(undefined);propose.mockResolvedValue({taskId:'t',profileId:'p',expectedRevision:planTaskRevision(task),replacement:{id:'new',topic:'新选题',angle:'一个真实场景',goal:'帮助读者'}});});
afterEach(cleanup);
it('删除需具体确认，取消不调用接口',async()=>{
 render(<TaskActions task={task} onComplete={done}/>);fireEvent.click(screen.getByRole('button',{name:'删除任务'}));expect(screen.getByRole('dialog').textContent).toContain('原主题');fireEvent.click(screen.getByRole('button',{name:'保留原任务'}));expect(manage).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'删除任务'}));fireEvent.click(screen.getByRole('button',{name:'确认删除这条任务'}));await waitFor(()=>expect(done).toHaveBeenCalledWith(undefined));expect(manage).toHaveBeenCalledWith({taskId:'t',expectedRevision:planTaskRevision(task)});
});
it('先看新选题，确认前不写；采用后进入新任务',async()=>{
 manage.mockResolvedValue({taskId:'new'});render(<TaskActions task={task} onComplete={done}/>);fireEvent.click(screen.getByRole('button',{name:'修改任务'}));fireEvent.click(screen.getByRole('button',{name:'换个选题重做'}));fireEvent.click(screen.getByRole('button',{name:'生成新选题'}));await screen.findByRole('heading',{name:'确认新任务'});expect(manage).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'采用新选题，替换任务'}));await waitFor(()=>expect(done).toHaveBeenCalledWith('new'));
});
it('失败留在确认区，原任务仍可保留',async()=>{
 manage.mockRejectedValue(Error('任务已变更'));render(<TaskActions task={task} onComplete={done}/>);fireEvent.click(screen.getByRole('button',{name:'删除任务'}));fireEvent.click(screen.getByRole('button',{name:'确认删除这条任务'}));expect((await screen.findByRole('alert')).textContent).toContain('任务已变更');expect(done).not.toHaveBeenCalled();
});
it('生成中不可操作，已发布不可换题',()=>{
 const view=render(<TaskActions task={{...task,status:'generating'}} onComplete={done}/>);expect((screen.getByRole('button',{name:'删除任务'}) as HTMLButtonElement).disabled).toBe(true);view.rerender(<TaskActions task={{...task,status:'published'}} onComplete={done}/>);fireEvent.click(screen.getByRole('button',{name:'修改任务'}));expect((screen.getByRole('button',{name:'换个选题重做'}) as HTMLButtonElement).disabled).toBe(true);
});
function openEdit() {
 fireEvent.click(screen.getByRole('button',{name:'修改任务'}));
 fireEvent.click(screen.getByRole('button',{name:'改选题、目标或日期'}));
}
it('原值直接可改，一次保存只提交变更字段并留在当前任务',async()=>{
 render(<TaskActions task={task} onComplete={done} onSaved={saved}/>);openEdit();
 expect((screen.getByLabelText('选题') as HTMLInputElement).value).toBe('原主题');
 expect((screen.getByRole('button',{name:'保存修改'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.change(screen.getByLabelText('选题'),{target:{value:'新的实际使用过程'}});
 fireEvent.click(screen.getByRole('button',{name:'保存修改'}));
 await waitFor(()=>expect(saved).toHaveBeenCalledOnce());
 expect(revise).toHaveBeenCalledExactlyOnceWith({taskId:'t',expectedRevision:planTaskRevision(task),changes:{topic:'新的实际使用过程'}});
 expect(done).not.toHaveBeenCalled();expect(screen.getByRole('status').textContent).toContain('任务已更新');
});
it('保存失败保留输入与打开时的版本，不重复提交',async()=>{
 let fail!:(err:Error)=>void;revise.mockImplementation(()=>new Promise((_,reject)=>{fail=reject;}));
 const view=render(<TaskActions task={task} onComplete={done} onSaved={saved}/>);openEdit();
 fireEvent.change(screen.getByLabelText('切入角度'),{target:{value:'展示完整使用过程'}});
 view.rerender(<TaskActions task={{...task,topic:'工作台已修改'}} onComplete={done} onSaved={saved}/>);
 fireEvent.click(screen.getByRole('button',{name:'保存修改'}));fireEvent.click(screen.getByRole('button',{name:'保存修改'}));
 expect(revise).toHaveBeenCalledTimes(1);expect(revise.mock.calls[0][0].expectedRevision).toBe(planTaskRevision(task));
 fail(Error('任务已变更，请重新打开后操作'));
 expect((await screen.findByRole('alert')).textContent).toContain('已变更');
 expect((screen.getByLabelText('切入角度') as HTMLTextAreaElement).value).toBe('展示完整使用过程');expect(saved).not.toHaveBeenCalled();
});
it('取消不写入，内容修改入口直接交接已有编辑器',()=>{
 const copy=vi.fn(),media=vi.fn();render(<TaskActions task={task} onComplete={done} onEditCopy={copy} onEditMedia={media}/>);openEdit();
 fireEvent.change(screen.getByLabelText('内容目标'),{target:{value:'新目标'}});fireEvent.click(screen.getByRole('button',{name:'取消'}));expect(revise).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'改文案内容'}));expect(copy).toHaveBeenCalledOnce();
 fireEvent.click(screen.getByRole('button',{name:'修改任务'}));fireEvent.click(screen.getByRole('button',{name:'改配图'}));expect(media).toHaveBeenCalledOnce();
});
