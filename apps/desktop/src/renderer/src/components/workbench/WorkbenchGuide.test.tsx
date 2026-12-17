// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import WorkbenchGuide from './WorkbenchGuide';
import { deriveWorkbenchGuide } from '@gravity/core';
afterEach(cleanup);
const guide=deriveWorkbenchGuide({line:'product',profile:null,diagnosis:null,strategy:null,tasks:[]});
const props=()=>({guide,error:'',loading:false,busy:false,tasks:[],onRetry:vi.fn(),onAction:vi.fn().mockResolvedValue(undefined),onSelectTask:vi.fn()});
it('进入即提出具体问题，不自动执行工具；回答后可收起旧问题',()=>{
 const p=props();const view=render(<WorkbenchGuide {...p}/>);
 expect(screen.getByText(guide.question)).toBeInTheDocument();expect(p.onAction).not.toHaveBeenCalled();
 view.rerender(<WorkbenchGuide {...p} showQuestion={false}/>);expect(screen.queryByText(guide.question)).not.toBeInTheDocument();
});
it('没想好时提供缩小问题的对话入口',async()=>{
 const p=props();render(<WorkbenchGuide {...p}/>);fireEvent.click(screen.getByRole('button',{name:/从一个问题开始/}));
 await waitFor(()=>expect(p.onAction).toHaveBeenCalledWith(expect.objectContaining({kind:'chat',message:expect.stringContaining('一次只问我一个问题')})));
});
it('当前操作未完成时禁止重复执行，并给出可重试错误',async()=>{
 let reject!:(e:Error)=>void;const p=props();p.onAction.mockImplementation(()=>new Promise((_,r)=>{reject=r;}));render(<WorkbenchGuide {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:/从一个问题开始/}));expect(screen.getByRole('button',{name:/正在处理/})).toBeDisabled();
 reject(new Error('请先保存当前编辑'));await screen.findByRole('alert');expect(screen.getByRole('alert')).toHaveTextContent('请先保存当前编辑');expect(screen.getByRole('button',{name:/从一个问题开始/})).toBeEnabled();
});
it('读取失败不展示错误步骤或可执行旧动作',()=>{
 const p=props();render(<WorkbenchGuide {...p} error="连接中断"/>);expect(screen.queryByText(guide.question)).not.toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'重新读取进度'}));expect(p.onRetry).toHaveBeenCalledOnce();
});
it('示例只供阅读，不自动发送；用户主动请求建议才进入对话',async()=>{
 const p=props();render(<WorkbenchGuide {...p}/>);fireEvent.click(screen.getByText('不知道怎么回答？看个例子'));expect(p.onAction).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'我不确定，请给我建议'}));await waitFor(()=>expect(p.onAction).toHaveBeenCalledWith(expect.objectContaining({kind:'chat',message:expect.stringContaining('不要当作我的真实资料')})));
});
it('只突出一个操作，其余操作在折叠区，仍可主动选择',()=>{
 const p=props();p.guide={...p.guide,actions:[{kind:'chat',label:'确定第一篇',message:'第一篇'},{kind:'chat',label:'生成整月计划',message:'月计划'}]};render(<WorkbenchGuide {...p}/>);
 expect(screen.getByRole('button',{name:/确定第一篇/})).toBeVisible();expect(screen.getByRole('button',{name:'生成整月计划'}).closest('details')).not.toHaveAttribute('open');fireEvent.click(screen.getByText('其他操作'));expect(screen.getByRole('button',{name:'生成整月计划'})).toBeVisible();
});
it('回答之后仍能查看示例和请求帮助',async()=>{
 const p=props();render(<WorkbenchGuide {...p} showQuestion={false}/>);
 fireEvent.click(screen.getByText('不知道怎么回答？看个例子'));
 fireEvent.click(screen.getByRole('button',{name:'我不确定，请给我建议'}));await waitFor(()=>expect(p.onAction).toHaveBeenCalledOnce());
});
it('任一时刻只有一个主行动，策略确认与推荐赛道进入其他操作',()=>{
 const p=props();const view=render(<WorkbenchGuide {...p} guide={{...guide,stage:'strategy',actions:[{kind:'navigate',label:'查看策略',page:'strategy'},{kind:'confirm-strategy',label:'确认策略',strategyId:'s'}]}}/>);
 expect(screen.getByRole('button',{name:/查看策略/})).toBeVisible();
 expect(screen.getByRole('button',{name:'确认策略'}).closest('details')).not.toHaveAttribute('open');
 view.rerender(<WorkbenchGuide {...p} guide={{...guide,stage:'direction',actions:[{kind:'chat',label:'先试经验分享',message:'经验'},{kind:'chat',label:'先试生活记录',message:'生活'}]}}/>);
 expect(screen.getByRole('button',{name:/先试经验分享/})).toBeVisible();
 expect(screen.getByRole('button',{name:'先试生活记录'}).closest('details')).not.toHaveAttribute('open');
});
it('紧凑引导保留问题与主操作，说明展开后仍可获取建议',async()=>{
 const p=props();render(<WorkbenchGuide {...p} compact/>);
 expect(screen.getByText(guide.question)).toBeVisible();
 expect(screen.getByRole('button',{name:/从一个问题开始/})).toBeVisible();
 expect(screen.getByText('查看说明与示例').closest('details')).not.toHaveAttribute('open');
 fireEvent.click(screen.getByText('查看说明与示例'));
 fireEvent.click(screen.getByRole('button',{name:'我不确定，请给我建议'}));
 await waitFor(()=>expect(p.onAction).toHaveBeenCalledOnce());
});
