// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import ProductionVideoJourney from './ProductionVideoJourney';
vi.mock('../reference/ReferenceRegionPicker',()=>({ReferenceRegionPicker:()=>null}));
vi.mock('../guided/GuidedVideoPlayer',()=>({default:()=> <div>试片播放器</div>}));
const api={handoff:vi.fn(),state:vi.fn(),prepare:vi.fn(),start:vi.fn(),receive:vi.fn(),approve:vi.fn(),repairShot:vi.fn(),resume:vi.fn()};
const task={id:'task',format:'video_script',profileId:'profile'} as any;
const prep={id:'prep',executor:'xiangong-h3',referenceId:'ref',status:'ready',version:'version',brief:{intent:'复刻原片动作，不添加上下班故事',duration:24,ratio:'9:16',audio:'native'},script:{understanding:'复刻原片',shots:[{id:'shot',start:0,end:8,initialState:'人位于门内',action:'推门穿过门槛',endState:'进入巷道',sound:{ambience:'脚步',music:''}}]}};
const trial={id:'trial',kind:'trial',status:'succeeded',version:'version',delivered:true,approved:false,reviewStatus:'unavailable',artifact:{sha256:'hash'}};
let state:any;
beforeEach(()=>{localStorage.clear();vi.clearAllMocks();HTMLElement.prototype.scrollIntoView=vi.fn();state={enabled:true,preparation:prep,jobs:[trial],assets:[{id:'asset',filePath:'/sample.mp4',tags:['production-job:trial']}]};api.state.mockImplementation(async()=>state);Object.defineProperty(window,'gravity',{configurable:true,value:{productionVideo:api,creative:{state:vi.fn().mockResolvedValue({references:[{id:'ref',taskId:'task',profileId:'profile',source:'reference',type:'video',filePath:'/reference.mp4',title:'原片'}]})}}});});
afterEach(cleanup);
it('算力不可用时保留已有方案并显示 API，不自动生成',async()=>{
 state.jobs=[];state.routing={policy:'compute-first',computeAvailable:false,apiConfigured:true,nextExecutor:'minimax-api'};
 render(<ProductionVideoJourney task={task} initial={state}/>);
 expect(screen.queryByText(/当前算力不可用，新任务将使用 H3 API/)).toBeNull();
 expect((screen.getByRole('button',{name:'按这版分镜生成试片'}) as HTMLButtonElement).disabled).toBe(false);
 expect(screen.getByDisplayValue(prep.brief.intent)).toBeTruthy();expect(api.start).not.toHaveBeenCalled();expect(api.prepare).not.toHaveBeenCalled();
});
it('自动路由方案恢复时沿用原要求，展示任务实际执行方式',async()=>{
 state.preparation={...prep,executor:'h3-auto'};state.jobs=[{...trial,executor:'minimax-api'}];
 render(<ProductionVideoJourney task={task} initial={state}/>);
 expect(screen.getByDisplayValue(prep.brief.intent)).toBeTruthy();expect(screen.getByText('视频已生成')).toBeTruthy();expect(api.start).not.toHaveBeenCalled();
});
it('恢复成功试片时不自动确认或生成成片，必须明确勾选再点击',async()=>{
 render(<ProductionVideoJourney task={task} initial={state}/>);
 const button=screen.getByRole('button',{name:'确认试片并生成完整片段'}) as HTMLButtonElement;
 expect(button.disabled).toBe(true);expect(api.approve).not.toHaveBeenCalled();expect(api.start).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('checkbox'));expect(button.disabled).toBe(false);fireEvent.click(button);
 await waitFor(()=>expect(api.approve).toHaveBeenCalledWith('task','trial','version',true));
});
it('修改要求会撤销本页确认并禁止确认旧版试片',async()=>{
 render(<ProductionVideoJourney task={task} initial={state}/>);
 fireEvent.click(screen.getByRole('checkbox'));
 fireEvent.change(screen.getByLabelText('这次需要复刻的效果'),{target:{value:'方向应当朝向屋内'}});
 expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
 expect((screen.getByRole('button',{name:'确认试片并生成完整片段'}) as HTMLButtonElement).disabled).toBe(true);
 expect(api.approve).not.toHaveBeenCalled();
});
it('生成完成但没有本地视频时只允许接收，不把生成成功视为已查看',async()=>{
 state.assets=[];state.jobs=[{...trial,delivered:false}];render(<ProductionVideoJourney task={task} initial={state}/>);
 expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'接收并播放试片'}));
 await waitFor(()=>expect(api.receive).toHaveBeenCalledWith('task','trial'));
 expect(api.approve).not.toHaveBeenCalled();
});
it('仅整理方案不会提交视频，重复点击试片按钮由忙碌锁抑制',async()=>{
 state.jobs=[];api.start.mockReturnValue(new Promise(()=>{}));render(<ProductionVideoJourney task={task} initial={state}/>);
 const button=screen.getByRole('button',{name:'按这版分镜生成试片'});
 fireEvent.click(button);fireEvent.click(button);
 expect(api.start).toHaveBeenCalledTimes(1);expect(api.start).toHaveBeenCalledWith('task','prep','version');expect(api.approve).not.toHaveBeenCalled();
});
it('后台准备失败后允许明确重试，新请求键不同于已失败的一次',async()=>{
 state.jobs=[];api.prepare.mockResolvedValue({id:'next',status:'script'});
 const view=render(<ProductionVideoJourney task={task} initial={state}/>);
 fireEvent.click(screen.getByRole('button',{name:/想法与参考/}));
 await screen.findByRole('option',{name:'原片'});
 state={...state,preparation:{...prep,id:'next',status:'failed'}};
 fireEvent.click(screen.getByRole('button',{name:'更新剧本与分镜'}));
 await waitFor(()=>expect(api.prepare).toHaveBeenCalledTimes(1));
 await waitFor(()=>expect((screen.getByRole('button',{name:'更新剧本与分镜'}) as HTMLButtonElement).disabled).toBe(false));
 const first=api.prepare.mock.calls[0][1].requestKey;
 fireEvent.click(screen.getByRole('button',{name:'更新剧本与分镜'}));
 await waitFor(()=>expect(api.prepare).toHaveBeenCalledTimes(2));
 expect(api.prepare.mock.calls[1][1].requestKey).not.toBe(first);view.unmount();
});
it('changing requirements gives an actionable route back, and restoring keeps the paid generation idle',async()=>{
 state.jobs=[];render(<ProductionVideoJourney task={task} initial={state}/>);
 fireEvent.change(screen.getByLabelText('这次需要复刻的效果'),{target:{value:'修改动作'}});
 fireEvent.click(screen.getByRole('button',{name:'返回并更新方案'}));
 expect(screen.getByRole('button',{name:'更新剧本与分镜'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'恢复上次视频参数与想法'}));
 expect(screen.getByDisplayValue(prep.brief.intent)).toBeTruthy();expect(screen.getByRole('button',{name:'按这版分镜生成试片'})).toBeTruthy();expect(api.start).not.toHaveBeenCalled();expect(api.prepare).not.toHaveBeenCalled();
});
it('unsaved creative edits survive reopening the same task and remain unapplied',()=>{
 state.jobs=[];const view=render(<ProductionVideoJourney task={task} initial={state}/>);
 fireEvent.change(screen.getByLabelText('这次需要复刻的效果'),{target:{value:'保留我的未提交修改'}});view.unmount();
 render(<ProductionVideoJourney task={task} initial={state}/>);expect(screen.getByDisplayValue('保留我的未提交修改')).toBeTruthy();expect(screen.getByText('要求已修改，下一步更新分镜')).toBeTruthy();expect(api.prepare).not.toHaveBeenCalled();
});
it('saved final offers an explicit review handoff without publishing',()=>{
 const open=vi.fn();state.jobs=[{...trial,id:'final',kind:'final'}];state.assets=[{filePath:'/final.mp4',tags:['production-job:final']}];
 render(<ProductionVideoJourney task={task} initial={state} onOpenTask={open}/>);fireEvent.click(screen.getByRole('button',{name:'核对作品并准备发布'}));expect(open).toHaveBeenCalledWith('task','/final.mp4');expect(api.start).not.toHaveBeenCalled();expect(api.approve).not.toHaveBeenCalled();
});
it('无参考默认从想法开始，空描述禁用，填写后只整理分镜',async()=>{
 state={enabled:true,preparation:null,jobs:[]};
 vi.mocked(window.gravity.creative.state).mockResolvedValue({references:[]} as any);
 api.prepare.mockResolvedValue({status:'script'});
 render(<ProductionVideoJourney task={task} initial={state}/>);
 const input=screen.getByLabelText('你想拍什么') as HTMLTextAreaElement;
 const button=screen.getByRole('button',{name:'生成剧本与分镜'}) as HTMLButtonElement;
 expect(input.value).toBe('');expect(button.disabled).toBe(true);
 expect(screen.queryByRole('button',{name:'导入参考视频'})).toBeNull();
 fireEvent.change(input,{target:{value:'窗边的成年女孩拿着手机自拍，自然微笑'}});
 expect(button.disabled).toBe(false);fireEvent.click(button);
 await waitFor(()=>expect(api.prepare).toHaveBeenCalledOnce());
 const sent=api.prepare.mock.calls[0][1];
 expect(sent).not.toHaveProperty('referenceId');expect(sent.brief).not.toHaveProperty('referenceRegion');
 expect(sent.brief.intent).toBe(input.value);expect(api.start).not.toHaveBeenCalled();expect(api.approve).not.toHaveBeenCalled();
});
it('参考模式仍需视频，切换两种模式分别保留描述和草稿',async()=>{
 state={enabled:true,preparation:null,jobs:[]};vi.mocked(window.gravity.creative.state).mockResolvedValue({references:[]} as any);
 const view=render(<ProductionVideoJourney task={task} initial={state}/>);
 fireEvent.change(screen.getByLabelText('你想拍什么'),{target:{value:'我的原创故事'}});
 fireEvent.click(screen.getByRole('radio',{name:'参考视频创作'}));
 fireEvent.change(screen.getByLabelText('这次需要复刻的效果'),{target:{value:'只借鉴参考的机位'}});
 expect((screen.getByRole('button',{name:'生成剧本与分镜'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('radio',{name:'从想法开始'}));
 expect(screen.getByDisplayValue('我的原创故事')).toBeTruthy();
 view.unmount();render(<ProductionVideoJourney task={task} initial={state}/>);
 expect((screen.getByRole('radio',{name:'从想法开始'}) as HTMLInputElement).checked).toBe(true);
 expect(screen.getByDisplayValue('我的原创故事')).toBeTruthy();
 fireEvent.click(screen.getByRole('radio',{name:'参考视频创作'}));
 expect(screen.getByDisplayValue('只借鉴参考的机位')).toBeTruthy();
 expect(api.prepare).not.toHaveBeenCalled();
});
it('从参考切换为想法不会提交旧视频或选区，也不能确认旧试片',async()=>{
 state.preparation={...prep,brief:{...prep.brief,referenceRegion:{x:0,y:0,width:.5,height:.5}}};
 api.prepare.mockResolvedValue({status:'script'});
 render(<ProductionVideoJourney task={task} initial={state}/>);
 fireEvent.click(screen.getByRole('checkbox'));
 fireEvent.click(screen.getByRole('button',{name:/想法与参考/}));
 fireEvent.click(screen.getByRole('radio',{name:'从想法开始'}));
 fireEvent.change(screen.getByLabelText('你想拍什么'),{target:{value:'新的原创描述'}});
 fireEvent.click(screen.getByRole('button',{name:'更新剧本与分镜'}));
 await waitFor(()=>expect(api.prepare).toHaveBeenCalledOnce());
 expect(api.prepare.mock.calls[0][1]).not.toHaveProperty('referenceId');
 expect(api.prepare.mock.calls[0][1].brief).not.toHaveProperty('referenceRegion');
 expect(api.approve).not.toHaveBeenCalled();
});
it('恢复无参考方案时，任务已有视频也不自动改成参考模式或让分镜失效',async()=>{
 state={enabled:true,preparation:{...prep,referenceId:undefined,brief:{...prep.brief,intent:'杯子落在桌面'}},jobs:[]};
 render(<ProductionVideoJourney task={task} initial={state}/>);
 await waitFor(()=>expect(window.gravity.creative.state).toHaveBeenCalled());
 expect((screen.getByRole('button',{name:'按这版分镜生成试片'}) as HTMLButtonElement).disabled).toBe(false);
 expect(screen.getByDisplayValue('杯子落在桌面')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'返回并更新方案'})).toBeNull();
});
it('旧版无参考默认草稿不被当成用户的原创描述',()=>{
 state={enabled:true,preparation:null,jobs:[]};
 localStorage.setItem('gravity:workshop:production-draft:profile:task',JSON.stringify({baseVersion:null,intent:'复刻所选参考视频的效果。以原片实际机位、动作方向、人物走向、光影和声音为依据，不额外添加故事背景或未经确认的台词。',referenceId:'',duration:24,ratio:'9:16'}));
 render(<ProductionVideoJourney task={task} initial={state}/>);
 expect((screen.getByLabelText('你想拍什么') as HTMLTextAreaElement).value).toBe('');
 expect((screen.getByRole('button',{name:'生成剧本与分镜'}) as HTMLButtonElement).disabled).toBe(true);
});
it('当前任务决定示例和可选方向，选择只填入描述、不启动生成',async()=>{
 state={enabled:true,preparation:null,jobs:[]};
 const quoteTask={...task,topic:'小程序报价为什么差10倍',angle:'拆成本结构',goal:'解释报价'};
 render(<ProductionVideoJourney task={quoteTask} initial={state}/>);
 const input=screen.getByLabelText('你想拍什么') as HTMLTextAreaElement;
 expect(input.placeholder).toContain(quoteTask.topic);expect(input.placeholder).not.toContain('女孩');
 const option=screen.getByRole('button',{name:/拆解报价组成/});
 fireEvent.click(option);
 expect(input.value).toContain(quoteTask.topic);expect(input.value).toContain(quoteTask.angle);
 expect(option.getAttribute('aria-pressed')).toBe('true');
 expect(api.prepare).not.toHaveBeenCalled();expect(api.start).not.toHaveBeenCalled();
});
it('选择方向不会覆盖自定义内容，允许明确追加',()=>{
 state={enabled:true,preparation:null,jobs:[]};
 render(<ProductionVideoJourney task={{...task,topic:'小程序报价为什么差10倍'}} initial={state}/>);
 const input=screen.getByLabelText('你想拍什么') as HTMLTextAreaElement;
 fireEvent.change(input,{target:{value:'只用我的录屏，不要人物出镜'}});
 fireEvent.click(screen.getByRole('button',{name:/对比不同需求/}));
 expect(input.value).toBe('只用我的录屏，不要人物出镜');
 fireEvent.click(screen.getByRole('button',{name:'追加到当前想法'}));
 expect(input.value).toContain('只用我的录屏，不要人物出镜');expect(input.value).toContain('小程序报价为什么差10倍');
 expect(screen.queryByRole('region',{name:'应用想法'})).toBeNull();expect(api.prepare).not.toHaveBeenCalled();
});
it('保存想法可选择沿用，时长与画幅选择准确提交',async()=>{
 state={enabled:true,preparation:null,jobs:[]};
 vi.mocked(window.gravity.creative.state).mockResolvedValue({references:[],intent:'用实际录屏说明预约流程'} as any);
 api.prepare.mockResolvedValue({status:'script'});
 render(<ProductionVideoJourney task={{...task,topic:'预约功能怎么做'}} initial={state}/>);
 fireEvent.click(await screen.findByRole('button',{name:/沿用已保存的想法/}));
 fireEvent.click(screen.getByRole('button',{name:'30 秒'}));
 expect(screen.queryByLabelText('成片总时长（秒）')).toBeNull();
 fireEvent.click(screen.getByRole('radio',{name:'横屏 16:9'}));
 fireEvent.click(screen.getByRole('button',{name:'生成剧本与分镜'}));
 await waitFor(()=>expect(api.prepare).toHaveBeenCalledOnce());
 expect(api.prepare.mock.calls[0][1].brief).toMatchObject({intent:'用实际录屏说明预约流程',duration:30,ratio:'16:9'});
});
it('原有24秒草稿保留为自定义，时长越界不能提交',()=>{
 state={enabled:true,preparation:null,jobs:[]};
 render(<ProductionVideoJourney task={task} initial={state}/>);
 const seconds=screen.getByLabelText('成片总时长（秒）') as HTMLInputElement;
 expect(seconds.value).toBe('24');
 fireEvent.change(screen.getByLabelText('你想拍什么'),{target:{value:'一段原创视频'}});
 fireEvent.change(seconds,{target:{value:'121'}});
 expect((screen.getByRole('button',{name:'生成剧本与分镜'}) as HTMLButtonElement).disabled).toBe(true);
});

it.each(['different','uncertain'])('动作核对为 %s 时，不能勾选并强行生成成片',verdict=>{
 state.jobs=[{...trial,reviewStatus:verdict,review:{report:{items:[{aspect:'action',verdict,time:1,evidence:'方向不符',repair:'修正方向'}]}}}];
 render(<ProductionVideoJourney task={task} initial={state}/>);
 expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
 expect((screen.getByRole('button',{name:'确认试片并生成完整片段'}) as HTMLButtonElement).disabled).toBe(true);
 expect(api.approve).not.toHaveBeenCalled();
});
it('单镜重做需明确输入并点击，原成片仍能查看',async()=>{
 state.jobs=[{...trial,id:'final',kind:'final'},{...trial,id:'old-final',kind:'final'}];
 state.assets=[{id:'a',filePath:'/final.mp4',tags:['production-job:final']},{id:'b',filePath:'/old.mp4',tags:['production-job:old-final']}];
 render(<ProductionVideoJourney task={task} initial={state}/>);
 expect(api.repairShot).not.toHaveBeenCalled();expect(screen.getByText('查看之前的成片版本')).toBeTruthy();
 fireEvent.click(screen.getByText('只重做一个镜头'));
 const button=screen.getByRole('button',{name:'确认只重做第 1 镜并生成新版'}) as HTMLButtonElement;
 expect(button.disabled).toBe(true);fireEvent.change(screen.getByLabelText('单镜修正要求'),{target:{value:'修正动作方向，保留原片人物'}});
 fireEvent.click(button);await waitFor(()=>expect(api.repairShot).toHaveBeenCalledWith('task','final','version',0,'修正动作方向，保留原片人物',expect.stringMatching(/^desktop-repair:/)));
 expect(api.start).not.toHaveBeenCalled();expect(api.approve).not.toHaveBeenCalled();
});

it('切换到 Wan 会撤销旧试片确认，重新整理时传递 Wan 而非 H3',async()=>{
 (window.gravity.productionVideo as any).services=vi.fn().mockResolvedValue({wan:{available:true,reason:'',checkedAt:0}});
 api.prepare.mockResolvedValue({id:'wan-plan',status:'script'});
 render(<ProductionVideoJourney task={task} initial={state}/>);
 fireEvent.click(screen.getByRole('checkbox'));
 fireEvent.click(screen.getByRole('button',{name:/想法与参考/}));
 fireEvent.change(screen.getByRole('combobox',{name:'视频模型'}),{target:{value:'wan3.0-video'}});
 expect((screen.getByLabelText('分辨率') as HTMLSelectElement).value).toBe('720P');
 await screen.findByRole('option',{name:'原片'});
 fireEvent.click(screen.getByRole('button',{name:'更新剧本与分镜'}));
 await waitFor(()=>expect(api.prepare).toHaveBeenCalledWith('task',expect.objectContaining({brief:expect.objectContaining({modelId:'wan3.0-video',intent:prep.brief.intent})})));
 expect(api.start).not.toHaveBeenCalled();expect(api.approve).not.toHaveBeenCalled();
});
it('Wan 已准备方案能够恢复；服务未就绪时不能提交试片',async()=>{
 state.preparation={...prep,executor:undefined,brief:{...prep.brief,modelId:'wan3.0-video'}};state.jobs=[];
 (window.gravity.productionVideo as any).services=vi.fn().mockResolvedValue({wan:{available:false,reason:'Wan 通道暂不可用',checkedAt:0}});
 const view=render(<ProductionVideoJourney task={task} initial={state}/>);
 expect((screen.getByRole('button',{name:'按这版分镜生成试片'}) as HTMLButtonElement).disabled).toBe(true);
 view.unmount();
 (window.gravity.productionVideo as any).services=vi.fn().mockResolvedValue({wan:{available:true,reason:'',checkedAt:1}});
 render(<ProductionVideoJourney task={task} initial={state}/>);
 await waitFor(()=>expect((screen.getByRole('button',{name:'按这版分镜生成试片'}) as HTMLButtonElement).disabled).toBe(false));
 expect(api.start).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'按这版分镜生成试片'}));
 await waitFor(()=>expect(api.start).toHaveBeenCalledWith('task','prep','version'));
});

it.each(['present','uncertain'])('水印%s仅作提醒，不新增确认门槛',status=>{
 state.jobs=[{...trial,reviewStatus:'different',review:{report:{watermark:{status,evidence:'角标'},items:[]}}}];
 render(<ProductionVideoJourney task={task} initial={state}/>);
 expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false);
 fireEvent.click(screen.getByRole('checkbox'));
 expect((screen.getByRole('button',{name:'确认试片并生成完整片段'}) as HTMLButtonElement).disabled).toBe(false);
});

it('不满意时在试片旁选择修改，沿用原要求和台词，不自动生成视频',async()=>{
 state.preparation={...prep,brief:{...prep.brief,revisions:['保留人物'],confirmedSpeech:[{shot:0,kind:'dialogue',speaker:'我',text:'你好'}]}};
 api.prepare.mockResolvedValue({id:'next',status:'script'});
 render(<ProductionVideoJourney task={task} initial={state}/>);
 await screen.findByRole('option',{name:'原片',hidden:true});
 fireEvent.click(screen.getByRole('button',{name:'效果不满意，修改要求'}));
 expect(screen.getByRole('region',{name:'修改试片要求'})).toBeTruthy();
 expect((screen.getByRole('button',{name:'按这些修改更新分镜'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('checkbox',{name:/按分镜还原动作/}));
 fireEvent.change(screen.getByRole('textbox',{name:'补充具体修改'}),{target:{value:'第2秒走进屋内'}});
 fireEvent.click(screen.getByRole('button',{name:'按这些修改更新分镜'}));
 await waitFor(()=>expect(api.prepare).toHaveBeenCalledTimes(1));
 const sent=api.prepare.mock.calls[0][1];
 expect(sent.referenceId).toBe('ref');expect(sent.brief.intent).toBe(prep.brief.intent);
 expect(sent.brief.confirmedSpeech).toEqual(state.preparation.brief.confirmedSpeech);
 expect(sent.brief.revisions[0]).toBe('保留人物');expect(sent.brief.revisions[1]).toContain('推门穿过门槛');expect(sent.brief.revisions[1]).toContain('第2秒走进屋内');
 expect(api.start).not.toHaveBeenCalled();expect(api.approve).not.toHaveBeenCalled();
});
it('取消试片修改不提交要求',async()=>{
 render(<ProductionVideoJourney task={task} initial={state}/>);
 fireEvent.click(screen.getByRole('button',{name:'效果不满意，修改要求'}));
 fireEvent.change(screen.getByRole('textbox',{name:'补充具体修改'}),{target:{value:'动作慢一点'}});
 fireEvent.click(screen.getByRole('button',{name:'取消修改'}));
 expect(screen.queryByRole('region',{name:'修改试片要求'})).toBeNull();expect(api.prepare).not.toHaveBeenCalled();
});

it('余额失败展示历史原因，点击后才按当前配置恢复原任务',async()=>{
 state.jobs=[{...trial,status:'failed',errorCode:'WAN_PROVIDER_BALANCE',delivered:false}];
 api.resume.mockResolvedValue({});
 render(<ProductionVideoJourney task={task} initial={state}/>);
 expect(screen.getByText(/这是上次失败记录，不代表当前余额/)).toBeTruthy();
 expect(api.resume).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'使用当前配置重试'}));
 await waitFor(()=>expect(api.resume).toHaveBeenCalledWith('task','trial'));
 expect(api.start).not.toHaveBeenCalled();
});
it('台词草稿须经用户编辑确认，确认只重编分镜不提交视频',async()=>{
 state.jobs=[];state.preparation={...prep,script:{...prep.script,speechDrafts:[{shot:0,kind:'voiceover',speaker:'旁白',text:'草稿台词'}]}};
 api.prepare.mockResolvedValue({id:'speech-next',status:'script'});
 render(<ProductionVideoJourney task={task} initial={state}/>);
 expect((screen.getByRole('button',{name:'按这版分镜生成试片'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'修改台词'}));
 fireEvent.change(screen.getByLabelText('第1镜台词原文'),{target:{value:'用户改好的台词'}});
 fireEvent.change(screen.getByLabelText('第1镜说话人'),{target:{value:'讲解员'}});
 fireEvent.click(screen.getByRole('button',{name:'确认全部台词并继续'}));
 await waitFor(()=>expect(api.prepare).toHaveBeenCalledTimes(1));
 expect(api.prepare.mock.calls[0][1].brief).toMatchObject({speechPolicy:'confirmed',confirmedSpeech:[{shot:0,kind:'voiceover',speaker:'讲解员',text:'用户改好的台词'}]});
 expect(api.start).not.toHaveBeenCalled();
});
it('用户可删除全部台词并明确确认无台词，后续不自动重新拟稿',async()=>{
 state.jobs=[];state.preparation={...prep,script:{...prep.script,speechDrafts:[{shot:0,kind:'voiceover',speaker:'旁白',text:'草稿'}]}};
 api.prepare.mockResolvedValue({id:'speech-next',status:'script'});
 render(<ProductionVideoJourney task={task} initial={state}/>);
 fireEvent.click(screen.getByRole('button',{name:'修改台词'}));
 fireEvent.change(screen.getByLabelText('第1镜台词原文'),{target:{value:''}});
 fireEvent.click(screen.getByRole('button',{name:'确认全片无台词并更新分镜'}));
 await waitFor(()=>expect(api.prepare).toHaveBeenCalledTimes(1));
 expect(api.prepare.mock.calls[0][1].brief).toMatchObject({speechPolicy:'confirmed',confirmedSpeech:[]});
});
it('同镜多句草稿全部显示，编辑第二句并确认时不丢失后续对白',async()=>{
 state.jobs=[];const lines=[{shot:0,kind:'dialogue',speaker:'女子',text:'早呀阿姨'},{shot:0,kind:'dialogue',speaker:'老人',text:'早啊'},{shot:0,kind:'dialogue',speaker:'女子',text:'买点早餐'}];
 state.preparation={...prep,script:{...prep.script,speechDrafts:lines}};api.prepare.mockResolvedValue({id:'speech-next',status:'script'});
 render(<ProductionVideoJourney task={task} initial={state}/>);
 fireEvent.click(screen.getByRole('button',{name:'修改台词'}));
 expect(screen.getByLabelText('第1镜第3句台词原文')).toBeTruthy();
 fireEvent.change(screen.getByLabelText('第1镜第2句台词原文'),{target:{value:'早啊，吃了吗'}});
 fireEvent.click(screen.getByRole('button',{name:'确认全部台词并继续'}));await waitFor(()=>expect(api.prepare).toHaveBeenCalledTimes(1));
 expect(api.prepare.mock.calls[0][1].brief.confirmedSpeech).toEqual([lines[0],{...lines[1],text:'早啊，吃了吗'},lines[2]]);
});

it.each(['story','demo'])('新任务默认剧情型，可选择 %s 后只出剧本',async type=>{
 state={enabled:true,preparation:null,jobs:[]};api.prepare.mockResolvedValue({status:'script'});
 render(<ProductionVideoJourney task={task} initial={state}/>);
 expect((screen.getByRole('radio',{name:/剧情型/}) as HTMLInputElement).checked).toBe(true);
 if(type==='demo')fireEvent.click(screen.getByRole('radio',{name:/功能演示型/}));
 fireEvent.change(screen.getByLabelText('你想拍什么'),{target:{value:'演示同款比价'}});
 fireEvent.click(screen.getByRole('button',{name:'只出剧本'}));
 await waitFor(()=>expect(api.prepare).toHaveBeenCalledOnce());
 expect(api.prepare.mock.calls[0][1]).toMatchObject({scope:'screenplay',brief:{scriptType:type}});
});

it('恢复已生成试片的任务时，分镜仍显示已确认对白和听者，即使待确认草稿已清空',()=>{
 const confirmedSpeech=[
  {shot:0,kind:'dialogue',speaker:'阿诚',listener:'小林',text:'薯片，你吃的？'},
  {shot:0,kind:'dialogue',speaker:'小林',listener:'阿诚',text:'不是你藏的？'},
 ];
 state.preparation={...prep,brief:{...prep.brief,confirmedSpeech},script:{...prep.script,speechDrafts:[]}};
 render(<ProductionVideoJourney task={task} initial={state}/>);
 const card=screen.getByText('推门穿过门槛').closest('li')!;
 expect(card.textContent).toContain('生成用对白 · 阿诚 → 小林「薯片，你吃的？」');
 expect(card.textContent).toContain('生成用对白 · 小林 → 阿诚「不是你藏的？」');
});

it('从定稿进入原生创作画布并自动启动生成',async()=>{
 state.jobs=[];state.preparation={...prep,scope:'storyboard'};
 render(<ProductionVideoJourney task={task} initial={state}/>);
 const button=await screen.findByRole('button',{name:'确认剧本与分镜，交给画布自动生成'});
 fireEvent.click(button);
 await waitFor(()=>expect(api.handoff).toHaveBeenCalledWith('task','prep','version','canvas'));
 expect(api.start).not.toHaveBeenCalled();
});

it('逐句试听后显式采用，再恢复原声，交接使用所选文件',async()=>{
 const open=vi.fn();
 state.jobs=[{...trial,id:'final',kind:'final'}];
 const original={id:'origin',profileId:'profile',filePath:'/original.mp4',tags:['production-job:final']};
 const candidate={id:'dub',title:'配音候选',filePath:'/dub.mp4',tags:['preview','voice-original:origin']};
 const adopted={...candidate,id:'adopted_dub',filePath:'/adopted.mp4',tags:['voice-original:origin']};
 state.assets=[original,candidate];
 const adoptVoice=vi.fn().mockResolvedValue(adopted);
 Object.assign(window.gravity.productionVideo,{adoptVoice});
 render(<ProductionVideoJourney task={task} initial={state} onOpenTask={open}/>);
 fireEvent.click(screen.getByText('逐句配音与试听'));
 fireEvent.change(screen.getByLabelText('试听版本'),{target:{value:'dub'}});
 const proceed=screen.getByRole('button',{name:'核对作品并准备发布'}) as HTMLButtonElement;
 expect(proceed.disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'采用当前配音'}));
 await waitFor(()=>expect(proceed.disabled).toBe(false));
 fireEvent.click(proceed);expect(open).toHaveBeenLastCalledWith('task','/adopted.mp4');
 fireEvent.change(screen.getByLabelText('试听版本'),{target:{value:'origin'}});
 fireEvent.click(screen.getByRole('button',{name:'恢复原声'}));
 fireEvent.click(proceed);expect(open).toHaveBeenLastCalledWith('task','/original.mp4');
});
