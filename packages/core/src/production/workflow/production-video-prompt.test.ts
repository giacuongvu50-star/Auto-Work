import {it,expect,vi} from 'vitest';
import {parseProductionBrief,parseProductionScript,productionShotPrompt,planProductionVideo,parseReferenceEvidence,PRODUCTION_REFERENCE_SYSTEM} from './production-video';
import {parseShotRenderPrompt} from './production-video-prompt';
import type {LLMProvider} from '../../providers/types';
const draft=(modelId:'MiniMax-H3'|'wan3.0-video'='MiniMax-H3')=>({understanding:'复刻选定动作',continuity:'同一人物和巷道，不新增行程背景',requirements:['人物从门内走到门外，镜头在前方后退'],shots:[{id:'s1',start:0,end:8,purpose:'保留开门与走出方向',camera:'external',framing:'门外正面中景',movement:'相机在人物前方后退',initialState:'人物在门内',action:'门打开，人物跨出门槛向镜头行走',endState:'人物在巷道中继续面向镜头',actionCheck:{direction:'从门内走到门外',start:'人物在门内',end:'人物在巷道',forbidden:['走回门内','新增买早餐']},referenceIds:[],referenceWindow:null,transition:{kind:'cut',explanation:'开场'},sound:{ambience:'门声与脚步声',music:''},render:{version:'video-direction-1',modelId,visual:modelId==='MiniMax-H3'?'The person begins inside the doorway. The door opens; the person steps across the threshold into the alley and continues facing the camera. The camera moves backward in front of the person.':'人物从门内跨过门槛走到巷道，面向镜头继续前行，相机在人物前方后退。',ambience:modelId==='MiniMax-H3'?'Door opening and footsteps.':'门声与脚步声',music:'',constraints:modelId==='MiniMax-H3'?['Do not return inside or add a breakfast purchase.']:['不走回门内，不新增买早餐。']}}],checks:[{requirement:0,shotIds:['s1'],expected:'方向正确，相机在前方后退'}]});
const brief=(modelId:'MiniMax-H3'|'wan3.0-video'='MiniMax-H3')=>parseProductionBrief({modelId,intent:'复刻参考，不添加上下班背景',duration:8,ratio:'16:9',audio:'native'});
it.each(['MiniMax-H3','wan3.0-video'] as const)('目标 %s 的模型方法进入正常与修订调用，适配稿也经过语义核对',async model=>{
 const d=draft(model),b=brief(model);
 const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify(d)}).mockResolvedValueOnce({content:JSON.stringify({verdict:'different',issues:['适配稿需明确人物仍朝向镜头']})}).mockResolvedValueOnce({content:JSON.stringify(d)}).mockResolvedValueOnce({content:JSON.stringify({verdict:'close',issues:[]})});
 const result=await planProductionVideo({name:'mock',complete} as LLMProvider,b,null);
 expect(result.shots[0].render?.modelId).toBe(model);
 for(const i of [0,2]){
  const system=complete.mock.calls[i][0].messages[0].content;
  expect(system).toContain(model==='MiniMax-H3'?'# H3 适配':'# Wan 3.0 适配');
  expect(system).not.toContain(model==='MiniMax-H3'?'# Wan 3.0 适配':'# H3 适配');
 }
 expect(complete.mock.calls[1][0].messages[0].content).toContain('逐镜核对generationPromptPreview与中文分镜');
 expect(complete.mock.calls[2][0].messages[1].content).toContain('适配稿需明确');
});
it('H3 无参考与参考模式按实际媒体切换，Wan 不混入 H3 标签',()=>{
 const h=brief(),hs=parseProductionScript(draft(),h,null);
 const plain=productionShotPrompt(h,hs,0,[]);
 expect(plain).toContain('integrated_multimodal_description: [Shot 1]');expect(plain).not.toContain('<Video');
 const referenced=productionShotPrompt(h,hs,0,[{type:'video',index:1,purpose:'source'},{type:'image',index:1,purpose:'previous-end'}]);
 for(const key of ['subject_definitions:','summary:','retention_analysis:','detailed_description:','overall_soundscape:','non_diegetic_music:'])expect(referenced).toContain(key);
 expect(referenced).toContain('<Video 1>');expect(referenced).toContain('<Picture 1>');expect(referenced).toContain('camera moves backward');
 const w=brief('wan3.0-video'),ws=parseProductionScript(draft('wan3.0-video'),w,null),wan=productionShotPrompt(w,ws,0,[{type:'video',index:1,purpose:'source'}]);
 expect(wan).toContain('视频1');expect(wan).toContain('【情节概要】');expect(wan).not.toContain('<Video');expect(wan).not.toContain('16:9');
});
it('模型不匹配、私自编号、过长描述、静音方案新增音乐都在提交前拒绝',()=>{
 const d=draft(),b=brief();
 expect(()=>parseProductionScript(d,brief('wan3.0-video'),null)).toThrow('目标模型');
 d.shots[0].render.visual='Use <Video 2>.';expect(()=>parseProductionScript(d,b,null)).toThrow('编号');
 d.shots[0].render.visual='x'.repeat(4201);expect(()=>parseProductionScript(d,b,null)).toThrow('过长');
 const silent=draft();silent.shots[0].sound={ambience:'',music:''};silent.shots[0].render.music='New music';
 expect(()=>parseProductionScript(silent,{...b,audio:'silent'},null)).toThrow('声音');
 expect(()=>parseShotRenderPrompt({...draft().shots[0].render,version:'old'},'MiniMax-H3')).toThrow('版本');
});
it('原文台词由程序注入；画外旁白不强迫口型，静音不遗留环境音',()=>{
 const b={...brief(),confirmedSpeech:[{shot:0,kind:'voiceover' as const,speaker:'记录者',text:'今天，只走这一段。'}]};
 const d=draft() as any;d.shots[0].render.speechLanguage='Chinese';
 const prompt=productionShotPrompt(b,parseProductionScript(d,b,null),0);
 expect(prompt).toContain('<d>[Chinese] 今天，只走这一段。</d>');expect(prompt.match(/今天，只走这一段。/g)).toHaveLength(1);expect(prompt).toContain('does not lip-sync');
 const s=draft();s.shots[0].sound={ambience:'',music:''};s.shots[0].render.ambience='';
 const sb={...brief(),audio:'silent' as const};const silent=productionShotPrompt(sb,parseProductionScript(s,sb,null),0);
 expect(silent).toContain('overall_soundscape: N/A');expect(silent).toContain('non_diegetic_music: N/A');
});
it('旧方案仍可读取，新规划缺少适配稿时不会悄悄通过',async()=>{
 const d=draft() as any;delete d.shots[0].render;expect(()=>parseProductionScript(d,brief(),null)).not.toThrow();
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify(d)});
 await expect(planProductionVideo({name:'mock',complete} as LLMProvider,brief(),null)).rejects.toThrow('render');expect(complete).toHaveBeenCalledTimes(3);
});
it('参考观察单独保留主体运动、相机运动与遮挡，不以开门推断方向',()=>{
 const r=parseReferenceEvidence({segments:[{id:'r',start:0,end:5,picture:'门口人物',camera:'external',action:'跨过门槛',sound:'',speech:'',uncertainty:'手部被门遮挡',motion:{start:'人在门内',end:'人在门外',subject:'从门内走到巷道',camera:'在人物前方后退',occlusion:'手部被遮挡'}}]},5,false);
 expect(r.segments[0].motion).toMatchObject({subject:'从门内走到巷道',camera:'在人物前方后退'});expect(r.observationVersion).toBe('motion-observation-3');
 expect(PRODUCTION_REFERENCE_SYSTEM).toContain('开门不能直接证明进门或出门');
});

it('关键动作保留镜内时间并进入模型输入，越界时间拒绝',()=>{
 const b=brief(),d=draft();
 const cue={at:3,visible:'前脚已越过门槛'};
 const input={...d,shots:d.shots.map(s=>({...s,actionCheck:{...s.actionCheck,cue}}))};
 const script=parseProductionScript(input,b,null);
 expect(productionShotPrompt(b,script,0)).toContain('[3s] 前脚已越过门槛');
 cue.at=9;
 expect(()=>parseProductionScript(input,b,null)).toThrow('制作时间无效');
});

it.each(['MiniMax-H3','wan3.0-video'] as const)('%s 把听者、当前场景和道具传入生成请求，台词原文只出现一次',modelId=>{
 const scenes=[
  {id:'office',setting:'工位在窗边',props:'白瓷杯在键盘左侧',action:'',emotion:''},
  {id:'meeting',setting:'会议室门在右后方',props:'两台电脑分居长桌两侧',action:'',emotion:''},
 ];
 const b=parseProductionBrief({...brief(modelId),directing:{mode:'original',characters:[],scenes,shots:[],synopsis:''},
  confirmedSpeech:[{shot:0,kind:'dialogue',speaker:'小陈',listener:'手机助手',text:'请起草回复。'}]});
 const d=draft(modelId);
 Object.assign(d.shots[0],{sceneId:'office'});
 Object.assign(d.shots[0].render,{speechLanguage:'Chinese'});
 const s=parseProductionScript(d,b,null);
 const prompt=productionShotPrompt(b,s,0);
 for(const text of ['手机助手','工位在窗边','白瓷杯在键盘左侧'])expect(prompt).toContain(text);
 expect(prompt).not.toContain('会议室门在右后方');
 expect(prompt.match(/请起草回复。/g)).toHaveLength(1);
 Object.assign(d.shots[0],{sceneId:'unknown'});
 expect(()=>parseProductionScript(d,b,null)).toThrow('不存在的场景');
});

it.each(['MiniMax-H3','MiniMax-H3-Lite','wan3.0-video'] as const)('逐句表演提示进入 %s 执行请求，并与朗读原文分开',modelId=>{
 const lines=[
  {shot:0,kind:'dialogue',speaker:'爸爸',listener:'儿子',text:'还挪几回？',delivery:'提着椅子，压低声音，几回上扬'},
  {shot:0,kind:'dialogue',speaker:'儿子',listener:'爸爸',text:'等妈点头。',delivery:'紧接上一句，四字连说，尾音落下'},
 ];
 const b=parseProductionBrief({...brief(),modelId,confirmedSpeech:lines});
 const candidate=draft();
 Object.assign(candidate.shots[0].render,{modelId,speechLanguage:'Chinese'});
 const prompt=productionShotPrompt(b,parseProductionScript(candidate,b,null),0);
 for(const line of lines){
  expect(prompt).toContain(line.delivery);
  expect(prompt).toContain(modelId==='wan3.0-video'?'原文：'+JSON.stringify(line.text):'<d>[Chinese] '+line.text+'</d>');
 }
 expect(prompt.indexOf(lines[0].delivery)).toBeLessThan(prompt.indexOf(lines[1].delivery));
});

it('从剧本拆镜时补回缺失的演法，再用包含该演法的预览审稿',async()=>{
 const line={shot:0,kind:'dialogue',speaker:'儿子',listener:'妈妈',text:'妈，您拍。'};
 const first={...draft(),speechDrafts:[line]};
 const delivery='看到妈妈伸手才放慢，称呼后停半拍';
 const fixed={...first,speechDrafts:[{...line,delivery}]};
 const complete=vi.fn()
   .mockResolvedValueOnce({content:JSON.stringify(first)})
   .mockResolvedValueOnce({content:JSON.stringify(fixed)})
   .mockResolvedValueOnce({content:'{"verdict":"close","issues":[]}'});
 const result=await planProductionVideo({name:'mock',complete} as LLMProvider,brief(),null,undefined,4,{
  development:{concept:'全家福',screenplay:'儿子→妈妈：妈，您拍。',artDirection:'家庭客厅'},
 });
 expect(result.speechDrafts?.[0].delivery).toBe(delivery);
 expect(JSON.parse(complete.mock.calls[1][0].messages[1].content).repair).toContain('delivery');
 expect(JSON.parse(complete.mock.calls[2][0].messages[1].content).candidate.shots[0].generationPromptPreview).toContain(delivery);
});

it.each(['MiniMax-H3','wan3.0-video'] as const)('反应插镜保留画外对白和演法，文字卡只在指定镜头后期合成：%s',model=>{
 const b={...brief(model),confirmedSpeech:[{shot:0,kind:'dialogue' as const,speaker:'儿子',listener:'妈妈',delivery:'轻声问',text:'昨天记的愿望？'}]};
 const base=draft(model);
 const shot={...base.shots[0],start:0,end:8,screenCard:{start:4,end:8,text:'昨日记录·儿子发来'},render:{...base.shots[0].render,offscreenSpeakers:['儿子'],speechLanguage:'Chinese'}};
 const prompt=productionShotPrompt(b,parseProductionScript({...base,shots:[shot]},b,null),0);
 for(const value of ['昨天记的愿望？','轻声问',model==='MiniMax-H3'?'speaker is outside the frame':'画外人物对白',model==='MiniMax-H3'?'4–8s':'4至8秒'])expect(prompt).toContain(value);
 expect(prompt).not.toContain('昨日记录·儿子发来');
});

it.each(['MiniMax-H3','wan3.0-video'] as const)('换机位可承接动作，旧切镜仍按原分镜生成：%s',model=>{
 const b={...brief(model),duration: 8};
 const base=draft(model);
 const opening={...base.shots[0],end:4};
 const shot={...base.shots[0],id:'s2',start:4,initialState:'父子已并肩',transition:{kind:'cut',explanation:'同一时刻切近景',matchAction:true}};
 const script=parseProductionScript({...base,shots:[opening,shot]},b,null);
 expect(script.shots[1].transition.matchAction).toBe(true);
 expect(productionShotPrompt(b,script,1)).toContain(shot.initialState);
 const legacy=parseProductionScript({...base,shots:[opening,{...shot,transition:{kind:'cut',explanation:'跨日'}}]},b,null);
 expect(legacy.shots[1].transition.matchAction).toBeUndefined();
 expect(productionShotPrompt(b,legacy,1)).not.toContain(shot.initialState);
});
