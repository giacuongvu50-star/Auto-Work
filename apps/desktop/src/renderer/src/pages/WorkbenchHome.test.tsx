// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import Workbench, { selectWorkbenchTask } from './Workbench';
import type { PlanTask } from '@gravity/core';
const mocks=vi.hoisted(()=>({state:null as any, guide:null as any, guideError:"", guideNavigate:vi.fn(), send:vi.fn(), switchSession:vi.fn(), navigate:vi.fn(), task:vi.fn()}));
vi.mock('@/components/workbench/useWorkbenchState',()=>({useWorkbenchState:()=>({state:mocks.state,error:null,refresh:vi.fn()})}));
vi.mock('@/components/chat/ChatProvider',()=>({useChat:()=>({busy:false,send:mocks.send,sessions:[{id:'s',title:'之前的讨论'}],switchSession:mocks.switchSession})}));
vi.mock('@/components/workbench/useWorkbenchGuide',()=>({useWorkbenchGuide:()=>({guide:mocks.guide,error:mocks.guideError,loading:false,refresh:vi.fn()})}));
vi.mock('./WorkbenchConversation',()=>({default:(props:any)=><div data-testid="conversation-context">{props.contextTaskId??'无任务上下文'}</div>}));
vi.mock('@/components/workbench/GrowthLearningPanel',()=>({default:()=> <div>作品复盘入口</div>}));
vi.mock('@/components/command/ActivityFeed',()=>({default:()=> <div>真实动态入口</div>}));
const task=(id:string,status:PlanTask['status']='todo'):PlanTask=>({id,planId:'plan',profileId:'p',date:'2026-10-27',channel:'xiaohongshu',topic:`作品 ${id}`,format:'图文' as any,goal:'解释使用过程',status});
const tasks=[task('a','review'),task('b','ready'),task('c','published'),task('d','skipped')];
function mount(){const result=render(<Workbench onNavigate={mocks.navigate} onNavigateTask={mocks.task} onOpenSettings={vi.fn()}/>);const overview=screen.queryByRole('button',{name:'查看任务概览'});if(overview)fireEvent.click(overview);return result;}
beforeEach(()=>{
 vi.clearAllMocks();localStorage.clear();mocks.guide=null;mocks.guideError="";
 mocks.state={line:'product',profile:{id:'p',kind:'product',name:'真实产品',problem:'帮人整理计划',targetUsers:'店主'},strategy:{kind:'product',positioning:'让计划更清楚',confirmedAt:1},providerName:'proxy'};
 window.gravity={plan:{get:vi.fn().mockResolvedValue({plan:{id:'plan',profileId:'p'},tasks}),onEvent:()=>()=>{}},content:{list:vi.fn().mockResolvedValue([])},assets:{list:vi.fn().mockResolvedValue([])},publish:{subscribe:()=>()=>{}},chat:{onEvent:()=>()=>{}}} as any;
});
afterEach(cleanup);
it('展示真实任务和计划进度，审核入口带正确任务，不自动生成',async()=>{
 mount();await screen.findByText('本轮 3 条内容 · 已发布 1 条');
 const decisions=screen.getByRole('complementary',{name:'等你决定'});
 expect(within(decisions).getByText('1 件')).toBeInTheDocument();
 fireEvent.click(within(decisions).getByRole('button',{name:/作品 a/}));
 expect(mocks.task).toHaveBeenCalledWith(tasks[0]);expect(mocks.send).not.toHaveBeenCalled();
 expect(screen.queryByText('增长健康度')).not.toBeInTheDocument();
});
it('想法由用户提交才发送，使用通用对话上下文，保留对话入口',async()=>{
 mount();await screen.findByText('本轮 3 条内容 · 已发布 1 条');
 fireEvent.change(screen.getByRole('textbox',{name:'说说你想做什么'}),{target:{value:'我想拍一段通勤视频'}});
 expect(mocks.send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'发送想法'}));
 expect(mocks.send).toHaveBeenCalledWith('我想拍一段通勤视频',[],{page:'chat'});
 expect(screen.getByTestId('conversation-context')).toHaveTextContent('无任务上下文');
 fireEvent.click(screen.getByRole('button',{name:'查看任务概览'}));await screen.findByRole('textbox',{name:'说说你想做什么'});
});
it('围绕当前作品聊聊传递该任务，但不自动发送请求',async()=>{
 mount();await screen.findByText('本轮 3 条内容 · 已发布 1 条');
 fireEvent.click(screen.getByRole('button',{name:'围绕这件事聊聊'}));
 expect(screen.getByTestId('conversation-context')).toHaveTextContent('a');expect(mocks.send).not.toHaveBeenCalled();
});
it('计划失败时不把未知进度显示成零或全部完成，允许重试',async()=>{
 vi.mocked(window.gravity.plan.get).mockRejectedValueOnce(new Error('离线'));mount();
 await screen.findByText('计划读取失败：离线');expect(screen.queryByText('暂时没有需要你确认的事项，可以继续创作。')).not.toBeInTheDocument();
 expect(screen.getByText('计划进度尚未读取')).toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'重试'}));
 await screen.findByText('本轮 3 条内容 · 已发布 1 条');
});
it('历史对话只切换会话，不重新生成',async()=>{
 mount();await screen.findByText('本轮 3 条内容 · 已发布 1 条');fireEvent.click(screen.getByText('找回之前的对话'));
 fireEvent.click(screen.getByRole('button',{name:'之前的讨论'}));expect(mocks.switchSession).toHaveBeenCalledWith('s');expect(mocks.send).not.toHaveBeenCalled();
});
it('记住进行中的任务，同时排除已发布与跳过任务',()=>{
 expect(selectWorkbenchTask(tasks,'b')?.id).toBe('b');expect(selectWorkbenchTask(tasks,'c')?.id).toBe('a');expect(selectWorkbenchTask([tasks[2],tasks[3]],'' )).toBeUndefined();
});
it('添加媒体后就地显示预览，支持移除和仅发送参考，不提前发送',async()=>{
 const image={id:'img',name:'参考图.png',filePath:'/tmp/ref.png',ext:'png',size:20};
 const video={id:'vid',name:'参考视频.mp4',filePath:'/tmp/ref.mp4',ext:'mp4',size:40};
 window.gravity.chat.pickMedia=vi.fn().mockResolvedValue([image,video]);mount();
 await screen.findByText('本轮 3 条内容 · 已发布 1 条');expect(screen.getByRole('button',{name:'发送想法'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'添加图片或视频'}));await screen.findByRole('img',{name:'参考图片 参考图.png'});
 expect(screen.getByLabelText('预览视频 参考视频.mp4')).toBeInTheDocument();expect(mocks.send).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'移除 参考图.png'}));expect(screen.queryByRole('img',{name:'参考图片 参考图.png'})).toBeNull();
 expect(screen.getByRole('button',{name:'发送想法'})).toBeEnabled();fireEvent.click(screen.getByRole('button',{name:'发送想法'}));
 expect(mocks.send).toHaveBeenCalledWith(expect.stringContaining('一次只问一个问题'),[video],{page:'chat'});
});
it('附件选择失败给出可见错误，取消选择保留输入',async()=>{
 window.gravity.chat.pickMedia=vi.fn().mockRejectedValueOnce(new Error('文件超过限制')).mockResolvedValueOnce([]);mount();await screen.findByText('本轮 3 条内容 · 已发布 1 条');
 fireEvent.change(screen.getByRole('textbox',{name:'说说你想做什么'}),{target:{value:'我想借鉴配色'}});
 fireEvent.click(screen.getByRole('button',{name:'添加图片或视频'}));await screen.findByRole('alert');expect(screen.getByRole('alert')).toHaveTextContent('文件超过限制');
 fireEvent.click(screen.getByRole('button',{name:'添加图片或视频'}));await screen.findByRole('button',{name:'添加图片或视频'});expect(screen.getByRole('textbox',{name:'说说你想做什么'})).toHaveValue('我想借鉴配色');expect(mocks.send).not.toHaveBeenCalled();
});
it('安排显示真实渠道图标和可区分的渠道属性',async()=>{mount();await screen.findByText('本轮 3 条内容 · 已发布 1 条');const rows=document.querySelectorAll('.wb-schedule details');expect(rows).toHaveLength(2);expect(rows[0]).toHaveAttribute('data-channel','xiaohongshu');expect(within(rows[0] as HTMLElement).getByRole('img',{name:'小红书'})).toHaveAttribute('src','./brands/xiaohongshu.png');});
it('快捷建议追加到现有想法，并明确提示尚未发送',async()=>{mount();await screen.findByText('本轮 3 条内容 · 已发布 1 条');const input=screen.getByRole('textbox',{name:'说说你想做什么'});fireEvent.change(input,{target:{value:'保留我的原始想法'}});fireEvent.click(screen.getByRole('button',{name:'介绍我的产品'}));expect(input).toHaveValue('保留我的原始想法\n介绍我的产品');expect(input).toHaveFocus();expect(screen.getByRole('status')).toHaveTextContent('已加入输入框');expect(mocks.send).not.toHaveBeenCalled();});
it('移除参考后可以撤销恢复，不用重新选择文件',async()=>{const item={id:'a',name:'参考.png',filePath:'/tmp/a.png',ext:'png',size:1};window.gravity.chat.pickMedia=vi.fn().mockResolvedValue([item]);mount();await screen.findByText('本轮 3 条内容 · 已发布 1 条');fireEvent.click(screen.getByRole('button',{name:'添加图片或视频'}));await screen.findByRole('img',{name:'参考图片 参考.png'});fireEvent.click(screen.getByRole('button',{name:'移除 参考.png'}));expect(screen.queryByRole('img',{name:'参考图片 参考.png'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'撤销移除'}));expect(screen.getByRole('img',{name:'参考图片 参考.png'})).toBeInTheDocument();expect(mocks.send).not.toHaveBeenCalled();});
it('可以就地展开其余安排并收起',async()=>{vi.mocked(window.gravity.plan.get).mockResolvedValue({plan:{id:'plan',profileId:'p'},tasks:['1','2','3','4','5'].map(id=>task(id))} as any);mount();await screen.findByRole('button',{name:'展开其余 2 项'});expect(document.querySelectorAll('.wb-schedule details')).toHaveLength(3);fireEvent.click(screen.getByRole('button',{name:'展开其余 2 项'}));expect(document.querySelectorAll('.wb-schedule details')).toHaveLength(5);expect(screen.getByRole('button',{name:'收起安排'})).toHaveAttribute('aria-expanded','true');fireEvent.click(screen.getByRole('button',{name:'收起安排'}));expect(document.querySelectorAll('.wb-schedule details')).toHaveLength(3);});

it('定位调整进入工作台后自动打开对话，并清除上一件作品的上下文',async()=>{
 const {rerender}=mount();await screen.findByText('本轮 3 条内容 · 已发布 1 条');
 fireEvent.click(screen.getByRole('button',{name:'围绕这件事聊聊'}));
 expect(screen.getByTestId('conversation-context')).toHaveTextContent('a');
 fireEvent.click(screen.getByRole('button',{name:'查看任务概览'}));
 rerender(<Workbench onNavigate={mocks.navigate} onOpenSettings={vi.fn()} directionDiscussion={{profileId:'p',nonce:1}}/>);
 expect(await screen.findByRole('button',{name:'查看任务概览'})).toBeVisible();
 expect(screen.getByTestId('conversation-context')).toHaveTextContent('无任务上下文');
 expect(mocks.send).not.toHaveBeenCalled();
});

it('工作台沿用真实制作下一步，不把文案审核当作视频完成',async()=>{
 mocks.guide={taskId:'a',stage:'media',title:'分镜已准备好，下一步生成试片',how:'核对分镜后先生成试片，确认后才继续完整片段。',actions:[{kind:'navigate',page:'calendar',taskId:'a',taskStage:'media',label:'继续视频制作'}]};
 render(<Workbench onNavigate={mocks.navigate} onGuideNavigate={mocks.guideNavigate} onOpenSettings={vi.fn()}/>);
 fireEvent.click(screen.getByRole('button',{name:'查看任务概览'}));
 const section=await screen.findByRole('region',{name:'继续当前作品'});
 fireEvent.click(await within(section).findByRole('button',{name:'继续视频制作'}));
 expect(mocks.guideNavigate).toHaveBeenCalledWith(mocks.guide.actions[0]);expect(mocks.send).not.toHaveBeenCalled();
 expect(within(section).queryByText('核对这条作品')).toBeNull();
});
it('下一步读取失败时仍能打开原任务，不展示推测的制作状态',async()=>{
 mocks.guideError='断网';mount();const section=await screen.findByRole('region',{name:'继续当前作品'});
 fireEvent.click(await within(section).findByRole('button',{name:'打开已保存任务'}));expect(mocks.task).toHaveBeenCalledWith(tasks[0]);expect(within(section).getByRole('button',{name:'重新读取下一步'})).toBeTruthy();
});

it('没有计划时从工作台直接创建第一篇并进入该任务',async()=>{
 window.gravity.plan.get=vi.fn().mockResolvedValue(null);
 window.gravity.plan.addTask=vi.fn().mockResolvedValue(task('first'));
 mount();fireEvent.click(await screen.findByRole('button',{name:'直接创建第一篇'}));
 fireEvent.change(screen.getByRole('textbox',{name:'任务选题'}),{target:{value:'雨天窗边的生活记录'}});
 fireEvent.click(screen.getByRole('button',{name:'创建任务'}));
 await screen.findByRole('button',{name:'直接创建第一篇'});
 expect(window.gravity.plan.addTask).toHaveBeenCalledWith(expect.objectContaining({topic:'雨天窗边的生活记录'}));
 expect(mocks.task).toHaveBeenCalledWith(expect.objectContaining({id:'first'}));
 expect(mocks.send).not.toHaveBeenCalled();
});

it('工作台默认保留原有对话，不要求先进入创作模式',()=>{
 render(<Workbench onNavigate={mocks.navigate} onNavigateTask={mocks.task} onOpenSettings={vi.fn()}/>);
 expect(screen.getByTestId('conversation-context')).toBeVisible();
 expect(screen.getByRole('button',{name:'查看任务概览'})).toBeVisible();
 expect(screen.queryByRole('button',{name:'自由创作'})).toBeNull();
});
