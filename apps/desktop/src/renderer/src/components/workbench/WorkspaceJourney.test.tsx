// @vitest-environment jsdom
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import WorkspaceJourney from './WorkspaceJourney';
import {ViewContextProvider} from '../chat/ViewContextProvider';
const read=vi.fn(),off=()=>()=>{};
const task={id:'t',topic:'真实作品',date:'2026-10-21',status:'review',contentId:'c'} as any;
const props={profileId:'p',page:'accounts' as const,tasks:[task],providerMissing:false,busy:false,onNavigate:vi.fn(),onContinue:vi.fn()};
beforeEach(()=>{localStorage.clear();vi.clearAllMocks();read.mockResolvedValue({profileId:'p',stage:'publish',title:'先连接要发布的账号',topic:task.topic,how:'连接后回来继续',actions:[{kind:'navigate',page:'accounts',label:'连接发布账号'}]});Object.defineProperty(window,'gravity',{configurable:true,value:{workbench:{guide:read},chat:{onEvent:off},plan:{onEvent:off},mediaJobs:{onChanged:off}}});});
afterEach(cleanup);
const show=(patch={})=>render(<ViewContextProvider initialPage="accounts"><WorkspaceJourney {...props} {...patch}/></ViewContextProvider>);
it('在账号页保留作品并指出就地继续，不让用户循环跳转',async()=>{show();await screen.findByText('先连接要发布的账号');expect(screen.getByText('当前作品：真实作品')).toBeTruthy();expect(screen.getByText('在本页继续 · 连接发布账号')).toBeTruthy();expect(props.onContinue).not.toHaveBeenCalled();});
it('缺少服务时明确设置入口，不自动触发生成',()=>{show({providerMissing:true,page:'workshop'});fireEvent.click(screen.getByRole('button',{name:'前往设置'}));expect(props.onNavigate).toHaveBeenCalledWith('settings');expect(props.onContinue).not.toHaveBeenCalled();});
it('进度读取失败可重试，不显示假完成状态',async()=>{read.mockRejectedValueOnce(Error('离线')).mockRejectedValueOnce(Error('离线'));show();await screen.findByRole('alert');read.mockResolvedValue({profileId:'p',stage:'published',title:'查看真实反馈',actions:[{kind:'navigate',page:'data',label:'查看反馈'}]});fireEvent.click(screen.getByRole('button',{name:'重新读取进度'}));await screen.findByText('查看真实反馈');fireEvent.click(screen.getByRole('button',{name:'查看反馈'}));expect(props.onContinue).toHaveBeenCalledWith(expect.objectContaining({page:'data'}));});
it('未保存编辑阻止跳转时显示具体恢复提示',async()=>{read.mockResolvedValue({profileId:'p',stage:'media',title:'准备素材',actions:[{kind:'navigate',page:'workshop',label:'制作素材',taskId:'t'}]});props.onContinue.mockImplementationOnce(()=>{throw Error('请先保存当前编辑');});show();fireEvent.click(await screen.findByRole('button',{name:'制作素材'}));expect((await screen.findByRole('alert')).textContent).toContain('请先保存当前编辑');});

it('未完成步骤解释缺项，不跳过真实进度',async()=>{read.mockResolvedValue({profileId:'p',stage:'media',title:'先确认画面',taskId:'t',actions:[{kind:'navigate',page:'workshop',label:'继续制作',taskId:'t'}]});show();await screen.findByText('先确认画面');fireEvent.click(screen.getByRole('button',{name:'发布与反馈：查看所需步骤'}));expect(screen.getByRole('status').textContent).toContain('先确认画面');expect(props.onContinue).not.toHaveBeenCalled();expect(screen.getByRole('button',{name:'完成作品：当前进度'}).closest('li')?.getAttribute('data-progress')).toBe('true');});
it('返回已完成步骤带上当前作品，不改变业务完成状态',async()=>{show();await screen.findByText('先连接要发布的账号');fireEvent.click(screen.getByRole('button',{name:'完成作品：已完成，可返回'}));expect(props.onContinue).toHaveBeenCalledWith(expect.objectContaining({page:'workshop',taskId:'t'}));});
it('审核页就地继续，不再次跳回日历',async()=>{read.mockResolvedValue({profileId:'p',stage:'review',title:'核对作品',taskId:'t',actions:[{kind:'navigate',page:'calendar',label:'核对文案并审核',taskId:'t'}]});show({page:'review'});await screen.findByText('在本页继续 · 核对文案并审核');fireEvent.click(screen.getByRole('button',{name:'完成作品：当前进度'}));expect(props.onContinue).not.toHaveBeenCalled();});

it('当前作品未完成也能显式查看历史反馈，不伪造完成',async()=>{read.mockResolvedValue({profileId:'p',stage:'media',title:'先确认画面',taskId:'t',actions:[{kind:'navigate',page:'workshop',label:'继续制作',taskId:'t'}]});show();await screen.findByText('先确认画面');fireEvent.click(screen.getByRole('button',{name:'发布与反馈：查看所需步骤'}));fireEvent.click(screen.getByRole('button',{name:'查看已有反馈'}));expect(props.onContinue).toHaveBeenCalledWith(expect.objectContaining({page:'data',taskId:'t'}));expect(screen.getByRole('button',{name:'完成作品：当前进度'}).closest('li')?.getAttribute('data-progress')).toBe('true');});

it.each(['data','weekly','calendar','workshop'] as const)('%s 始终突出真实制作进度，不把当前页面误当成完成阶段',async(page)=>{
 read.mockResolvedValue({profileId:'p',stage:'media',title:'成品待确认',taskId:'t',topic:'真实作品',actions:[{kind:'navigate',page:'workshop',label:'查看成品',taskId:'t'}]});
 show({page});await screen.findByText('成品待确认');
 const making=screen.getByRole('button',{name:'完成作品：当前进度'});expect(making.getAttribute('aria-current')).toBe('step');expect(making.closest('li')?.className).toBe('is-current');
 expect(screen.getByRole('button',{name:'发布与反馈：查看所需步骤'}).getAttribute('aria-current')).toBeNull();
 expect(screen.queryByText('当前页面')).toBeNull();expect(props.onContinue).not.toHaveBeenCalled();
});
it('当前页的继续按钮定位制作步骤，不触发生成或丢失编辑',async()=>{
 const target=document.createElement('div');target.dataset.productionTask='t';document.body.appendChild(target);const listener=vi.fn();window.addEventListener('gravity:continue-production',listener);
 read.mockResolvedValue({profileId:'p',stage:'media',title:'分镜已准备',taskId:'t',actions:[{kind:'navigate',page:'calendar',taskStage:'media',label:'继续视频制作',taskId:'t'}]});
 show({page:'calendar',taskId:'t'});fireEvent.click(await screen.findByRole('button',{name:'继续视频制作'}));expect(listener).toHaveBeenCalledTimes(1);expect(props.onContinue).not.toHaveBeenCalled();window.removeEventListener('gravity:continue-production',listener);target.remove();
});
