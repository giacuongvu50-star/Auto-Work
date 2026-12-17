// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import AccountCoachPanel from './AccountCoachPanel';
const h={state:vi.fn(),run:vi.fn(),saveKnowledge:vi.fn(),completeStep:vi.fn(),automation:vi.fn(),onChanged:vi.fn(),start:vi.fn(),navigate:vi.fn()};
const profile={id:'p',kind:'personal',background:'做过排班表',resources:'自己的截图'} as any;
beforeEach(()=>{localStorage.clear();vi.resetAllMocks();h.state.mockResolvedValue({results:[],knowledge:[],journey:null});h.saveKnowledge.mockResolvedValue('note');h.completeStep.mockResolvedValue({startedAt:1,completed:[0]});Object.defineProperty(window,'gravity',{configurable:true,value:{accountCoach:h}});});
afterEach(cleanup);
const mount=(props={})=>render(<AccountCoachPanel profile={profile} hasTask={false} onStart={h.start} onNavigate={h.navigate} onOpenSettings={()=>{}} {...props}/>);
it('新用户先看到一个下一步，不显示一堆档案字段；现有作品从实际进度继续',async()=>{
 const v=mount();await waitFor(()=>expect(h.state).toHaveBeenCalled());expect(screen.queryAllByRole('textbox')).toHaveLength(0);fireEvent.click(screen.getByRole('button',{name:'从我的经历开始'}));expect(h.start).toHaveBeenCalled();v.unmount();mount({hasTask:true,taskStage:'published'});expect(screen.getByRole('heading',{name:'听听观众在问什么'})).toBeTruthy();
});
it('评论分析可追溯原话，确认收藏和用需求创建任务是不同动作',async()=>{
 const needs={id:'needs_1',action:'needs',createdAt:1,notices:[],sources:[{id:'c1',kind:'comment',title:'原话',text:'有没有模板？',capturedAt:1}],needs:[{category:'practical',summary:'可能需要可修改范例',sourceIds:['c1'],topic:'展示一份排班模板'}]};h.run.mockImplementation(async()=>{h.state.mockResolvedValue({results:[needs],knowledge:[],journey:null});return needs;});mount();fireEvent.click(screen.getByRole('button',{name:'读者反馈'}));fireEvent.click(screen.getByText('补充其他反馈（可选）'));expect(screen.getAllByRole('textbox')).toHaveLength(1);fireEvent.change(screen.getByRole('textbox'),{target:{value:'有没有模板？'}});fireEvent.click(screen.getByRole('button',{name:'分析补充反馈'}));await screen.findByText('可能需要可修改范例');expect(h.saveKnowledge).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认并记住这个需求'}));await waitFor(()=>expect(h.saveKnowledge).toHaveBeenCalledWith(expect.objectContaining({sourceRecordId:'needs_1',body:expect.stringContaining('有没有模板？')})));await screen.findByText(/已存入我的经验/);fireEvent.click(screen.getByRole('button',{name:'围绕这个问题做一条'}));expect(h.start).toHaveBeenCalledWith(expect.objectContaining({ideaSourceId:'needs_1',suggestion:expect.objectContaining({title:'展示一份排班模板'})}));
});
it('合作资料逐步问服务与对象，未提供两个条件前不调用模型',async()=>{
 h.run.mockResolvedValue({id:'outreach',createdAt:1,sources:[],notices:[],outreach:{introduction:'我整理表格',pitch:'想了解需求',followup:'补充实际作品',sourceIds:[]}});mount();fireEvent.click(screen.getByRole('button',{name:'准备合作资料'}));expect(screen.getAllByRole('textbox')).toHaveLength(1);fireEvent.change(screen.getByRole('textbox'),{target:{value:'整理排班表'}});fireEvent.click(screen.getByRole('button',{name:'继续'}));expect(h.run).not.toHaveBeenCalled();expect(screen.getAllByRole('textbox')).toHaveLength(1);fireEvent.change(screen.getByRole('textbox'),{target:{value:'十人小团队'}});fireEvent.click(screen.getByRole('button',{name:'结合我的作品，整理合作草稿'}));await screen.findByText('个人介绍与作品');expect(h.run).toHaveBeenCalledWith(expect.objectContaining({offer:'整理排班表',partner:'十人小团队',action:'outreach'}));expect(h.saveKnowledge).not.toHaveBeenCalled();
});
it('服务失败时保留用户原话和重试入口',async()=>{
 h.run.mockRejectedValue(Error('服务暂不可用'));mount();fireEvent.click(screen.getByRole('button',{name:'读者反馈'}));fireEvent.click(screen.getByText('补充其他反馈（可选）'));fireEvent.change(screen.getByRole('textbox'),{target:{value:'想看具体步骤'}});fireEvent.click(screen.getByRole('button',{name:'分析补充反馈'}));await screen.findByRole('alert');expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('想看具体步骤');expect((screen.getByRole('button',{name:'分析补充反馈'}) as HTMLButtonElement).disabled).toBe(false);
});

it('合作草稿的修改和跟进记录在离开后恢复，且不混入新生成的结果',async()=>{
 const result={id:'outreach_1',action:'outreach',createdAt:1,sources:[],notices:[],outreach:{introduction:'原始介绍',pitch:'原始沟通',followup:'原始跟进',sourceIds:[]}};
 h.state.mockResolvedValue({results:[result],knowledge:[],journey:null});const v=mount();await waitFor(()=>expect(h.state).toHaveBeenCalled());await waitFor(()=>expect(screen.getByRole('button',{name:'准备合作资料'})).toBeTruthy());fireEvent.click(screen.getByRole('button',{name:'准备合作资料'}));await screen.findByDisplayValue('原始介绍');fireEvent.change(screen.getByDisplayValue('原始介绍'),{target:{value:'已经核对的介绍'}});fireEvent.change(screen.getByPlaceholderText(/例如：对方希望/),{target:{value:'已约好看案例'}});v.unmount();mount();await waitFor(()=>expect(h.state).toHaveBeenCalledTimes(2));fireEvent.click(screen.getByRole('button',{name:'准备合作资料'}));await screen.findByDisplayValue('已经核对的介绍');expect(screen.getByDisplayValue('已约好看案例')).toBeTruthy();
});

it('选题与评论直接展示自动结果，默认不要求粘贴，账号恢复入口可达',async()=>{
 h.state.mockResolvedValue({results:[{id:'n',action:'needs',createdAt:1,notices:[],sources:[{id:'c',text:'怎么做？',title:'本人作品',kind:'comment',origin:'platform',capturedAt:1,url:'https://example.com'}],needs:[{category:'practical',summary:'想看操作',topic:'演示操作',sourceIds:['c']}]}],knowledge:[],journey:null,automation:{enabled:true,running:false,topics:{message:'选题已准备好'},comments:{message:'请连接账号',recovery:'accounts'}}});mount();await screen.findByText('自动更新已开启');fireEvent.click(screen.getByRole('button',{name:'读者反馈'}));await screen.findByText('想看操作');expect(screen.getByText('补充其他反馈（可选）').closest('details')!.open).toBe(false);expect(h.run).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'连接或检查账号'}));await waitFor(()=>expect(h.navigate).toHaveBeenCalledWith('accounts'));
});
it('推送更新会刷新当前评论结果；暂停通过实际接口保存',async()=>{
 let changed!:()=>void;h.onChanged.mockImplementation(fn=>{changed=fn;return ()=>{};});const automation={enabled:true,running:false,topics:{message:'已更新'},comments:{message:'正在读取'}};h.state.mockResolvedValue({results:[],knowledge:[],journey:null,automation});mount();await screen.findByText('自动更新已开启');fireEvent.click(screen.getByText('自动更新已开启'));fireEvent.click(screen.getByRole('button',{name:'暂停自动更新'}));await waitFor(()=>expect(h.automation).toHaveBeenCalledWith('p','pause'));h.state.mockResolvedValue({results:[],knowledge:[],journey:null,automation:{...automation,enabled:false}});changed();await screen.findByText('自动更新已暂停');
});
