// @vitest-environment jsdom
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {act,render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import AssistedCreativePanel from './AssistedCreativePanel';
vi.mock('../../video/guided/GuidedVideoPanel',()=>({default:({onMaterials}:any)=><button onClick={onMaterials}>进入素材制作</button>}));
vi.mock('../../assets/CreativeWorksPanel',()=>({default:({onSelected}:any)=><button onClick={()=>onSelected({setId:'s'})}>选择测试参考</button>,WorkChoiceView:()=>null}));
vi.mock('../planning/CreativeHotlistPanel',()=>({default:()=> <div>不应显示的独立榜单</div>,HotEvidenceView:()=>null}));
vi.mock('../../video/reference/ReferenceCreativePanel',()=>({default:()=> <div>专业参数</div>}));
vi.mock('../../images/GeneratedImagePreview',()=>({default:()=> <div>图片成品预览</div>}));
const tasks=[{id:'t',topic:'方案转PPT',format:'note',channel:'xiaohongshu',status:'todo'}] as any;
const plan={title:'有方案，再做展示',body:'自己的案例',shots:[{assetId:'o',heading:'先说需求',caption:'实际截图',reason:'有需求画面'}]};
const draft={id:'brief_d',taskId:'t',kind:'image',referenceId:'r',materialIds:['o'],plan,analysis:{hook:'开头',composition:'构图',rhythm:'层级',selling:'卖点',evidence:['实际证据'],limits:'未分析声音'}};
const guidance={purpose:'account',platform:'xiaohongshu',background:'上班族学做饭',audience:'',goal:'记录过程',resources:'每周两晚',presence:'hands',direction:'record',effect:'result',preferences:''};
const base={guidance,references:[{id:'r',title:'真实参考',filePath:'/ref.png'}],materials:[{id:'o',taskId:'t',title:'自己截图',filePath:'/own.png'}],drafts:[],outputs:[],reviews:[]};
const api={preview:vi.fn().mockResolvedValue({filePath:'/preview.png'}),conversation:vi.fn().mockResolvedValue({id:'new',messages:[]}),state:vi.fn(),jobs:vi.fn(),start:vi.fn(),resume:vi.fn(),review:vi.fn(),importOwn:vi.fn()};
beforeEach(()=>{localStorage.clear();vi.resetAllMocks();api.preview.mockResolvedValue({filePath:'/preview.png'});api.conversation.mockResolvedValue({id:"new",messages:[]});api.state.mockResolvedValue(base);api.jobs.mockResolvedValue([]);api.start.mockResolvedValue({id:'job'});Object.defineProperty(window,'gravity',{configurable:true,value:{creative:api}});});
afterEach(cleanup);
it('无参考也能准备方案，进入页面不会自动付费',async()=>{render(<AssistedCreativePanel kind="image" tasks={tasks}/>);const prepare=await screen.findByRole('button',{name:'帮我准备方案'});expect(screen.queryByText('专业参数')).toBeNull();expect(api.start).not.toHaveBeenCalled();expect((prepare as HTMLButtonElement).disabled).toBe(false);expect(screen.getByText(/无需先找参考作品/)).toBeTruthy();fireEvent.click(prepare);await waitFor(()=>expect(api.start).toHaveBeenCalledWith('t','image','prepare',undefined));expect(api.start).toHaveBeenCalledTimes(1);});
it('推荐方案展示真实素材，用户确认后才启动制作',async()=>{api.state.mockResolvedValue({...base,drafts:[{...draft,guidance}]});render(<AssistedCreativePanel kind="image" tasks={tasks}/>);await screen.findByText('有方案，再做展示');expect(screen.getByAltText('自己截图')).toBeTruthy();expect(api.start).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'就按这个方案制作图片'}));await waitFor(()=>expect(api.start).toHaveBeenCalledWith('t','image','render','brief_d'));});
it('后台中断只继续原任务，不新建付费任务',async()=>{api.jobs.mockResolvedValue([{id:'j',taskId:'t',state:'interrupted',createdAt:1,pages:[{input:{kind:'image'},result:{error:'应用中断'}}]}]);render(<AssistedCreativePanel kind="image" tasks={tasks}/>);fireEvent.click(await screen.findByRole('button',{name:'继续未完成的步骤'}));await waitFor(()=>expect(api.resume).toHaveBeenCalledWith('t','image','j'));expect(api.start).not.toHaveBeenCalled();});
it('简化确认仍不能跳过事实与观看检查',async()=>{api.state.mockResolvedValue({...base,drafts:[{...draft,guidance}],outputs:[{id:'out',tags:['brief:brief_d'],filePath:'/out.png'}]});await act(async()=>{render(<AssistedCreativePanel kind="image" tasks={tasks}/>);});const accept=await screen.findByRole('button',{name:'采用这版，关联任务'});expect((accept as HTMLButtonElement).disabled).toBe(true);fireEvent.click(screen.getByLabelText('内容与真实资料或经历一致，没有虚构事实、身份或效果'));expect((accept as HTMLButtonElement).disabled).toBe(true);fireEvent.click(screen.getByLabelText('我已查看，主体清楚、文字可读'));await waitFor(()=>expect((accept as HTMLButtonElement).disabled).toBe(false));fireEvent.click(accept);await waitFor(()=>expect(api.review).toHaveBeenCalledWith('t','image','out',true,'',['reference','facts','visual','text']));});
it('切换任务只读取，不自动调用创作服务',async()=>{
 render(<AssistedCreativePanel kind="image" tasks={[...tasks,{...tasks[0],id:'t2',topic:'新任务'}]}/>);
 await screen.findByRole('button',{name:'帮我准备方案'});
 fireEvent.click(screen.getByRole('combobox',{name:'图片所属任务'}));
 fireEvent.click(screen.getByRole('option',{name:/新任务/}));
 await waitFor(()=>expect(api.state).toHaveBeenCalledWith('t2','image'));
 expect(api.start).not.toHaveBeenCalled();
});

it('更换作品后旧方案保留查看但禁止直接制作',async()=>{
 api.state.mockResolvedValue({...base,drafts:[{...draft,guidance}]});render(<AssistedCreativePanel kind="image" tasks={tasks}/>);
 const make=await screen.findByRole('button',{name:'就按这个方案制作图片'});expect((make as HTMLButtonElement).disabled).toBe(false);
 fireEvent.click(screen.getByText('选择测试参考'));expect((make as HTMLButtonElement).disabled).toBe(true);
 expect(screen.getByText(/参考作品或借鉴部分已更新/)).toBeTruthy();expect(screen.getByText('有方案，再做展示')).toBeTruthy();expect(api.start).not.toHaveBeenCalled();
});

it('更换已导入参考统一走作品预览，不提供只看标题就准备方案的快捷入口',async()=>{
 api.state.mockResolvedValue({...base,references:[...base.references,{id:'r2',title:'另一段视频',type:'video',filePath:'/ref2.mp4'}],drafts:[{...draft,guidance}]});
 render(<AssistedCreativePanel kind="image" tasks={tasks}/>);await screen.findByText('有方案，再做展示');
 expect(screen.queryByText('以这份参考准备方案')).toBeNull();expect(screen.getByText('选择测试参考')).toBeTruthy();
});

it('自主方案没有虚构的参考拆解，允许制作并仅验收实际内容',async()=>{
 const original={...draft,mode:'original',guidance,referenceId:undefined,analysis:undefined};
 api.state.mockResolvedValue({...base,drafts:[original],outputs:[{id:'out',tags:['brief:brief_d'],filePath:'/out.png'}]});
 render(<AssistedCreativePanel kind="image" tasks={tasks}/>);await screen.findByText('自主创作 · 根据任务和自己的素材编排');
 expect(screen.queryByText('参考原文件')).toBeNull();
 fireEvent.click(screen.getByLabelText('内容与真实资料或经历一致，没有虚构事实、身份或效果'));fireEvent.click(screen.getByLabelText('我已查看，主体清楚、文字可读'));
 fireEvent.click(screen.getByRole('button',{name:'采用这版，关联任务'}));
 await waitFor(()=>expect(api.review).toHaveBeenCalledWith('t','image','out',true,'',['facts','visual','text']));
});

it('旧图片准备错误说明当前阶段，重试原任务且不提配音',async()=>{
 api.jobs.mockResolvedValue([{id:'j',taskId:'t',state:'paused',createdAt:1,message:'拆解或制作单字段不完整，请重新生成',pages:[{input:{kind:'image',action:'prepare'}}]}]);
 render(<AssistedCreativePanel kind="image" tasks={tasks}/>);
 const retry=await screen.findByRole('button',{name:'重试方案准备'});
 expect(screen.getByText('制作方案还没准备完成')).toBeTruthy();expect(screen.getByRole('alert').textContent).toContain('自动核对具体问题');
 expect(screen.getByText(/已完成的素材分析会复用/)).toBeTruthy();expect(screen.queryByText(/配音/)).toBeNull();
 expect(api.resume).not.toHaveBeenCalled();fireEvent.click(retry);await waitFor(()=>expect(api.resume).toHaveBeenCalledWith('t','image','j'));expect(api.start).not.toHaveBeenCalled();
});
it('新错误保留具体素材与字段原因，不用旧笼统信息覆盖',async()=>{
 const message='第2份自有素材 · 素材分析未完成：构图说明缺失。已尝试自动修正一次，请稍后重试';
 api.jobs.mockResolvedValue([{id:'j',taskId:'t',state:'paused',createdAt:1,message,pages:[{input:{kind:'image',action:'prepare'}}]}]);
 render(<AssistedCreativePanel kind="image" tasks={tasks}/>);expect((await screen.findByRole('alert')).textContent).toBe(message);
});
it('图片渲染失败继续制作图片，保留方案且不提示配音',async()=>{
 api.jobs.mockResolvedValue([{id:'j',taskId:'t',state:'paused',createdAt:1,message:'排版失败',pages:[{input:{kind:'image',action:'render'}}]}]);
 render(<AssistedCreativePanel kind="image" tasks={tasks}/>);await screen.findByRole('button',{name:'继续制作图片'});
 expect(screen.getByText('图片制作尚未完成')).toBeTruthy();expect(screen.queryByText(/配音/)).toBeNull();
});


it.each(['hands','voice'])('视频制作恢复按实际配音方式提示（%s）',async(presence)=>{
 api.state.mockResolvedValue({...base,drafts:[{...draft,kind:'video',guidance:{...guidance,presence}}]});
 api.jobs.mockResolvedValue([{id:'j',taskId:'t',state:'paused',createdAt:1,message:'制作失败',pages:[{input:{kind:'video',action:'render'}}]}]);
 render(<AssistedCreativePanel kind="video" tasks={[{...tasks[0],format:'video_script'}]}/>);
 fireEvent.click(screen.getByRole('button',{name:'进入素材制作'}));
 await screen.findByRole('button',{name:'继续制作视频'});
 const feedback=screen.getByText('视频制作尚未完成').parentElement!.textContent;
 expect(feedback!.includes('已保存的配音')).toBe(presence!=='hands');
});

it('制作页只保留已采用的来源，不再提供独立热榜筛选',async()=>{
 api.state.mockResolvedValue({...base,topicEvidence:{direction:{summary:'已确认的创业方向'},reason:'与已有素材相关',sources:[{id:'search_1',title:'公开线索',url:'https://example.com/topic'}]}});
 render(<AssistedCreativePanel kind="image" tasks={tasks}/>);
 await screen.findByText('创作依据 · 本任务采用的选题来源');
 expect(screen.getByText('已确认的创业方向')).toBeTruthy();expect(screen.getByRole('link',{name:'公开线索'}).getAttribute('href')).toBe('https://example.com/topic');
 expect(screen.queryByText('不应显示的独立榜单')).toBeNull();expect(api.start).not.toHaveBeenCalled();
});
it('未采用成品时反馈直接可见，试做和复盘不挤在当前修改区',async()=>{
 api.state.mockResolvedValue({...base,drafts:[{...draft,guidance}],outputs:[{id:'out',tags:['brief:brief_d'],filePath:'/out.png'}]});
 render(<AssistedCreativePanel kind="image" tasks={tasks}/>);await screen.findByRole('heading',{name:'调整效果'});
 expect(screen.queryByText('有哪里不满意？')).toBeNull();expect(screen.queryByText('安排少量试做内容')).toBeNull();expect(screen.queryByText('起号复盘 · 下一条只改一个地方')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'字看不清'}));fireEvent.click(screen.getByRole('button',{name:/少一点字/}));fireEvent.click(screen.getByRole('button',{name:'先看修改方案'}));
 await waitFor(()=>expect(api.review).toHaveBeenCalledWith('t','image','out',false,expect.stringContaining('缩短标题和说明'),[]));
 expect(api.start).toHaveBeenCalledWith('t','image','prepare');
});
it.each(['review','published'])('采用后才安排后续，只有发布后显示复盘（%s）',async(status)=>{
 api.state.mockResolvedValue({...base,drafts:[{...draft,guidance}],outputs:[{id:'out',tags:['brief:brief_d'],filePath:'/out.png'}],reviews:[{id:'r',createdAt:1,body:JSON.stringify({outputId:'out',accepted:true})}]});
 render(<AssistedCreativePanel kind="image" tasks={[{...tasks[0],status}]}/>);await screen.findByText('接下来，安排下一条内容');
 expect(screen.getByText('安排少量试做内容')).toBeTruthy();expect(!!screen.queryByText('起号复盘 · 下一条只改一个地方')).toBe(status==='published');
});
