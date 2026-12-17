// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { WbState } from '@/components/workbench/StatePanel';
import { currentPlanningStep } from './planning-state';
import { authorizedChatTools, planningRequest, planningAdjustmentOptions, planningAdjustmentRequest } from '@gravity/core';
let state: WbState | null;
let error: string | null = null;
const refresh = vi.fn();
const apply = vi.fn();
const send = vi.fn();
let busy = false;
let items: import('@/components/chat/ChatPanel').ChatItem[] = [];
const recomputePlan = vi.fn();
vi.mock('@/components/workbench/useWorkbenchState', () => ({useWorkbenchState: () => ({state,error,refresh,apply})}));
vi.mock('@/components/chat/ChatProvider', () => ({useChat: () => ({send,busy,items,sessions:[]})}));
vi.mock('@/components/chat/ChatPanel', () => ({default: ({onSend,composerActions}: {onSend:(s:string)=>void;composerActions?:import('react').ReactNode}) => <>{composerActions}<button onClick={() => onSend('我更想帮助刚开始创业的人')}>发送回答</button></>}));
vi.mock('./GrowthStrategy', () => ({default: () => <div>完整方向编辑器</div>}));
vi.mock('./ProductDiagnosis', () => ({default: () => <div>完整诊断报告</div>}));
import PositioningPlanning from './PositioningPlanning';
const props = {page:'strategy' as const,tasks:[],onNavigate:vi.fn(),onOpenSettings:vi.fn(),onDiscussDirection:vi.fn(),onViewTasks:vi.fn()};
const product = {kind:'product',id:'p',name:'示例工具',problem:'帮小店整理订单',targetUsers:'店主',scenarios:'营业后',differentiation:'容易操作',pricing:'免费试用',createdAt:1,updatedAt:1} as const;
const diagnosis = {id:'d',profileId:'p',line:'product',summary:'先说清楚适合谁',issues:[],readiness:'ready',createdAt:1} as const;
function base(): WbState {return {line:'product',profile:{...product},diagnosis:null,strategy:null,providerName:'mock',recomputeStatus:null};}
function withStrategy(confirmed=false): WbState {return {...base(),diagnosis:{...diagnosis,issues:[]},strategy:{id:'s',profileId:'p',kind:'product',positioning:'帮小店省下整理订单的时间',personas:['店主'],sellingPoints:[],topicDirections:['真实使用过程'],channelPriority:['xiaohongshu'],goals30d:[],cadence:[],createdAt:1,...(confirmed?{confirmedAt:2}:{})}};}
beforeEach(()=>{vi.clearAllMocks();state=base();error=null;busy=false;items=[];recomputePlan.mockResolvedValue({started:true});(window as any).gravity={workbench:{recomputePlan,staleInfo:vi.fn().mockResolvedValue({strategy:{stale:false}})}};});afterEach(cleanup);
it('当前步骤来自真实档案和策略状态，空壳不能算完成',()=>{
 expect(currentPlanningStep({...base(),profile:{...product,setupStatus:'pending'}})).toBe('profile');
 expect(currentPlanningStep(base())).toBe('analysis');
 expect(currentPlanningStep({...base(),diagnosis:{...diagnosis,issues:[]}})).toBe('direction');
 expect(currentPlanningStep(withStrategy())).toBe('direction');
 expect(currentPlanningStep(withStrategy(true))).toBe('plan');
});
it('打开及回看步骤不生成，不出现一排输入框',()=>{
 const {container}=render(<PositioningPlanning {...props}/>);
 expect(screen.getByRole('button',{name:/看清问题 当前进度/})).toHaveAttribute('aria-current','step');
 fireEvent.click(screen.getByRole('button',{name:/了解情况/}));
 expect(screen.getByText('帮小店整理订单')).toBeInTheDocument();
 expect(container.querySelectorAll('input,textarea')).toHaveLength(0);
 expect(send).not.toHaveBeenCalled();
});
it('诊断在本页开启对话，后续回答携带诊断上下文而非跳走',()=>{
 render(<PositioningPlanning {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:'生成产品诊断'}));
 expect(send).toHaveBeenCalledWith(planningRequest('product','analysis'),[],{page:'diagnosis'});
 expect(props.onNavigate).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'发送回答'}));
 expect(send).toHaveBeenLastCalledWith('我更想帮助刚开始创业的人',[],{page:'diagnosis'});
});
it('旧诊断入口直接展示报告步骤，只有点击详情才挂载报告',()=>{
 state={...base(),diagnosis:{...diagnosis,issues:[]}};
 render(<PositioningPlanning {...props} page="diagnosis"/>);
 expect(screen.queryByText('完整诊断报告')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'查看完整诊断'}));
 expect(screen.getByText('完整诊断报告')).toBeInTheDocument();
});
it('个人在本页选赛道，明确生成定位草案，不自动确认或创建计划',()=>{
 state={...base(),line:'personal',profile:{kind:'personal',id:'p',name:'小林',background:'设计师',strengths:'摄影',interests:'旅行',timeBudgetHoursPerWeek:3,resources:'手机',monetizationGoal:'接单',createdAt:1,updatedAt:1},diagnosis:{...diagnosis,line:'personal',issues:[],trackRecommendations:[{trackId:'photo',trackName:'手机摄影',reason:'可以用现有设备开始',fitScore:90,risks:'需要持续练习'}]}};
 render(<PositioningPlanning {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:'选这个方向，生成定位草案'}));
 expect(send).toHaveBeenCalledWith(planningRequest('personal','direction','手机摄影'),[],{page:'strategy'});
 expect(screen.queryByText('完整诊断报告')).toBeNull();
});
it('方向直接可编辑，完整信息按需打开；确认后进入内容安排',()=>{
 state=withStrategy();const {rerender}=render(<PositioningPlanning {...props}/>);
 expect(screen.queryByText('完整方向编辑器')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'查看完整方向'}));
 expect(screen.getByText('完整方向编辑器')).toBeInTheDocument();
 state=withStrategy(true);rerender(<PositioningPlanning {...props}/>);
 expect(screen.getByRole('button',{name:'一起商量内容安排'})).toBeInTheDocument();
 expect(send).not.toHaveBeenCalled();
});
it('错误可重试，忙碌时不重复发送',()=>{
 busy=true;const {rerender}=render(<PositioningPlanning {...props}/>);
 expect(screen.getByRole('button',{name:'生成产品诊断'})).toBeDisabled();
 state=null;error='读取失败';rerender(<PositioningPlanning {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:/重试/}));expect(refresh).toHaveBeenCalled();
});
it('工作空间 key 更换后回到新空间当前步骤并收起旧对话',()=>{
 const {rerender}=render(<PositioningPlanning key="p" {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:'打开规划对话'}));
 state={...base(),profile:{...product,id:'p2',setupStatus:'pending'}};
 rerender(<PositioningPlanning key="p2" {...props}/>);
 expect(screen.queryByRole('region',{name:'定位与规划对话'})).toBeNull();
 expect(screen.getByRole('button',{name:'开始聊聊'})).toBeInTheDocument();
});
it.each([
 ['product','analysis','diagnose_product'], ['personal','analysis','recommend_tracks'],
 ['product','direction','draft_product_strategy'], ['personal','direction','draft_positioning'],
] as const)('明确的 %s %s 行动能够触发对应工具，不能越权生成内容或计划',(line,action,tool)=>{
 const allowed=authorizedChatTools(planningRequest(line,action,'手机摄影'));
 expect(allowed.has(tool)).toBe(true);
 expect(allowed.has('plan_month')).toBe(false);expect(allowed.has('generate_content')).toBe(false);
});
it.each(['discuss','plan'] as const)('讨论 %s 不开放写入工具',action=>{
 const allowed=authorizedChatTools(planningRequest('product',action));
 expect([...allowed]).toEqual(['read_growth_context','read_metrics','read_help','prepare_content_handoff']);
});

it('直接改定位与渠道，保存保留完整策略且不会自动确认',async()=>{
 state=withStrategy();
 window.gravity.workbench.updateStrategy=vi.fn().mockImplementation(async(_id,draft)=>({...state,strategy:draft}));
 window.gravity.workbench.confirmStrategy=vi.fn();
 render(<PositioningPlanning {...props}/>);
 expect(screen.getByRole('img',{name:'小红书'})).toHaveAttribute('src','./brands/xiaohongshu.png');
 fireEvent.change(screen.getByRole('textbox',{name:'一句话定位'}),{target:{value:'让店主每天少做一小时重复工作'}});
 fireEvent.click(screen.getByRole('button',{name:'抖音'}));
 fireEvent.click(screen.getByRole('button',{name:'提高抖音优先级'}));
 fireEvent.click(screen.getByRole('button',{name:'保存修改'}));
 await waitFor(()=>expect(apply).toHaveBeenCalled());
 expect(window.gravity.workbench.updateStrategy).toHaveBeenCalledWith('s',expect.objectContaining({positioning:'让店主每天少做一小时重复工作',channelPriority:['douyin','xiaohongshu'],sellingPoints:[],cadence:[]}));
 expect(window.gravity.workbench.confirmStrategy).not.toHaveBeenCalled();expect(send).not.toHaveBeenCalled();
});
it('先聊聊请求进入工作台，不在卡片下面偷偷发送',()=>{
 state=withStrategy();render(<PositioningPlanning {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:'想调整，先聊聊'}));
 expect(props.onDiscussDirection).toHaveBeenCalledOnce();expect(send).not.toHaveBeenCalled();
 expect(screen.queryByRole('region',{name:'定位与规划对话'})).toBeNull();
});
it('保存失败保留修改，不能跳去聊天；重试成功后才跳转',async()=>{
 state=withStrategy();window.gravity.workbench.updateStrategy=vi.fn().mockRejectedValueOnce(new Error('暂时离线')).mockImplementation(async(_id,draft)=>({...state,strategy:draft}));
 render(<PositioningPlanning {...props}/>);
 fireEvent.change(screen.getByRole('textbox',{name:'内容方向 1'}),{target:{value:'小店每天的真实经营'}});
 fireEvent.click(screen.getByRole('button',{name:'保存修改后聊聊'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('暂时离线');
 expect(screen.getByRole('textbox',{name:'内容方向 1'})).toHaveValue('小店每天的真实经营');
 expect(props.onDiscussDirection).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'保存修改后聊聊'}));
 await waitFor(()=>expect(props.onDiscussDirection).toHaveBeenCalledOnce());
});
it('直接确认采用绑定当前策略，不创建计划',async()=>{
 state=withStrategy();window.gravity.workbench.confirmStrategy=vi.fn().mockResolvedValue(withStrategy(true));
 render(<PositioningPlanning {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:'确认采用这个方向'}));
 await waitFor(()=>expect(apply).toHaveBeenCalledWith(withStrategy(true)));
 expect(window.gravity.workbench.confirmStrategy).toHaveBeenCalledWith('s');expect(send).not.toHaveBeenCalled();
});
it('其他地方更新方向时不覆盖用户正在输入的修改',()=>{
 state=withStrategy();const {rerender}=render(<PositioningPlanning {...props}/>);
 fireEvent.change(screen.getByRole('textbox',{name:'一句话定位'}),{target:{value:'我的手动修改'}});
 state={...state,strategy:{...state!.strategy!,channelPriority:['douyin']}};
 rerender(<PositioningPlanning {...props}/>);
 expect(screen.getByRole('textbox',{name:'一句话定位'})).toHaveValue('我的手动修改');
 expect(screen.getByRole('button',{name:'保存修改'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'载入最新方向'}));
 expect(screen.getByRole('button',{name:'抖音'})).toHaveAttribute('aria-pressed','true');
});
it.each(['product','personal'] as const)('%s 调整选项只用于讨论，不开放生成写入',line=>{
 for(const option of planningAdjustmentOptions(line)){
  const allowed=authorizedChatTools(planningAdjustmentRequest(line,option.id));
  expect([...allowed]).toEqual(['read_growth_context','read_metrics','read_help','prepare_content_handoff']);
 }
});

it('确认方向后的创建计划直接打开确认流程，并带入当前讨论，不发聊天或自动创建',async()=>{
 state=withStrategy(true);items=[{kind:'user',id:'u',content:'每周两条抖音视频，第一条 10-29'}, {kind:'assistant',id:'a',content:'内容都拍一人一天。'}];
 render(<PositioningPlanning {...props}/>);
 expect(recomputePlan).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'创建计划'}));
 await waitFor(()=>expect(recomputePlan).toHaveBeenCalledWith({profileId:'p',instructions:'我：每周两条抖音视频，第一条 10-29\n\n合伙人：内容都拍一人一天。'}));
 expect(send).not.toHaveBeenCalled();expect(props.onNavigate).not.toHaveBeenCalled();
});
it('规划对话中保留创建与日历入口，忙碌时禁用，打开失败可重试',async()=>{
 state=withStrategy(true);recomputePlan.mockRejectedValueOnce(new Error('连接中断'));
 const view=render(<PositioningPlanning {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:'打开规划对话'}));
 const region=screen.getByLabelText('创建内容计划');expect(region).toHaveTextContent('创建计划');
 fireEvent.click(screen.getByRole('button',{name:'创建计划'}));
 await waitFor(()=>expect(region).toHaveTextContent('连接中断'));
 fireEvent.click(screen.getByRole('button',{name:'创建计划'}));
 await waitFor(()=>expect(recomputePlan).toHaveBeenCalledTimes(2));
 busy=true;view.rerender(<PositioningPlanning {...props}/>);
 expect(screen.getByRole('button',{name:'创建计划'})).toBeDisabled();
});
it('方向未确认不开放创建计划入口',()=>{
 state=withStrategy();render(<PositioningPlanning {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:/安排内容/}));
 expect(screen.queryByRole('button',{name:'创建计划'})).toBeNull();
 expect(recomputePlan).not.toHaveBeenCalled();
});

it('已有任务时直接查看任务，不再次创建',()=>{
 state=withStrategy(true);render(<PositioningPlanning {...props} tasks={[{id:'t'} as import('@gravity/core').PlanTask]}/>);
 fireEvent.click(screen.getByRole('button',{name:'查看任务'}));
 expect(props.onViewTasks).toHaveBeenCalledOnce();expect(recomputePlan).not.toHaveBeenCalled();
});
