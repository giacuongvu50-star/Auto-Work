// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import ContentCampaignPanel from './ContentCampaignPanel';
vi.mock('@/components/workbench/GrowthLearningPanel',()=>({default:({recordIds}:any)=><div>复盘作品：{recordIds.join(',')}</div>}));
const h=vi.hoisted(()=>({state:vi.fn(),prepare:vi.fn(),generate:vi.fn(),comments:vi.fn(),resume:vi.fn(),inspect:vi.fn(),open:vi.fn(),changed:vi.fn(),data:vi.fn(),review:vi.fn()}));
const task:any={id:'t',profileId:'p',planId:'plan',channel:'zhihu',format:'article',topic:'外包交付',date:'2026-11-16',status:'review',contentId:'copy'};
const state:any={rootTaskId:'t',rows:[{task,jobs:[],records:[{id:'r',url:'https://zhuanlan.zhihu.com/p/123456789'}]}]};
beforeEach(()=>{vi.resetAllMocks();h.state.mockResolvedValue(state);window.gravity={contentCampaign:h,publish:{resumeExtension:h.resume,inspectExtension:h.inspect}} as any;});
afterEach(cleanup);
async function mount(){render(<ContentCampaignPanel task={task} onOpenTask={h.open} onChanged={h.changed} onOpenData={h.data}/>);fireEvent.click(screen.getByText('多渠道创作、发布与复盘'));await screen.findByText('知乎 · 长文');}
it('binds native comment read to exactly the chosen task and record',async()=>{await mount();fireEvent.click(screen.getByRole('button',{name:'读取评论原话'}));await waitFor(()=>expect(h.comments).toHaveBeenCalledExactlyOnceWith('t','r'));expect(h.resume).not.toHaveBeenCalled();});
it('creates selected independent channel drafts without regenerating the source',async()=>{
  h.prepare.mockResolvedValue({rootTaskId:'t',rows:[...state.rows,{task:{...task,id:'child',channel:'xiaohongshu',format:'note',contentId:undefined,status:'todo'},jobs:[],records:[]}]});h.generate.mockResolvedValue({ok:true});
  await mount();fireEvent.click(screen.getByLabelText('小红书'));fireEvent.click(screen.getByRole('button',{name:'安排并生成所选渠道稿件'}));
  await waitFor(()=>expect(h.generate).toHaveBeenCalledExactlyOnceWith('child'));expect(h.prepare).toHaveBeenCalledWith('t',[expect.objectContaining({channel:'xiaohongshu'})]);
});
it('submitted attempts only expose inspection, not resubmission',async()=>{
  h.state.mockResolvedValue({...state,rows:[{...state.rows[0],jobs:[{id:'job',status:'waiting_user_action',attemptCount:1,payload:{extension:{phase:'unknown',submittedAt:1}}}]}]});
  await mount();expect(screen.queryByRole('button',{name:'继续本渠道发布'})).not.toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'核对本渠道结果'}));await waitFor(()=>expect(h.inspect).toHaveBeenCalledExactlyOnceWith('job'));expect(h.resume).not.toHaveBeenCalled();
});
it('retries only the selected failed channel attempt',async()=>{
  h.state.mockResolvedValue({...state,rows:[{...state.rows[0],jobs:[{id:'failed-job',status:'waiting_user_action',attemptCount:1,lastError:'页面变化',payload:{extension:{phase:'needs_action'}}}]}]});
  await mount();fireEvent.click(screen.getByRole('button',{name:'继续本渠道发布'}));await waitFor(()=>expect(h.resume).toHaveBeenCalledExactlyOnceWith('failed-job'));
});
it('shows exact saved original comments and scopes the next-round review',async()=>{
  h.state.mockResolvedValue({...state,rows:[{...state.rows[0],comments:{capturedAt:Date.now(),complete:false,items:[{id:'c',author:'读者',text:'求一份模板'}]}}]});
  await mount();expect(screen.getByText('求一份模板')).toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'到数据中心复盘'}));expect(h.data).toHaveBeenCalledWith('t',['r']);expect(screen.queryByText('复盘作品：r')).not.toBeInTheDocument();
});

it('navigates immediately to the selected record without generating a review in the task page',async()=>{
  await mount();fireEvent.click(screen.getByRole('button',{name:'到数据中心复盘'}));
  expect(h.data).toHaveBeenCalledWith('t',['r']);expect(h.review).not.toHaveBeenCalled();
});
