// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import GrowthLearningPanel from './GrowthLearningPanel';
import { GROWTH_CAUSES } from '@gravity/core';
const h=vi.hoisted(()=>({state:vi.fn(),adopt:vi.fn(),control:vi.fn(),open:vi.fn(),data:vi.fn()}));
const insight={id:'i',profileId:'p',recordId:'r',createdAt:Date.now(),inputKey:'k',signal:{recordId:'r',title:'独居晚饭',url:'https://www.douyin.com/video/1',views:2500,capturedAt:Date.now(),ageHours:48,accountId:'a',channel:'douyin',format:'video_script',publishedAt:Date.now()-172800000,kind:'early'},sources:[{id:'metrics',kind:'metrics',title:'真实累计表现',text:'2500次播放',capturedAt:Date.now()}],notices:['对照不足'],summary:'读者对做饭方法感兴趣，值得验证。',hypotheses:[{id:'hypothesis_1',title:'真实预算可能有共鸣',explanation:'部分评论询问做法',alternative:'也可能受发布时间影响',evidenceIds:['metrics']}],ideas:[{id:'idea_1',hypothesisId:'hypothesis_1',topic:'一人早餐',audience:'独居新人',hook:'出门前十分钟',outline:['做早餐'],keep:'真实预算',change:'晚饭变早餐'}]};
const state={profileId:'p',enabled:true,running:false,message:'已整理复盘',insights:[insight],followups:[]};
const detailed={...insight,analysisVersion:2,diagnosis:{verdict:'leading_clue',headline:'具体备菜顺序，比泛泛展示晚饭更值得延续',primaryHypothesisId:'hypothesis_1',mechanism:'读者在找能照着做的方法，先验证清晰步骤是否持续得到收藏和追问。',evidence:[{sourceId:'comment',quote:'能分享备菜的顺序吗？',meaning:'这位读者明确需要操作步骤'}],checks:Object.keys(GROWTH_CAUSES).map(cause=>({cause,status:'unknown',finding:'尚缺对应数据，不能确定这个原因',evidenceIds:[],needed:'需补充同条件作品的相关指标'})),nextCheck:'下一条发布48小时后，比较收藏率是否仍高于同类作品'},sources:[...insight.sources,{id:'comment',kind:'comment',title:'原作品读者评论',text:'能分享备菜的顺序吗？',capturedAt:Date.now()}],performance:{views:2500,peerCount:3,rates:[{key:'favorites',label:'收藏率',count:50,rate:.02,baselineRate:.005,peerCount:3}]}};
beforeEach(()=>{vi.resetAllMocks();h.state.mockResolvedValue(state);h.adopt.mockResolvedValue({taskId:'t'});window.gravity={growthLearning:{state:h.state,adopt:h.adopt,control:h.control,onChanged:()=>()=>{}}} as any;});
afterEach(cleanup);
const mount=()=>render(<GrowthLearningPanel profileId="p" active onOpenTask={h.open} onOpenData={h.data}/>);
async function select(){mount();await screen.findByText('独居晚饭');fireEvent.click(screen.getByText('独居晚饭'));fireEvent.click(screen.getByRole('button',{name:'安排这条'}));}
it('先看证据再确认，支持修改选题和日期，只提交一次用户确认',async()=>{
  await select();expect(h.adopt).not.toHaveBeenCalled();expect(screen.getByRole('textbox',{name:'选题'})).toHaveFocus();
  fireEvent.change(screen.getByRole('textbox',{name:'选题'}),{target:{value:'我的十分钟早餐'}});
  fireEvent.change(screen.getByLabelText('安排日期'),{target:{value:'2026-10-30'}});
  fireEvent.click(screen.getByRole('button',{name:'确认并创建任务'}));await screen.findByText('已安排「我的十分钟早餐」。');
  expect(h.adopt).toHaveBeenCalledExactlyOnceWith({profileId:'p',insightId:'i',ideaId:'idea_1',topic:'我的十分钟早餐',date:'2026-10-30',format:'video_script'});
  fireEvent.click(screen.getByRole('button',{name:'打开任务'}));expect(h.open).toHaveBeenCalledWith('t');
});
it('失败保留输入并允许重试，取消不会创建任务',async()=>{
  h.adopt.mockRejectedValueOnce(Error('暂时离线'));await select();fireEvent.change(screen.getByRole('textbox',{name:'选题'}),{target:{value:'自选早餐'}});
  fireEvent.click(screen.getByRole('button',{name:'确认并创建任务'}));await screen.findByRole('alert');expect(screen.getByRole('textbox',{name:'选题'})).toHaveValue('自选早餐');
  fireEvent.click(screen.getByRole('button',{name:'暂不安排'}));expect(screen.queryByRole('textbox',{name:'选题'})).not.toBeInTheDocument();expect(h.adopt).toHaveBeenCalledOnce();
});
it('空状态说明数据入口，暂停明确调用当前空间',async()=>{
  h.state.mockResolvedValue({...state,insights:[]});mount();await screen.findByText('第一份复盘会从已发布的作品开始。');
  fireEvent.click(screen.getByRole('button',{name:'查看作品数据'}));expect(h.data).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'暂停自动复盘'}));await waitFor(()=>expect(h.control).toHaveBeenCalledWith('p','pause'));
});
it('切走或卸载后丢弃迟到数据，加载失败可重读',async()=>{
  h.state.mockRejectedValueOnce(Error('网络暂不可用'));mount();await screen.findByRole('alert');fireEvent.click(screen.getByRole('button',{name:'重新读取'}));await screen.findByText('独居晚饭');expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('默认只看核心结论与证据，完整分析需要主动展开',async()=>{
  h.state.mockResolvedValue({...state,insights:[detailed]});mount();
  expect(await screen.findByText(detailed.diagnosis.headline)).toBeVisible();
  expect(document.querySelector('.gl-evidence-line')).toHaveTextContent('能分享备菜的顺序吗？');
  expect(screen.getByText('2.00%')).not.toBeVisible();
  expect(screen.getByText('平台推荐与观看表现')).not.toBeVisible();
  expect(screen.getByRole('button',{name:'安排这条'})).toBeVisible();
  fireEvent.click(screen.getByText('查看完整分析与制作建议'));
  expect(screen.getByText('2.00%')).toBeVisible();
  expect(screen.getByText(detailed.diagnosis.nextCheck)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'收起'}));
  expect(screen.getByText(detailed.diagnosis.headline)).toBeVisible();expect(screen.queryByText('2.00%')).not.toBeInTheDocument();
});
it('证据不足时明确无法归因，后续选题标为试验',async()=>{
  h.state.mockResolvedValue({...state,insights:[{...detailed,diagnosis:{...detailed.diagnosis,verdict:'insufficient',primaryHypothesisId:null,headline:'目前只知道播放更多，无法确定内容原因'}}]});mount();
  expect(await screen.findByText('目前只知道播放更多，无法确定内容原因')).toBeVisible();
  expect(screen.getByText('下一条先试试')).toBeVisible();
});
