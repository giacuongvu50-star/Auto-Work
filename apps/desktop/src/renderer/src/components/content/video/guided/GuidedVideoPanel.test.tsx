// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { VideoJourney } from './GuidedVideoPanel';
const task={id:'t',topic:'石像',channel:'douyin',format:'video_script'} as any;
const plan={id:'plan',referenceId:'ref',preference:'慢慢靠近',selection:{start:0,end:6,focus:'camera'},outline:{understanding:'冷灰的采石场',changes:'只借鉴光线',continuity:'石像不动',match:{look:'冷灰',camera:'慢慢靠近',action:'人物不动',limits:'无声'},shots:[{title:'先看见石像',picture:'工人站定，镜头靠近',prompt:'静止'},{title:'看见布带',picture:'布带近景',prompt:'布带'}]},analysis:{limits:'只看采样'},frames:[]};
const api={inspectReference:vi.fn(),draftSpeech:vi.fn(),confirmSpeech:vi.fn(),saveWorkspace:vi.fn(),preview:vi.fn(),state:vi.fn(),plan:vi.fn(),start:vi.fn(),continue:vi.fn(),judge:vi.fn(),review:vi.fn()};
const creative={state:vi.fn(),import:vi.fn(),recommendWorks:vi.fn(),previewWork:vi.fn()};
beforeEach(()=>{vi.clearAllMocks();api.saveWorkspace.mockResolvedValue(undefined);api.judge.mockImplementation(async(_t,_p,jobId,aspect,verdict)=>({jobId,aspect,verdict,sampleAssetId:'sample',sampleHash:'hash',note:''}));api.preview.mockResolvedValue('/preview.webm');creative.state.mockResolvedValue({guidance:{goal:'想要悬疑感'},references:[{id:'ref',taskId:'t',source:'reference',type:'video',title:'原片',filePath:'/ref.mp4',createdAt:1}]});api.state.mockResolvedValue({plan,stale:false,jobs:[]});api.plan.mockResolvedValue(plan);Object.defineProperty(window,'gravity',{configurable:true,value:{creative,guidedVideo:api,mediaJobs:{pause:vi.fn()},video:{composeStory:vi.fn()}}});});
afterEach(cleanup);
it.each([{jobs:[]},{jobs:[{id:'old',state:'failed',pages:[]}]}])('交付的自动试片直接在任务内播放，不显示旧任务失败或触发继续生成：%j',async({jobs})=>{
 api.state.mockResolvedValue({plan,stale:false,jobs,productionTrials:[{id:'delivered',title:'8 秒试片 · 自拍转向巷道',filePath:'/trial.mp4',createdAt:10,body:'待用户确认'}]});
 render(<VideoJourney task={task}/>);
 await screen.findByLabelText('8 秒试片 · 自拍转向巷道');
 expect(api.preview).toHaveBeenCalledWith('t','delivered',undefined);
 expect(screen.queryByText('试片还没有完成')).toBeNull();expect(screen.queryByText('试片尚未开始')).toBeNull();
 expect(screen.queryByRole('button',{name:'重试未完成的试片'})).toBeNull();
 expect(api.start).not.toHaveBeenCalled();expect(api.continue).not.toHaveBeenCalled();
});
it('参考拆解在当前步骤展示，借鉴选择直接进入可编辑想法；不自动改稿或生成视频',async()=>{
 const brief={mode:'audio-video',hasAudio:true,notice:'已分析所选片段',evidence:[{id:'s1',start:0,end:6,picture:'推开门看到巷子',speech:'出门啦',action:'开门',camera:'主观',sound:'开门声',uncertainty:'目的地未知'}],points:[{id:'p1',kind:'opening',title:'动作带出场景',evidenceIds:['s1'],why:'帮助理解空间变化',borrow:'用推门动作带到下一处场景'}]};
 api.inspectReference.mockResolvedValue({referenceId:'ref',selection:plan.selection,brief});
 render(<VideoJourney task={task}/>);
 fireEvent.click(await screen.findByRole('button',{name:'修改参考与要求'}));
 fireEvent.click(screen.getByRole('button',{name:'看看这段参考怎么拍的'}));
 await screen.findByText('动作带出场景');expect(api.inspectReference).toHaveBeenCalledWith('t','ref',plan.selection,false);
 fireEvent.click(screen.getByRole('button',{name:'借鉴：动作带出场景'}));
 const input=screen.getByLabelText('这次想怎么做') as HTMLTextAreaElement;
 expect(input.value).toContain('慢慢靠近');expect(input.value).toContain('用推门动作带到下一处场景');expect(input.value).not.toContain('出门啦');
 expect((screen.getByRole('button',{name:'已加入想法'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.change(input,{target:{value:'只借鉴开门，其余按自己的想法'}});
 expect(input.value).toBe('只借鉴开门，其余按自己的想法');expect(api.plan).not.toHaveBeenCalled();expect(api.start).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'整理脚本与分镜'}));
 await waitFor(()=>expect(api.plan).toHaveBeenCalledTimes(1));
 expect(api.plan.mock.calls[0][2]).toBe('只借鉴开门，其余按自己的想法');
});
it('分析失败保留用户输入与已有分镜',async()=>{
 api.inspectReference.mockRejectedValue(Error('参考拆解未完整返回'));
 render(<VideoJourney task={task}/>);
 fireEvent.click(await screen.findByRole('button',{name:'修改参考与要求'}));
 fireEvent.change(screen.getByLabelText('这次想怎么做'),{target:{value:'自己的出门记录'}});
 fireEvent.click(screen.getByRole('button',{name:'看看这段参考怎么拍的'}));
 await screen.findByText('参考拆解未完整返回');
 expect((screen.getByLabelText('这次想怎么做') as HTMLTextAreaElement).value).toBe('自己的出门记录');
 expect(api.plan).not.toHaveBeenCalled();expect(api.start).not.toHaveBeenCalled();
 expect(screen.getByRole('button',{name:'返回已有分镜'})).toBeTruthy();
});
it('改第二镜后仍展示第二镜、清空意见并给出试片入口，只提交一次',async()=>{
 const next={...plan,id:'changed',outline:{...plan.outline,shots:[plan.outline.shots[0],{...plan.outline.shots[1],picture:'主观视角，走进巷子'}]}};
 api.plan.mockResolvedValue(next);
 render(<VideoJourney task={task}/>);await screen.findByText('工人站定，镜头靠近');
 fireEvent.click(screen.getByText('下一镜'));
 fireEvent.change(screen.getByLabelText('哪里和你想的不一样？'),{target:{value:'第二镜改成主观视角'}});
 fireEvent.click(screen.getByText('只调整方案'));
 await screen.findByText('主观视角，走进巷子');
 expect(screen.getByText('已更新第 2 镜，可查看分镜后开始试片。')).toBeTruthy();
 expect((screen.getByLabelText('哪里和你想的不一样？') as HTMLTextAreaElement).value).toBe('');
 expect(screen.queryByText('只调整方案')).toBeNull();
 expect(screen.getByText('确认分镜，开始 6 秒试片')).toBeTruthy();
 expect(api.plan).toHaveBeenCalledTimes(1);expect(api.start).not.toHaveBeenCalled();
});
it('明确选择调整并做试片时一次点击串联两步，失败或台词待商讨不启动视频',async()=>{
 const next={...plan,id:'updated'};
 api.plan.mockResolvedValueOnce(next).mockRejectedValueOnce(Error('核对未完成')).mockResolvedValueOnce({...next,id:'speech-needed',outline:{...plan.outline,shots:plan.outline.shots.map((s,i)=>({...s,speech:null,speechRequested:i===0}))}});
 api.start.mockResolvedValue({id:'job',state:'running',sampleIndex:0,pages:[{index:0,state:'running'}]});
 const view=render(<VideoJourney task={task}/>);
 fireEvent.change(await screen.findByLabelText('哪里和你想的不一样？'),{target:{value:'镜头慢一点'}});
 fireEvent.click(screen.getByText('调整并做 6 秒试片'));
 await screen.findByRole('heading',{name:'正在把第一个画面做出来'});
 expect(api.plan).toHaveBeenCalledTimes(1);expect(api.start).toHaveBeenCalledWith('t','updated','MiniMax-H3-Lite');
 view.unmount();api.start.mockClear();
 const failed=render(<VideoJourney task={task}/>);
 fireEvent.change(await screen.findByLabelText('哪里和你想的不一样？'),{target:{value:'镜头慢一点'}});
 fireEvent.click(screen.getByText('调整并做 6 秒试片'));
 await screen.findByText('这次修改未能完成，原方案仍保留。');expect(api.start).not.toHaveBeenCalled();
 failed.unmount();
 render(<VideoJourney task={task}/>);
 fireEvent.change(await screen.findByLabelText('哪里和你想的不一样？'),{target:{value:'加一句台词'}});
 fireEvent.click(screen.getByText('调整并做 6 秒试片'));
 await screen.findByLabelText('这句想表达什么？');
 expect(screen.getByText('分镜已更新；这镜需要先聊台词，再决定是否做试片。')).toBeTruthy();
 expect(api.start).not.toHaveBeenCalled();
});
it('调整被核对退回时在本步骤说明未生效，保留意见和旧稿，不伪装成功',async()=>{
 api.plan.mockRejectedValueOnce(Error('镜头偏离创作要求：动作顺序尚未对齐；已自动重试一次。'));
 render(<VideoJourney task={task}/>);
 fireEvent.change(await screen.findByLabelText('哪里和你想的不一样？'),{target:{value:'第二镜改成主观视角'}});
 fireEvent.click(screen.getByText('只调整方案'));
 const message=await screen.findByText('这次修改未能完成，原方案仍保留。');
 expect(message.closest('section')?.querySelector('#guided-plan-feedback')).toBeTruthy();
 expect((screen.getByLabelText('哪里和你想的不一样？') as HTMLTextAreaElement).value).toBe('第二镜改成主观视角');
 expect(screen.getByText('工人站定，镜头靠近')).toBeTruthy();
 expect(api.start).not.toHaveBeenCalled();expect(api.plan).toHaveBeenCalledTimes(1);
});
it('重新选中刚应用过的同一句时不再要求重复调整，直接可开始试片',async()=>{
 api.state.mockResolvedValue({plan:{...plan,latestFeedback:'人物不要走动'},stale:false,jobs:[]});
 render(<VideoJourney task={task}/>);
 fireEvent.change(await screen.findByLabelText('哪里和你想的不一样？'),{target:{value:'人物不要走动'}});
 expect(screen.queryByText('只调整方案')).toBeNull();
 expect(screen.getByText('这条意见已经应用，可以直接开始试片。')).toBeTruthy();
 expect(screen.getByText('确认分镜，开始 6 秒试片')).toBeTruthy();expect(api.plan).not.toHaveBeenCalled();
});
it('台词先聊意思再拟候选，允许直接改字，明确确认后才保存；不生成视频',async()=>{
 const state={id:'speech-draft',brief:{idea:'只说出门，不交代去哪',tone:'casual',kind:'dialogue'},options:['出门啦。','走，出去啦。'],status:'draft',text:''};
 const draft={...plan,speechStates:{0:state}};
 api.draftSpeech.mockResolvedValue(draft);
 api.confirmSpeech.mockImplementation(async(_t,_p,_shot,_id,text)=>({...draft,speechConfirmed:[0],speechStates:{0:{...state,status:'confirmed',text}},outline:{...plan.outline,shots:[{...plan.outline.shots[0],speech:{kind:'dialogue',speaker:'记录者',text}},plan.outline.shots[1]]}}));
 render(<VideoJourney task={task}/>);
 fireEvent.click(await screen.findByText('聊聊这镜的台词'));
 expect((screen.getByText('按这个意思拟两句') as HTMLButtonElement).disabled).toBe(true);
 fireEvent.change(screen.getByLabelText('这句想表达什么？'),{target:{value:state.brief.idea}});
 expect(api.draftSpeech).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('按这个意思拟两句'));
 await screen.findByRole('button',{name:'说法 1 出门啦。'});
 expect(api.confirmSpeech).not.toHaveBeenCalled();expect(api.plan).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'说法 1 出门啦。'}));
 fireEvent.change(screen.getByLabelText('台词（可以直接改）'),{target:{value:'走吧，出门了。'}});
 fireEvent.click(screen.getByText('就用这句'));
 await screen.findByText('已确认台词 · 声音待制作');
 expect(api.confirmSpeech).toHaveBeenCalledWith('t','plan',0,'speech-draft','走吧，出门了。');
 expect(api.start).not.toHaveBeenCalled();expect(api.continue).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('下一镜'));expect(screen.queryByText('走吧，出门了。')).toBeNull();
 fireEvent.click(screen.getByText('上一镜'));fireEvent.click(screen.getByText('再聊聊这句'));
 expect((screen.getByLabelText('这句想表达什么？') as HTMLTextAreaElement).value).toBe(state.brief.idea);
});
it('改了台词意思须重新拟句，失败保留想法，候选不自动写入脚本',async()=>{
 const state={id:'draft',brief:{idea:'说出门',tone:'casual',kind:'dialogue'},options:['出门啦。'],status:'draft',text:''};
 api.state.mockResolvedValue({plan:{...plan,speechStates:{0:state}},stale:false,jobs:[]});
 api.draftSpeech.mockRejectedValue(Error('服务不可用'));
 render(<VideoJourney task={task}/>);
 fireEvent.click(await screen.findByRole('button',{name:'说法 1 出门啦。'}));
 fireEvent.change(screen.getByLabelText('这句想表达什么？'),{target:{value:'只想说走吧'}});
 expect((screen.getByText('就用这句') as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByText('按这个意思再改改'));
 await waitFor(()=>expect(api.draftSpeech).toHaveBeenCalledTimes(1));
 await waitFor(()=>expect((screen.getByLabelText('这句想表达什么？') as HTMLTextAreaElement).disabled).toBe(false));
 expect((screen.getByLabelText('这句想表达什么？') as HTMLTextAreaElement).value).toBe('只想说走吧');
 expect(api.confirmSpeech).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'参考与想法'}));fireEvent.click(screen.getByRole('button',{name:'确认脚本与分镜'}));
 expect((screen.getByLabelText('这句想表达什么？') as HTMLTextAreaElement).value).toBe('只想说走吧');
});
it('保存慢时第一次点击立即反馈，连点不重复提交，完成后聚焦新方案',async()=>{
 let saved!:()=>void,planned!:(value:any)=>void;
 api.saveWorkspace.mockImplementation(()=>new Promise<void>(resolve=>{saved=resolve;}));
 api.plan.mockImplementation(()=>new Promise(resolve=>{planned=resolve;}));
 render(<VideoJourney task={task}/>);
 fireEvent.change(await screen.findByLabelText('哪里和你想的不一样？'),{target:{value:'第2镜只调整机位，保留台词'}});
 const button=screen.getByRole('button',{name:'只调整方案'});
 fireEvent.click(button);
 expect(button.textContent).toContain('正在调整方案');expect(button.getAttribute('aria-busy')).toBe('true');
 expect((button as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(button);expect(api.plan).not.toHaveBeenCalled();
 await waitFor(()=>expect(saved).toBeTypeOf('function'));
 await act(async()=>saved());
 await waitFor(()=>expect(api.plan).toHaveBeenCalledTimes(1));
 fireEvent.click(button);expect(api.plan).toHaveBeenCalledTimes(1);
 api.saveWorkspace.mockResolvedValue(undefined);
 await act(async()=>planned({...plan,id:'updated',outline:{...plan.outline,changes:'只调整第2镜的机位'}}));
 expect(document.activeElement).toBe(screen.getByRole('heading',{name:'确认脚本与分镜'}));
 expect(screen.getByText('只调整第2镜的机位')).toBeTruthy();
 expect(api.start).not.toHaveBeenCalled();
});
it('保存失败不悄悄继续生成，保留意见并恢复按钮',async()=>{
 api.saveWorkspace.mockRejectedValue(Error('离线'));
 render(<VideoJourney task={task}/>);
 fireEvent.change(await screen.findByLabelText('哪里和你想的不一样？'),{target:{value:'加一句台词'}});
 fireEvent.click(screen.getByRole('button',{name:'只调整方案'}));
 await screen.findByText('修改意见暂未保存，请重试。输入仍保留在当前页面。');
 expect((screen.getByLabelText('哪里和你想的不一样？') as HTMLTextAreaElement).value).toBe('加一句台词');
 expect((screen.getByRole('button',{name:'只调整方案'}) as HTMLButtonElement).disabled).toBe(false);
 expect(api.plan).not.toHaveBeenCalled();
});
it('顶部步骤可往返，未开始的阶段说明条件且切换不生成、不丢输入',async()=>{
 render(<VideoJourney task={task}/>);
 fireEvent.change(await screen.findByLabelText('哪里和你想的不一样？'),{target:{value:'第1镜加一句台词'}});
 fireEvent.click(screen.getByRole('button',{name:'参考与想法'}));
 expect(screen.getByLabelText('这次想怎么做')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'完整制作'}));
 expect(screen.getByText('先完成试片并确认三项画面效果，再制作其余镜头。')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'拼接并保存完整视频'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'看试片'}));
 expect(screen.getByRole('heading',{name:'试片尚未开始'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'确认脚本与分镜'}));
 expect((screen.getByLabelText('哪里和你想的不一样？') as HTMLTextAreaElement).value).toBe('第1镜加一句台词');
 expect(api.start).not.toHaveBeenCalled();expect(api.continue).not.toHaveBeenCalled();expect(api.plan).not.toHaveBeenCalled();
});
it('后台生成中仍可查看各步骤，修改与重复生成保持禁用',async()=>{
 api.state.mockResolvedValue({plan,stale:false,jobs:[{id:'job',state:'running',sampleIndex:0,pages:[{index:0,state:'running'},{index:1,state:'queued'}]}]});
 render(<VideoJourney task={task}/>);await screen.findByRole('heading',{name:'正在把第一个画面做出来'});
 fireEvent.click(screen.getByRole('button',{name:'参考与想法'}));
 expect((screen.getByLabelText('这次想怎么做') as HTMLTextAreaElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'确认脚本与分镜'}));
 expect(screen.getByText('工人站定，镜头靠近')).toBeTruthy();
 expect((screen.getByLabelText('哪里和你想的不一样？') as HTMLTextAreaElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'完整制作'}));
 expect(screen.getByText('制作中')).toBeTruthy();expect(api.start).not.toHaveBeenCalled();expect(api.continue).not.toHaveBeenCalled();
});
it('镜头单列实际台词，翻页不把前一镜台词带过来，并明确尚无音频',async()=>{
 api.state.mockResolvedValue({plan:{...plan,outline:{...plan.outline,shots:[{...plan.outline.shots[0],speech:{kind:'dialogue',speaker:'记录者',text:'走吧，今天也出去看看。'}},{...plan.outline.shots[1],speech:null}]}},stale:false,jobs:[]});
 render(<VideoJourney task={task}/>);
 expect(await screen.findByText('走吧，今天也出去看看。')).toBeTruthy();expect(screen.getByText('旧稿台词，尚未与你确认想法')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'下一镜'}));
 expect(screen.queryByText('走吧，今天也出去看看。')).toBeNull();expect(screen.getByText('本镜未安排台词。')).toBeTruthy();
});
it('失败或中断的试片不再显示仍在制作，也不自动重试',async()=>{
 api.state.mockResolvedValue({plan,stale:false,jobs:[{id:'job',state:'interrupted',sampleIndex:0,pages:[{index:0,state:'failed'},{index:1,state:'queued'}],message:'连接暂不可用'}]});
 render(<VideoJourney task={task}/>);
 expect(await screen.findByRole('heading',{name:'试片还没有完成'})).toBeTruthy();
 expect(screen.queryByRole('heading',{name:'正在把第一个画面做出来'})).toBeNull();
 expect(api.start).not.toHaveBeenCalled();expect(api.continue).not.toHaveBeenCalled();
});
it('旧启动限制取消，旧失败队列可重试且显示成功阶段规则',async()=>{
 const error='已达到本任务生成次数上限，后续请求已停止。';
 const job={id:'job',state:'paused',sampleIndex:0,pages:[{index:0,state:'failed',result:{ok:false,error}},{index:1,state:'queued'}],message:'试片未完成；其余镜头尚未生成。'};
 api.state.mockResolvedValue({plan,stale:false,jobs:[job]});api.continue.mockResolvedValue(job);
 (window.gravity as any).generationBudget={get:vi.fn().mockResolvedValue({limits:{image:18,repair:9,video:3},used:{image:0,repair:0,video:3}})};
 render(<VideoJourney task={task}/>);
 expect(await screen.findByText(/该限制已取消/)).toBeTruthy();
 expect(await screen.findByText(/每版试片成功交付计 1 次/)).toBeTruthy();
 expect(screen.queryByText('继续未完成的镜头')).toBeNull();
 expect(api.continue).not.toHaveBeenCalled();expect(api.start).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'重试未完成的试片'}));
 await waitFor(()=>expect(api.continue).toHaveBeenCalledWith('t','plan','job',false));
 expect(screen.getByText(/该限制已取消/)).toBeTruthy();
});
it('恢复方案只展示一个镜头和一个输入，点击确认之前不生成',async()=>{
 render(<VideoJourney task={task}/>);await screen.findByText('工人站定，镜头靠近');
 expect(screen.queryByText('布带近景')).toBeNull();expect(screen.getAllByRole('textbox')).toHaveLength(1);expect(api.start).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('下一镜'));expect(screen.getByText('布带近景')).toBeTruthy();
 fireEvent.change(screen.getByLabelText('哪里和你想的不一样？'),{target:{value:'人物不要走动'}});
 expect(screen.queryByText('确认分镜，开始 6 秒试片')).toBeNull();fireEvent.click(screen.getByText('只调整方案'));
 await waitFor(()=>expect(api.plan).toHaveBeenCalledWith('t','ref','慢慢靠近','plan','人物不要走动',plan.selection));expect(api.start).not.toHaveBeenCalled();
});
it('人工逐项认可不依赖播放事件，有未发送意见时不能继续付费生成',async()=>{
 api.state.mockResolvedValue({plan,stale:false,jobs:[{id:'job',state:'paused',sampleIndex:0,pages:[{index:0,state:'succeeded',result:{ok:true,assetId:'sample',filePath:'/sample.mp4'}},{index:1,state:'queued'}]}]});
 render(<VideoJourney task={task}/>);const button=await screen.findByText('这个感觉对了，继续其余镜头');expect((button as HTMLButtonElement).disabled).toBe(true);
 expect((screen.getByText('接近这个效果') as HTMLButtonElement).disabled).toBe(false);
 expect((screen.getByText('这里还不够像') as HTMLButtonElement).disabled).toBe(false);
 for(let i=0;i<3;i++){fireEvent.click(screen.getByText('接近这个效果'));await waitFor(()=>expect(api.judge).toHaveBeenCalledTimes(i+1));await waitFor(()=>expect((screen.getByText('接近这个效果') as HTMLButtonElement).disabled).toBe(false));}
 await waitFor(()=>expect((button as HTMLButtonElement).disabled).toBe(false));
 const input=screen.getByLabelText('想改哪里？说一句就好');fireEvent.change(input,{target:{value:'再慢点'}});expect((button as HTMLButtonElement).disabled).toBe(true);
 fireEvent.change(input,{target:{value:''}});fireEvent.click(button);await waitFor(()=>expect(api.continue).toHaveBeenCalledWith('t','plan','job',true));expect(api.start).not.toHaveBeenCalled();
});
it('没有旧方案和任务参考时才找参考，不自动搜索或制作',async()=>{
 creative.state.mockResolvedValue({guidance:{goal:'想要悬疑感'},references:[]});
 api.state.mockResolvedValue({stale:false,jobs:[]});render(<VideoJourney task={task}/>);
 await screen.findByText('有没有一条视频，让你觉得“就想要这种感觉”？');expect(screen.queryByLabelText('哪里和你想的不一样？')).toBeNull();expect(api.plan).not.toHaveBeenCalled();
});
it('回看方案不会清空各阶段意见，回到参考带回已有偏好',async()=>{
 render(<VideoJourney task={task}/>);const input=await screen.findByLabelText('哪里和你想的不一样？');
 fireEvent.change(input,{target:{value:'人物保持不动'}});
 fireEvent.click(screen.getByText('修改参考与要求'));
 expect((screen.getByLabelText('这次想怎么做') as HTMLTextAreaElement).value).toBe('慢慢靠近');
 fireEvent.change(screen.getByLabelText('这次想怎么做'),{target:{value:'不要红眼特效'}});
 expect((screen.getByLabelText('这次想怎么做') as HTMLTextAreaElement).value).toBe('不要红眼特效');
 fireEvent.click(screen.getByText('返回已有分镜'));
 expect((screen.getByText('只调整方案') as HTMLButtonElement).disabled).toBe(true);
 expect(api.plan).not.toHaveBeenCalled();
});
it('填写试片意见后回看方案再返回，仍保留意见且不能绕过它继续生成',async()=>{
 const job={id:'job',state:'paused',sampleIndex:0,pages:[{index:0,state:'succeeded',result:{ok:true,assetId:'sample',filePath:'/sample.mp4'}},{index:1,state:'queued'}]};
 api.state.mockResolvedValue({plan,stale:false,jobs:[job]});api.start.mockResolvedValue(job);
 render(<VideoJourney task={task}/>);const input=await screen.findByLabelText('想改哪里？说一句就好');
 fireEvent.change(input,{target:{value:'不要走动'}});fireEvent.click(screen.getByText('回看镜头方案'));
 fireEvent.click(screen.getByText('回到这版试片'));
 await screen.findByLabelText('想改哪里？说一句就好');
 expect((screen.getByLabelText('想改哪里？说一句就好') as HTMLTextAreaElement).value).toBe('不要走动');
 expect((screen.getByText('这个感觉对了，继续其余镜头') as HTMLButtonElement).disabled).toBe(true);
});
it('提交偏好成功后回到偏好步骤仍可继续编辑已确认文字',async()=>{
 render(<VideoJourney task={task}/>);await screen.findByText('修改参考与要求');
 fireEvent.click(screen.getByText('修改参考与要求'));
 fireEvent.click(screen.getByText('整理脚本与分镜'));
 await screen.findByRole('heading',{name:'确认脚本与分镜'});
 fireEvent.click(screen.getByText('修改参考与要求'));
 expect((screen.getByLabelText('这次想怎么做') as HTMLTextAreaElement).value).toBe('慢慢靠近');
});
it('生成前展示本镜实际发送的参考图，切换镜头同步更新',async()=>{
 api.state.mockResolvedValue({plan:{...plan,referenceImages:[{time:0,path:'/composition.png'},{time:3,path:'/detail.png'}],outline:{...plan.outline,shots:plan.outline.shots.map((s,i)=>({...s,referenceFrameTimes:i?[3]:[0,3]}))}},stale:false,jobs:[]});
 render(<VideoJourney task={task}/>);
 const image=await screen.findByAltText('将发送的构图参考图');expect(image.getAttribute('src')).toContain('composition.png');
 expect(screen.getByAltText('将发送的外观参考图').getAttribute('src')).toContain('detail.png');
 expect(api.start).not.toHaveBeenCalled();fireEvent.click(screen.getByText('下一镜'));
 expect(screen.getByAltText('将发送的构图参考图').getAttribute('src')).toContain('detail.png');expect(screen.queryByAltText('将发送的外观参考图')).toBeNull();
});

it('官方候选在App内展示受限播放器，换组关闭旧播放',async()=>{
 creative.state.mockResolvedValue({guidance:{goal:'想要悬疑感'},references:[]});
 api.state.mockResolvedValue({stale:false,jobs:[]});
 creative.recommendWorks.mockResolvedValue({id:'set',items:[{work:{id:'work',title:'参考作品',author:'作者'},fit:'镜头相似'}],notices:[]});
 creative.previewWork.mockResolvedValue({id:'work',embedUrl:'https://open.douyin.com/player/video?vid=7471252140422401337&autoplay=0'});
 render(<VideoJourney task={task}/>);fireEvent.click(await screen.findByText('帮我找参考'));fireEvent.click(screen.getByText('根据这个任务找参考'));
 fireEvent.click(await screen.findByText('在这里看这条视频'));
 const frame=await screen.findByTitle('抖音参考视频');expect(frame.getAttribute('src')).toContain('open.douyin.com/player/video');expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
 expect(creative.import).not.toHaveBeenCalled();fireEvent.click(screen.getByText('再找一组参考'));await waitFor(()=>expect(screen.queryByTitle('抖音参考视频')).toBeNull());
});

it('任务已有完整视频时直接沿用，不重复导入或确认观看，创作想法带到偏好',async()=>{
 api.state.mockResolvedValue({stale:false,jobs:[]});
 creative.state.mockResolvedValue({guidance:{goal:'复刻下方版本'},intent:'复刻下方 astra+seedance 版本，保留环境声',references:[{id:'ref',taskId:'t',source:'reference',type:'video',title:'完整原片',filePath:'/ref.mp4',createdAt:1}]});
 const {container}=render(<VideoJourney task={task}/>);
 await screen.findByLabelText('这次想怎么做');
 expect((screen.getByLabelText('这次想怎么做') as HTMLTextAreaElement).value).toBe('复刻下方 astra+seedance 版本，保留环境声');
 expect(screen.queryByText('我有视频文件')).toBeNull();
 expect(screen.queryByText('看过了，就聊这条')).toBeNull();
 expect(creative.import).not.toHaveBeenCalled();expect(api.plan).not.toHaveBeenCalled();
 await waitFor(()=>expect(container.querySelector('video')).toBeTruthy());
 const video=container.querySelector('video')!;
 Object.defineProperty(video,'duration',{configurable:true,value:30});fireEvent.loadedMetadata(video);
 expect(screen.queryByText('这一段，你最希望哪里接近？')).toBeNull();
 expect((screen.getByText('整理脚本与分镜') as HTMLButtonElement).disabled).toBe(false);
 expect((screen.getByLabelText('这次想怎么做') as HTMLTextAreaElement).value).toBe('复刻下方 astra+seedance 版本，保留环境声');
});
it('多个不同来源只需选一条已有参考，更换入口不触发读取或生成',async()=>{
 api.state.mockResolvedValue({stale:false,jobs:[]});
 creative.state.mockResolvedValue({guidance:{goal:'比较参考'},references:['a','b'].map(id=>({id,taskId:'t',source:'reference',type:'video',title:'作品'+id,filePath:'/'+id+'.mp4',createdAt:1}))});
 render(<VideoJourney task={task}/>);
 await screen.findByText('这条任务已有参考，继续使用哪一条？');
 expect(screen.queryByText('我有视频文件')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'作品b'}));
 await screen.findByLabelText('这次想怎么做');
 fireEvent.click(screen.getAllByRole('button',{name:'更换参考',hidden:true}).at(-1)!);
 expect(screen.getByText('这条任务已有参考，继续使用哪一条？')).toBeTruthy();
 fireEvent.click(screen.getByText('添加其他参考'));expect(screen.getByText('我有视频文件')).toBeTruthy();
 expect(creative.import).not.toHaveBeenCalled();expect(api.plan).not.toHaveBeenCalled();
});
it('镜头整理失败直接重试，保留选段和最新输入，不重新加载进度',async()=>{
 render(<VideoJourney task={task}/>);await screen.findByText('修改参考与要求');
 fireEvent.click(screen.getByText('修改参考与要求'));
 api.plan.mockRejectedValueOnce(new Error('镜头方案没有完整返回'));
 fireEvent.change(screen.getByLabelText('这次想怎么做'),{target:{value:'低机位，人物不要走动'}});
 fireEvent.click(screen.getByText('整理脚本与分镜'));
 await screen.findByText('重试整理镜头方案');
 const states=creative.state.mock.calls.length;
 expect((screen.getByLabelText('这次想怎么做') as HTMLTextAreaElement).value).toBe('低机位，人物不要走动');
 fireEvent.change(screen.getByLabelText('这次想怎么做'),{target:{value:'低机位，镜头再慢一点'}});
 fireEvent.click(screen.getByText('重试整理镜头方案'));
 await screen.findByRole('heading',{name:'确认脚本与分镜'});
 expect(api.plan).toHaveBeenLastCalledWith('t','ref','低机位，镜头再慢一点',undefined,undefined,plan.selection);
 expect(creative.state).toHaveBeenCalledTimes(states);expect(api.start).not.toHaveBeenCalled();
});

it('重开任务恢复修改意见，不能跳过意见开始试片',async()=>{
 api.state.mockResolvedValue({plan,stale:false,jobs:[],workspace:{planId:'plan',referenceId:'ref',selection:plan.selection,preference:plan.preference,planFeedback:'镜头不要转动',trialFeedback:''}});
 render(<VideoJourney task={task}/>);
 expect((await screen.findByLabelText('哪里和你想的不一样？') as HTMLTextAreaElement).value).toBe('镜头不要转动');
 expect(screen.queryByText('确认分镜，开始 6 秒试片')).toBeNull();expect(api.start).not.toHaveBeenCalled();
});
it('选择已有参考直接进入同一区域，自动保存参考和补充想法',async()=>{
 api.state.mockResolvedValue({stale:false,jobs:[]});
 creative.state.mockResolvedValue({guidance:{goal:'比较参考'},references:['a','b'].map(id=>({id,taskId:'t',source:'reference',type:'video',title:'作品'+id,filePath:'/'+id+'.mp4',createdAt:1}))});
 render(<VideoJourney task={task}/>);fireEvent.click(await screen.findByRole('button',{name:'作品b'}));
 fireEvent.change(await screen.findByLabelText('这次想怎么做'),{target:{value:'把场景换成厨房'}});
 await waitFor(()=>expect(api.saveWorkspace).toHaveBeenCalledWith('t',expect.objectContaining({referenceId:'b',preference:'把场景换成厨房'})));
 expect(api.plan).not.toHaveBeenCalled();expect(api.start).not.toHaveBeenCalled();
});
it('已有素材制作单直接接续，不再进入参考选择',async()=>{
 api.state.mockResolvedValue({stale:false,jobs:[]});
 creative.state.mockResolvedValue({guidance:{goal:'继续做'},references:[],drafts:[{id:'draft'}]});
 const next=vi.fn();render(<VideoJourney task={task} onPreparedMaterials={next}/>);
 await waitFor(()=>expect(next).toHaveBeenCalledTimes(1));expect(api.plan).not.toHaveBeenCalled();
});
it('恢复不同参考的草稿后，旧分镜不能继续生成',async()=>{
 creative.state.mockResolvedValue({guidance:{goal:'继续做'},references:['ref','new'].map(id=>({id,taskId:'t',source:'reference',type:'video',title:id,filePath:'/'+id+'.mp4',createdAt:1}))});
 api.state.mockResolvedValue({plan,stale:false,jobs:[],workspace:{planId:'plan',referenceId:'new',selection:{start:1,end:7,focus:'look'},preference:plan.preference,planFeedback:'',trialFeedback:''}});
 render(<VideoJourney task={task}/>);
 expect((await screen.findByText('确认分镜，开始 6 秒试片') as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByText('更新分镜'));
 expect(screen.getByText(/已选参考：new/)).toBeTruthy();expect(api.start).not.toHaveBeenCalled();
});

it('试片已批准但后续暂停时，恢复的修改意见也阻止按旧方案续做',async()=>{
 const job={id:'job',state:'paused',sampleApproved:true,sampleIndex:0,pages:[{index:0,state:'succeeded',result:{ok:true,assetId:'sample',filePath:'/sample.mp4'}},{index:1,state:'queued'}]};
 api.state.mockResolvedValue({plan,stale:false,jobs:[job],judgments:['look','camera','action'].map(aspect=>({aspect,verdict:'close'})),workspace:{planId:'plan',referenceId:'ref',selection:plan.selection,preference:plan.preference,planFeedback:'',trialFeedback:'后面的镜头不要走动'}});
 render(<VideoJourney task={task}/>);const button=await screen.findByText('继续未完成的镜头');
 expect((button as HTMLButtonElement).disabled).toBe(true);expect(api.continue).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText('想改哪里？说一句就好'),{target:{value:''}});
 expect((button as HTMLButtonElement).disabled).toBe(false);
 fireEvent.change(screen.getByLabelText('想改哪里？说一句就好'),{target:{value:'新意见'}});
 expect((button as HTMLButtonElement).disabled).toBe(true);
});
it('保存失败时重新载入不会覆盖本页尚未保存的意见',async()=>{
 api.start.mockRejectedValueOnce(Error('生成服务暂不可用'));
 render(<VideoJourney task={task}/>);fireEvent.click(await screen.findByText('确认分镜，开始 6 秒试片'));
 await screen.findByText('生成服务暂不可用');api.saveWorkspace.mockRejectedValue(Error('离线'));
 fireEvent.change(screen.getByLabelText('哪里和你想的不一样？'),{target:{value:'这个修改不能丢'}});
 const reads=api.state.mock.calls.length;fireEvent.click(screen.getByText('重新载入已保存的进度'));
 await screen.findByText('保存失败，修改仍在当前页面');
 expect(api.state).toHaveBeenCalledTimes(reads);
 expect((screen.getByLabelText('哪里和你想的不一样？') as HTMLTextAreaElement).value).toBe('这个修改不能丢');
});

it('快捷意见保留手写内容、支持多选与取消，绑定当前镜头且不自动生成',async()=>{
 render(<VideoJourney task={task}/>);const input=await screen.findByLabelText('哪里和你想的不一样？');
 fireEvent.change(input,{target:{value:'保持原来的光线'}});fireEvent.click(screen.getByText('下一镜'));
 fireEvent.click(screen.getByRole('button',{name:'动作简单些'}));
 expect((input as HTMLTextAreaElement).value).toContain('第 2 个镜头「看见布带」');
 expect((input as HTMLTextAreaElement).value).toContain('保持原来的光线');
 fireEvent.click(screen.getByRole('button',{name:'更接近参考'}));
 expect(screen.getByRole('button',{name:'动作简单些'}).getAttribute('aria-pressed')).toBe('true');
 fireEvent.click(screen.getByRole('button',{name:'动作简单些'}));
 expect((input as HTMLTextAreaElement).value).not.toContain('只保留一个清楚的主要动作');
 expect((input as HTMLTextAreaElement).value).toContain('光线、颜色和构图更接近');
 expect(api.plan).not.toHaveBeenCalled();expect(api.start).not.toHaveBeenCalled();
 await waitFor(()=>expect(api.saveWorkspace).toHaveBeenCalledWith('t',expect.objectContaining({planFeedback:(input as HTMLTextAreaElement).value})));
});
it('快捷意见按任务方向变化，超出字数不截断原输入',async()=>{
 creative.state.mockResolvedValue({guidance:{goal:'产品展示',purpose:'product',product:{sellingPoint:'已确认的产品操作'}},references:[{id:'ref',taskId:'t',source:'reference',type:'video',title:'原片',filePath:'/ref.mp4',createdAt:1}]});
 render(<VideoJourney task={task}/>);fireEvent.click(await screen.findByRole('button',{name:'突出产品重点'}));
 const input=screen.getByLabelText('哪里和你想的不一样？');expect((input as HTMLTextAreaElement).value).toContain('已确认的产品操作');
 expect(screen.queryByRole('button',{name:'更像日常记录'})).toBeNull();
 fireEvent.change(input,{target:{value:'字'.repeat(2000)}});
 expect((screen.getByRole('button',{name:'动作简单些'}) as HTMLButtonElement).disabled).toBe(true);
 expect((input as HTMLTextAreaElement).value).toHaveLength(2000);
});
it('个人混合视角给出当前镜头的日常说法，单句换行也会扩展输入框',async()=>{
 creative.state.mockResolvedValue({guidance:{goal:'日常记录',purpose:'account'},references:[{id:'ref',taskId:'t',source:'reference',type:'video',filePath:'/ref.mp4',createdAt:1}]});
 api.state.mockResolvedValue({plan:{...plan,outline:{...plan.outline,shots:plan.outline.shots.map((s,i)=>({...s,camera:i?'pov':'selfie'}))}},stale:false,jobs:[]});
 render(<VideoJourney task={task}/>);
 fireEvent.click(await screen.findByRole('button',{name:'像我自己拿手机拍'}));
 const input=screen.getByLabelText('哪里和你想的不一样？') as HTMLTextAreaElement;
 expect(input.value).toContain('不要像别人站在旁边拍我');
 fireEvent.click(screen.getByRole('button',{name:'不要露脸'}));
 expect(input.value).toContain('不要拍到我的脸');
 expect(input.style.height).toBe('168px');
 Object.defineProperty(input,'scrollHeight',{configurable:true,value:300});
 fireEvent.change(input,{target:{value:'这是一句没有手动换行的长反馈。'.repeat(30)}});
 expect(input.style.height).toBe('300px');
 fireEvent.click(screen.getByText('下一镜'));
 expect(screen.queryByRole('button',{name:'像我自己拿手机拍'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'像我眼睛看到的'}));
 expect(input.value).toContain('第 2 个镜头「看见布带」');
 expect(api.plan).not.toHaveBeenCalled();expect(api.start).not.toHaveBeenCalled();
});

it('重开已验收试片不要求重播；部分验收从第一项未认可处继续',async()=>{
 const job={id:'job',state:'paused',sampleIndex:0,pages:[{index:0,state:'succeeded',result:{ok:true,assetId:'sample',filePath:'/sample.mp4'}},{index:1,state:'queued'}]};
 api.state.mockResolvedValue({plan,stale:false,jobs:[job],judgments:['look','camera'].map(aspect=>({aspect,verdict:'close'}))});
 const view=render(<VideoJourney task={task}/>);
 await screen.findByRole('heading',{name:/第 3 \/ 3 项/});
 expect((screen.getByText('这个感觉对了，继续其余镜头') as HTMLButtonElement).disabled).toBe(true);
 view.unmount();api.state.mockResolvedValue({plan,stale:false,jobs:[job],judgments:['look','camera','action'].map(aspect=>({aspect,verdict:'close'}))});
 render(<VideoJourney task={task}/>);
 expect((await screen.findByText('这个感觉对了，继续其余镜头') as HTMLButtonElement).disabled).toBe(false);
 expect(api.continue).not.toHaveBeenCalled();
});
it('验收保存失败不前进；看不准仍阻止继续，用户可直接改判',async()=>{
 api.state.mockResolvedValue({plan,stale:false,jobs:[{id:'job',state:'paused',sampleIndex:0,pages:[{index:0,state:'succeeded',result:{ok:true,assetId:'sample',filePath:'/sample.mp4'}},{index:1,state:'queued'}]}]});
 api.judge.mockRejectedValueOnce(Error('验收暂未保存'));
 render(<VideoJourney task={task}/>);fireEvent.click(await screen.findByText('接近这个效果'));
 await screen.findByText('验收暂未保存');expect(screen.getByRole('heading',{name:/第 1 \/ 3 项/})).toBeTruthy();
 fireEvent.click(screen.getByText('我还看不准'));await screen.findByText('画面 · 待看准');
 expect((screen.getByText('这个感觉对了，继续其余镜头') as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByText('接近这个效果'));await screen.findByText('画面 · 已认可');
 expect(screen.getByRole('heading',{name:/第 2 \/ 3 项/})).toBeTruthy();expect(api.continue).not.toHaveBeenCalled();
});

it('Wan 试片显式提交所选模型，不会自动开始生成',async()=>{
 api.start.mockResolvedValue({id:'wan-job',state:'running',sampleIndex:0,pages:[{index:0,state:'running',input:{modelId:'wan3.0-video'}}]});
 render(<VideoJourney task={task}/>);
 fireEvent.change(await screen.findByLabelText('视频模型'),{target:{value:'wan3.0-video'}});
 expect(api.start).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('确认分镜，开始 6 秒试片'));
 await waitFor(()=>expect(api.start).toHaveBeenCalledWith('t','plan','wan3.0-video'));
});
