import {describe,it,expect,vi} from 'vitest';
import {adaptProductionBoard,editorialBoard,screenplayCards,parseProductionBrief,parseReferenceEvidence,parseProductionScript,parseProductionReview,planProductionVideo,productionShotPrompt} from './production-video';
import type {LLMProvider} from '../../providers/types';
const brief=parseProductionBrief({intent:'展示手工陶杯，按参考第一镜自拍、第二镜第一视角，不拍脸，不要下班故事',revisions:['只保留自然环境声'],duration:12,ratio:'9:16',audio:'native'});
const reference=parseReferenceEvidence({segments:[{id:'r1',start:0,end:6,picture:'胸前取景',camera:'selfie',action:'左手稳定相机，右手转杯后停下',sound:'轻微杯子摩擦声',speech:'',uncertainty:''},{id:'r2',start:6,end:12,picture:'桌面杯子',camera:'pov',action:'右手放下杯子',sound:'接触桌面轻响',speech:'',uncertainty:''}]},12,true);
const script=()=>({understanding:'按参考机位展示陶杯',continuity:'同一只白色陶杯，右手持杯，左手持机，无脸部画面',requirements:['按参考镜头采用自拍与第一视角，保留环境声'],shots:[
 {id:'s1',start:0,end:6,purpose:'展示杯身质感',camera:'selfie',framing:'下巴以下胸前近景',movement:'手持稳定',initialState:'右手持杯',action:'右手缓慢旋转杯子后停下',endState:'右手持杯停止',actionCheck:{direction:'原地转杯',start:'右手持杯',end:'右手持杯停止',forbidden:['放下杯子']},referenceIds:['r1'],referenceWindow:{start:0,end:6},transition:{kind:'cut',explanation:'开场'},sound:{ambience:'杯子摩擦声',music:''}},
 {id:'s2',start:6,end:12,purpose:'呈现放杯动作',camera:'pov',framing:'俯看桌面与右手',movement:'轻微手持',initialState:'右手持杯停止',action:'右手放杯到桌面后松开',endState:'杯子静置桌面',actionCheck:{direction:'杯子向下移到桌面',start:'右手持杯停止',end:'杯子静置桌面',forbidden:['从桌面拿起杯子']},referenceIds:['r2'],referenceWindow:{start:6,end:12},transition:{kind:'continuous',explanation:'保持同一杯子状态，转为第一视角'},sound:{ambience:'杯底触桌声',music:''}}
],checks:[{requirement:0,shotIds:['s1','s2'],expected:'不露脸，两种参考视角；有真实接触声，无配乐和说话'}]});
const planningScript=()=>{const s=script();return {...s,shots:s.shots.map((shot,index)=>({...shot,...(index?{transition:{kind:'cut',explanation:'按参考在此切换机位，保留杯子状态'}}:{}),render:{version:'video-direction-1',modelId:'MiniMax-H3-Lite',visual:shot.camera==='selfie'?'A chest-level selfie shows a white cup in the right hand, with the face cropped out. The right hand slowly turns the cup, then holds it still.':'From a first-person viewpoint above a wooden table, the right hand lowers the white cup onto the table and releases it. The cup remains still.',ambience:'A soft ceramic contact sound.',music:'',constraints:['Keep the face outside the frame.']}}))};};
describe('professional creative contract',()=>{
 it('preserves individual camera, continuous action, reference window and sound per shot',()=>{
  const parsed=parseProductionScript(script(),brief,reference);
  expect(parsed.shots.map(s=>s.camera)).toEqual(['selfie','pov']);
  expect(productionShotPrompt(brief,parsed,1)).toContain('右手放杯到桌面后松开');
  expect(productionShotPrompt(brief,parsed,1)).toContain('杯底触桌声');
  expect(productionShotPrompt(brief,parsed,1)).not.toContain('下班');
 });
 it('keeps a camera turn within a continuous shot in the compiled generation prompt',()=>{
  const s=script() as any;s.shots[1].camera='selfie';s.shots[1].endCamera='pov';
  const parsed=parseProductionScript(s,brief,reference);
  expect(parsed.shots[1].endCamera).toBe('pov');
  expect(productionShotPrompt(brief,parsed,1)).toContain('本镜有视角转换');
  s.shots[1].endCamera='invented';expect(()=>parseProductionScript(s,brief,reference)).toThrow('视角');
 });
 it('does not replace user-approved exact dialogue with generated speech',()=>{
  const b=parseProductionBrief({...brief,confirmedSpeech:[{shot:0,kind:'dialogue',speaker:'我',text:'这个杯子是我做的。'}]});
  expect(productionShotPrompt(b,parseProductionScript(script(),b,reference),0)).toContain('逐字原文："这个杯子是我做的。"');
  expect(productionShotPrompt(b,parseProductionScript(script(),b,reference),1)).toContain('无对白、无旁白');
  expect(productionShotPrompt(b,parseProductionScript(script(),b,reference),0)).toContain('嘴部在画外');
  expect(productionShotPrompt(b,parseProductionScript(script(),b,reference),0)).not.toContain('口型与声音同步');
 });
 it('repairs hidden-mouth versus lip-sync conflicts before accepting a script',()=>{
  const s=script();s.shots[0].action+='，口型自然';
  expect(()=>parseProductionScript(s,brief,reference)).toThrow('可见范围冲突');
  s.shots[0].action='右手转杯，不要求口型同步';expect(()=>parseProductionScript(s,brief,reference)).not.toThrow();
 });
 it.each(['missing-reference','wrong-time','continuity','missing-check','invalid-window'])('rejects a structurally valid-looking but unusable script: %s',defect=>{
  const s=script();
  if(defect==='missing-reference')s.shots[0].referenceIds=['invented'];
  if(defect==='wrong-time')s.shots[1].end=11;
  if(defect==='continuity')s.shots[1].initialState='双手空着';
  if(defect==='missing-check')s.requirements.push('不展示脸部');
  if(defect==='invalid-window')s.shots[0].referenceWindow.end=10;
  expect(()=>parseProductionScript(s,brief,reference)).toThrow();
 });
 it('rejects incomplete motion coverage and fabricated sound in a silent source',()=>{
  const r=structuredClone(reference);r.segments[1].start=7;
  expect(()=>parseReferenceEvidence(r,12,true)).toThrow(/遗漏/);
  expect(()=>parseReferenceEvidence(reference,12,false)).toThrow(/不能补造/);
 });
 it('normalizes numeric evidence IDs and utterance arrays without changing observations or accepting gaps',()=>{
  const r=structuredClone(reference) as any;r.segments[0].id=1;r.segments[0].speech=['早呀阿姨','嗯，买点早餐'];r.segments[1].speech=[];
  const parsed=parseReferenceEvidence(r,12,true);
  expect(parsed.segments[0]).toMatchObject({id:'segment-1',speech:'早呀阿姨\n嗯，买点早餐',action:r.segments[0].action});expect(parsed.segments[1].speech).toBe('');
  r.segments[0].speech=[{text:'不能接受对象'}];expect(()=>parseReferenceEvidence(r,12,true)).toThrow();
  r.segments[0].speech=['x'.repeat(1201)];expect(()=>parseReferenceEvidence(r,12,true)).toThrow();
  r.segments[0].speech=[];r.segments[1].end=11.5;expect(()=>parseReferenceEvidence(r,12,true)).toThrow('未覆盖');
 });
 it('retains raw intent/revisions in generation and semantic verification, repairs only once',async()=>{
  const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify(planningScript())}).mockResolvedValueOnce({content:JSON.stringify({verdict:'close',issues:['保留右手持杯']})})
    .mockResolvedValueOnce({content:JSON.stringify(planningScript())}).mockResolvedValueOnce({content:JSON.stringify({verdict:'close',issues:[]})});
  await planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference);
  expect(complete).toHaveBeenCalledTimes(4);
  for(const [call] of complete.mock.calls)expect(call.messages[1].content).toContain(brief.intent);
  expect(complete.mock.calls[2][0].messages[1].content).toContain('保留右手持杯');
  const repair=JSON.parse(complete.mock.calls[2][0].messages[1].content);
  expect(repair.previousCandidate).toBe(JSON.stringify(planningScript()));
  expect(repair.constraints).toMatchObject({duration:12,maxShots:3});
  const recheck=JSON.parse(complete.mock.calls[3][0].messages[1].content);
  expect(recheck.previousCandidate).toBe(JSON.stringify(planningScript()));
  expect(recheck.repair).toBe('保留右手持杯');
  expect(recheck.candidate.shots).toHaveLength(2);
 });
 it('rejects a continuous camera jump even when the state text matches, then reviews the repaired draft against its baseline',async()=>{
  const bad=planningScript();bad.shots[1].transition={kind:'continuous',explanation:'连续动作'};
  const fixed=structuredClone(bad) as any;fixed.shots[1].camera='selfie';fixed.shots[1].endCamera='pov';
  fixed.shots[1].movement='先保持自拍，再旋转朝向桌面';
  const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify(bad)}).mockResolvedValueOnce({content:JSON.stringify(fixed)}).mockResolvedValueOnce({content:JSON.stringify({verdict:'close',issues:[]})});
  const result=await planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference);
  expect(result.shots[1]).toMatchObject({camera:'selfie',endCamera:'pov'});
  expect(complete).toHaveBeenCalledTimes(3);
  const repair=JSON.parse(complete.mock.calls[1][0].messages[1].content);
  expect(repair.repair).toContain('开始视角pov与前镜结束视角selfie不一致');
  const review=JSON.parse(complete.mock.calls[2][0].messages[1].content);
  expect(review.previousCandidate).toBe(JSON.stringify(bad));
  expect(review.repair).toBe(repair.repair);
  // Persisted legacy scripts remain readable; new planning applies the stricter gate.
  expect(()=>parseProductionScript(bad,brief,reference)).not.toThrow();
 });
 it('inherits a previous in-shot endCamera and permits an intentional cut',async()=>{
  const changed=planningScript() as any;changed.shots[0].endCamera='pov';changed.shots[1].transition={kind:'continuous',explanation:'从前镜转向后的主观机位继续'};
  for(const candidate of [changed,planningScript()]){
   const complete=vi.fn().mockResolvedValue({content:JSON.stringify({verdict:'close',issues:[]})});
   await expect(planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,4,{initialCandidate:JSON.stringify(candidate)})).resolves.toMatchObject({shots:expect.any(Array)});
   expect(complete).toHaveBeenCalledTimes(1);
  }
 });
 it('does not silently accept a recovered camera discontinuity after the repair limit',async()=>{
  const bad=planningScript();bad.shots[1].transition={kind:'continuous',explanation:'连续动作'};
  const complete=vi.fn().mockResolvedValue({content:JSON.stringify(bad)});
  await expect(planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,4,{initialCandidate:JSON.stringify(bad)})).rejects.toThrow('开始视角pov与前镜结束视角selfie不一致');
  expect(complete).toHaveBeenCalledTimes(2);
 });
 it('reports a numeric shot ID as a field repair rather than asking to rewrite the action',async()=>{
  const bad=planningScript() as any;bad.shots[0].id=1;
  const fixed=planningScript();
  const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify(bad)}).mockResolvedValueOnce({content:JSON.stringify(fixed)}).mockResolvedValueOnce({content:JSON.stringify({verdict:'close',issues:[]})});
  await planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference);
  const repair=JSON.parse(complete.mock.calls[1][0].messages[1].content);
  expect(repair.repair).toContain('第1镜id必须为非空字符串');
  expect(repair.previousCandidate).toBe(JSON.stringify(bad));
  expect(complete.mock.calls[2][0]).toMatchObject({reasoningEffort:'off',maxTokens:2048});
 });
 it('does not accept uncertain alignment or retry indefinitely',async()=>{
  const complete=vi.fn().mockImplementation(async(request)=>({content:request.messages[0].content.includes('核对候选')?JSON.stringify({verdict:'uncertain',issues:['无法确定动作'] }):JSON.stringify(planningScript())}));
  await expect(planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference)).rejects.toThrow('尚未通过');
  expect(complete).toHaveBeenCalledTimes(4);
 });
 it('resolves misplaced source windows before review and passes actual speech policy to the judge',async()=>{
  const draft=planningScript();draft.shots[1].referenceWindow={start:0,end:6};
  const complete=vi.fn().mockResolvedValue({content:JSON.stringify({verdict:'close',issues:[]})});
  const checkpoint=vi.fn();
  const result=await planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,4,{initialCandidate:JSON.stringify(draft),checkpoint});
  expect(result.shots[1].referenceWindow).toEqual({start:6,end:12});expect(result.shots[1].action).toBe(draft.shots[1].action);
  expect(complete).toHaveBeenCalledTimes(1);
  const input=JSON.parse(complete.mock.calls[0][0].messages[1].content);
  expect(input.candidate.shots[1].referenceIds).toEqual(['r2']);
  expect(input.executionAudio[0].policy).toContain('无对白');
  expect(JSON.parse(checkpoint.mock.calls.at(-1)![0].candidate).shots[1].referenceWindow).toEqual({start:6,end:12});
 });
 it('rechecks a recovered draft without rewriting it or bypassing semantic validation',async()=>{
  const complete=vi.fn().mockResolvedValue({content:JSON.stringify({verdict:'close',issues:[]})});
  await planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,5,{initialCandidate:JSON.stringify(planningScript())});
  expect(complete).toHaveBeenCalledTimes(1);expect(complete.mock.calls[0][0].messages[0].content).toContain('核对候选');
 });
 it('retries a truncated review once without rewriting or dropping shot constraints',async()=>{
  const complete=vi.fn().mockResolvedValueOnce({content:'',finishReason:'length'}).mockResolvedValueOnce({content:JSON.stringify({verdict:'close',issues:[]}),finishReason:'stop'});
  await planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,5,{initialCandidate:JSON.stringify(planningScript())});
  expect(complete).toHaveBeenCalledTimes(2);
  const retry=JSON.parse(complete.mock.calls[1][0].messages[1].content);
  const {confirmedSpeech,...expectedBrief}=brief;expect(retry.brief).toEqual(expectedBrief);expect(retry.executionAudio.flatMap((s:any)=>s.confirmedSpeech)).toEqual(confirmedSpeech);expect(retry.reference).toEqual(reference);
  expect(retry.candidate.shots).toHaveLength(2);expect(retry.candidate.checks).toBeUndefined();
  expect(complete.mock.calls[1][0].reasoningEffort).toBe('off');
 });
 it('preserves long valid rejection issues without asking another judge to replace them',async()=>{
  const issues=Array.from({length:4},(_,i)=>`第${i+1}镜`+'动作方向与用户要求相反。'.repeat(20));
  const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify({verdict:'different',issues}),finishReason:'stop'}).mockRejectedValueOnce(Error('repair interrupted'));
  await expect(planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,5,{initialCandidate:JSON.stringify(planningScript())})).rejects.toThrow('repair interrupted');
  expect(complete).toHaveBeenCalledTimes(2);
  expect(complete.mock.calls[1][0].tier).toBe('pro');
  expect(JSON.parse(complete.mock.calls[1][0].messages[1].content).repair).toBe(issues.join('；'));
 });
 it('retries malformed JSON once but never accepts empty rejection or unknown verdict',async()=>{
  for(const content of ['not JSON',JSON.stringify({verdict:'different',issues:[]}),JSON.stringify({verdict:'pass',issues:[]})]){
   const complete=vi.fn().mockResolvedValue({content,finishReason:'stop'});
   await expect(planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,5,{initialCandidate:JSON.stringify(planningScript())})).rejects.toThrow('结果格式');
   expect(complete).toHaveBeenCalledTimes(2);
  }
 });
 it('does not pass a twice-truncated review and retains its candidate',async()=>{
  const complete=vi.fn().mockResolvedValue({content:'',finishReason:'length'}),checkpoint=vi.fn();
  await expect(planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,5,{initialCandidate:JSON.stringify(planningScript()),checkpoint})).rejects.toThrow('草稿已保存');
  expect(complete).toHaveBeenCalledTimes(2);expect(checkpoint).toHaveBeenLastCalledWith({candidate:JSON.stringify(planningScript()),stage:'checking'});
 });
 it('allows one mechanical repair after semantic repair without bypassing final review',async()=>{
  const good=planningScript(),bad=structuredClone(good);bad.shots[0].referenceWindow!.end=10;
  const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify({verdict:'different',issues:['修正动作方向']})})
   .mockResolvedValueOnce({content:JSON.stringify(bad)}).mockResolvedValueOnce({content:JSON.stringify(good)})
   .mockResolvedValueOnce({content:JSON.stringify({verdict:'close',issues:[]})});
  await planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,5,{initialCandidate:JSON.stringify(good)});
  expect(complete).toHaveBeenCalledTimes(4);expect(JSON.parse(complete.mock.calls[2][0].messages[1].content).repair).toContain('参考窗口');
  expect(complete.mock.calls[3][0].tier).toBe('flash');
 });
 it('bounds mechanical repairs even if every complete draft is invalid',async()=>{
  const bad=planningScript();bad.shots[0].referenceWindow!.end=10;
  const complete=vi.fn().mockResolvedValue({content:JSON.stringify(bad)});
  await expect(planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference)).rejects.toThrow('参考窗口');
  expect(complete).toHaveBeenCalledTimes(3);
 });
 it('never overwrites a complete draft with a truncated repair',async()=>{
  const original=JSON.stringify(planningScript()),checkpoint=vi.fn();
  const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify({verdict:'different',issues:['修正方向']})}).mockResolvedValueOnce({content:'{"shots":[',finishReason:'length'});
  await expect(planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,5,{initialCandidate:original,checkpoint})).rejects.toThrow('已保留上一份完整草稿');
  expect(checkpoint.mock.calls.every(([draft])=>draft.candidate===original)).toBe(true);
  expect(complete.mock.calls[1][0]).toMatchObject({reasoningEffort:'off',maxTokens:4448});
 });
 it('retains a rejected draft and its repair reason if the next call is interrupted',async()=>{
  const draft=script();draft.shots[0].referenceWindow.end=10;
  const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify(draft)}).mockRejectedValueOnce(new Error('interrupted'));
  const checkpoint=vi.fn().mockResolvedValue(undefined);
  await expect(planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,5,{planningEffort:'off',checkpoint})).rejects.toThrow('interrupted');
  expect(checkpoint).toHaveBeenLastCalledWith({candidate:JSON.stringify(draft),issue:expect.stringContaining('参考窗口'),stage:'repairing'});
  expect(complete.mock.calls[0][0]).toMatchObject({reasoningEffort:'off'});
  expect(complete.mock.calls[1][0].messages[1].content).toContain('参考窗口');
 });
 it('resolves mechanical evidence mappings before requesting remaining schema repairs',async()=>{
  const draft=script() as any;draft.requirements=[{id:'req-1',text:'按参考'}];draft.shots[0].referenceIds=['r1','r2'];draft.shots[1].referenceIds=['r1','r2'];draft.shots[1].initialState='错误的道具状态';
  const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify(draft)}).mockResolvedValueOnce({content:JSON.stringify(planningScript())}).mockResolvedValueOnce({content:JSON.stringify({verdict:'close',issues:[]})});
  await planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference);
  const repair=JSON.parse(complete.mock.calls[1][0].messages[1].content).repair;
  expect(repair).toContain('requirements必须为字符串数组');expect(repair).not.toContain('参考窗口');
  const mapped=JSON.parse(JSON.parse(complete.mock.calls[1][0].messages[1].content).previousCandidate);
  expect(mapped.shots.map((s:any)=>s.referenceWindow)).toEqual([{start:3,end:9},{start:3,end:9}]);
  expect(repair).toContain('右手持杯停止');expect(repair).toContain('应改用cut');
  expect(complete).toHaveBeenCalledTimes(3);
 });
 it('derives verdict from actual five-aspect items, rejects missing audio review and wrong timecodes',()=>{
  const s=parseProductionScript(script(),brief,reference);
  const items=['intent','camera','action','audio','continuity'].map(aspect=>({shotId:'s1',aspect,verdict:aspect==='audio'?'uncertain':'close',time:2,evidence:'听不清杯底声音',repair:''}));
  expect(parseProductionReview({verdict:'close',items},s,['s1']).verdict).toBe('uncertain');
  expect(()=>parseProductionReview({items:items.filter(i=>i.aspect!=='audio')},s,['s1'])).toThrow(/遗漏/);
  expect(()=>parseProductionReview({items:items.map(i=>({...i,time:9}))},s,['s1'])).toThrow(/时间/);
 });
});

it('短片使用按镜头数分配的输出预算，修订前保存明确状态且仍需语义核对',async()=>{
 const draft=JSON.stringify(planningScript()),checkpoint=vi.fn();
 const complete=vi.fn().mockResolvedValueOnce({content:draft})
  .mockResolvedValueOnce({content:JSON.stringify({verdict:'different',issues:['保留右手持杯']})})
  .mockResolvedValueOnce({content:draft}).mockResolvedValueOnce({content:JSON.stringify({verdict:'close',issues:[]})});
 await planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,4,{checkpoint});
 expect(complete.mock.calls[0][0].maxTokens).toBe(5648);
 expect(complete.mock.calls[1][0].maxTokens).toBe(2048);
 expect(checkpoint).toHaveBeenCalledWith({candidate:draft,issue:'保留右手持杯',stage:'repairing'});
 expect(complete).toHaveBeenCalledTimes(4);
});

it('恢复失败分镜时先携带上次具体问题修订，不重复审核未修改的旧稿',async()=>{
 const original=JSON.stringify(planningScript()),checkpoint=vi.fn();
 const complete=vi.fn().mockResolvedValueOnce({content:original}).mockResolvedValueOnce({content:JSON.stringify({verdict:'close',issues:[]})});
 await planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,4,{initialCandidate:original,initialIssue:'s2参考窗口与动作时间不匹配，请核对实际证据后修正',checkpoint});
 expect(complete.mock.calls[0][0].tier).toBe('pro');
 expect(JSON.parse(complete.mock.calls[0][0].messages[1].content)).toMatchObject({previousCandidate:original,repair:'s2参考窗口与动作时间不匹配，请核对实际证据后修正'});
 expect(checkpoint.mock.calls[0][0]).toMatchObject({candidate:original,stage:'repairing'});
 expect(complete.mock.calls[1][0].tier).toBe('flash');
 expect(complete).toHaveBeenCalledTimes(2);
});
it('台词草稿单独保存，未确认不进入视频提示词；确认后只使用原文',()=>{
 const b=parseProductionBrief({...brief,speechPolicy:'auto',confirmedSpeech:[]});
 const raw={...planningScript(),speechDrafts:[{shot:0,kind:'voiceover',speaker:'旁白',text:'这是我亲手做的杯子。'}]};
 const planned=parseProductionScript(raw,b,reference);
 expect(planned.speechDrafts?.[0].text).toBe('这是我亲手做的杯子。');
 expect(productionShotPrompt(b,planned,0)).not.toContain('这是我亲手做的杯子。');
 expect(()=>parseProductionScript(raw,{...b,speechPolicy:'confirmed'},reference)).toThrow('不得新增草稿');
 expect(()=>parseProductionScript({...raw,speechDrafts:[{...raw.speechDrafts[0],shot:9}]},b,reference)).toThrow('镜头不存在');
 const confirmed={...b,speechPolicy:'confirmed' as const,confirmedSpeech:raw.speechDrafts as any};
 const fixed={...raw,speechDrafts:[],shots:raw.shots.map(s=>({...s,render:{...s.render,speechLanguage:'Chinese'}}))};
 expect(productionShotPrompt(confirmed,parseProductionScript(fixed,confirmed,reference),0)).toContain('这是我亲手做的杯子。');
});
it('无台词模式拒绝生成新草稿，静音不接受台词',()=>{
 const raw={...planningScript(),speechDrafts:[{shot:0,kind:'dialogue',speaker:'我',text:'你好'}]};
 expect(()=>parseProductionScript(raw,{...brief,speechPolicy:'none'},reference)).toThrow('不得新增草稿');
 expect(()=>parseProductionBrief({...brief,audio:'silent',confirmedSpeech:raw.speechDrafts})).toThrow('全片静音');
});
it.each(['MiniMax-H3','wan3.0-video'] as const)('同镜多人对白逐句保留，不再因重复镜头索引报声音冲突：%s',modelId=>{
 const lines=[{shot:0,kind:'dialogue' as const,speaker:'女子',text:'早呀阿姨'},{shot:0,kind:'dialogue' as const,speaker:'老人',text:'早啊，去买早饭啦'},{shot:0,kind:'dialogue' as const,speaker:'女子',text:'嗯，买点早餐'}];
 const b=parseProductionBrief({...brief,modelId,confirmedSpeech:lines});expect(b.confirmedSpeech).toEqual(lines);
 const raw={...planningScript(),shots:planningScript().shots.map(s=>({...s,render:{...s.render,modelId,speechLanguage:'Chinese'}}))};
 const parsed=parseProductionScript(raw,b,reference),prompt=productionShotPrompt(b,parsed,0);
 for(const line of lines)expect(prompt).toContain(line.text);
 expect(prompt.indexOf(lines[0].text)).toBeLessThan(prompt.indexOf(lines[1].text));expect(prompt.indexOf(lines[1].text)).toBeLessThan(prompt.indexOf(lines[2].text));
 const draft=parseProductionScript({...raw,speechDrafts:lines},{...b,confirmedSpeech:[]},reference);expect(draft.speechDrafts).toEqual(lines);
 const legacy={...parsed,shots:parsed.shots.map(({render,...s})=>s)};for(const line of lines)expect(productionShotPrompt(b,legacy,0)).toContain(line.text);
 if(modelId==='MiniMax-H3'){expect(prompt.match(/女子 \(S1\)/g)).toHaveLength(2);expect(prompt).toContain('老人 (S2)');}
});
it('核对请求按实际镜头ID绑定台词，shot:1归第二镜，不要求草稿提前注入口型',async()=>{
 const candidate={...planningScript(),speechDrafts:[{shot:1,kind:'dialogue',speaker:'女子',text:'早呀阿姨'},{shot:1,kind:'dialogue',speaker:'老人',text:'早啊'}]};
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify({verdict:'close',issues:[]})});
 await planProductionVideo({name:'mock',complete} as LLMProvider,brief,reference,undefined,4,{initialCandidate:JSON.stringify(candidate)});
 const input=JSON.parse(complete.mock.calls[0][0].messages[1].content);
 expect(input.executionAudio[0]).toMatchObject({shotId:'s1',shotNumber:1,speechDrafts:[]});
 expect(input.executionAudio[1]).toMatchObject({shotId:'s2',shotNumber:2,duration:6,speechDrafts:[{kind:'dialogue',speaker:'女子',text:'早呀阿姨'},{kind:'dialogue',speaker:'老人',text:'早啊'}]});
 expect(input.candidate.speechDrafts).toBeUndefined();expect(input.brief.confirmedSpeech).toBeUndefined();
 expect(input.candidate.shots[1].render).toBeUndefined();expect(input.candidate.shots[1].generationPromptPreview).toContain('早呀阿姨');
 expect(input.candidate.shots[1].previewState).toContain('待用户确认');
 expect(complete.mock.calls[0][0].messages[0].content).toContain('不得因缺少逐句时间戳报错');
});
it('与禁止动作相同的裸约束明确加上禁止限定，不当成正向动作发给模型',()=>{
 const b={...brief,modelId:'wan3.0-video' as const};
 const raw={...planningScript(),shots:planningScript().shots.map(s=>({...s,render:{...s.render,modelId:'wan3.0-video' as const,constraints:s.actionCheck.forbidden}}))};
 const parsed=parseProductionScript(raw,b,reference),prompt=productionShotPrompt(b,parsed,0);
 expect(prompt).toContain('禁止事项（以下每项均不得出现）：\n- 放下杯子');
 expect(prompt).not.toContain('【运镜与核心约束】\n放下杯子');
});

it('提前区分镜长和镜内动作时间',()=>{
 const brief={duration:25,ratio:'9:16',audio:'native',intent:'拍全家福'};
 expect(()=>parseProductionBrief({...brief,revisions:['严格分为5镜：0-3秒，3-8秒，8-15秒，15-20秒，20-25秒。']})).toThrow('4至15');
 expect(()=>parseProductionBrief({...brief,revisions:['首镜3秒后放下椅子']})).not.toThrow();
});

it('按已确认的绝对时间提取多行文字卡，不混入动作与演法',()=>{
 expect(screenplayCards('【剧情示意卡｜11秒出现，阅读4秒】\n钳多多\n昨日记录\n每年我掌镜，合照都缺我。\n\n〔示意〕')).toEqual([
   {start:11,end:15,text:'钳多多\n昨日记录\n每年我掌镜，合照都缺我。'}]);
});

it('机内手机文字不隐式转为整幅覆盖，明确的全屏卡仍供后期使用',()=>{
 const record='｜11秒出现，阅读4秒】\n昨日愿望';
 expect(screenplayCards('【手机文字'+record)).toEqual([]);
 expect(screenplayCards('【全屏文字卡'+record)).toEqual([{start:11,end:15,text:'昨日愿望'}]);
});

it.each(['MiniMax-H3','wan3.0-video'] as const)('切换到%s仅允许按原镜号绑定执行提示',async modelId=>{
  const board=parseProductionScript(planningScript(),brief,reference);
  const master=editorialBoard(board);
  const response={shots:[...board.shots].reverse().map(shot=>({...shot,id:shot.id,start:99,endState:'适配器试图改写落幅',
    render:{...shot.render!,modelId,visual:modelId==='wan3.0-video'?shot.action:shot.render!.visual}}))};
  const provider={name:'test',complete:vi.fn().mockResolvedValueOnce({content:JSON.stringify(response)})
    .mockResolvedValueOnce({content:JSON.stringify({verdict:'close',issues:[]})})};
  const adapted=await adaptProductionBoard(provider,{...brief,modelId},master,reference);
  expect(editorialBoard(adapted)).toEqual(master);
  expect(adapted.shots.map(s=>s.render?.visual)).toEqual(response.shots.map(s=>s.render.visual).reverse());
});

describe('通用分镜逐镜复核',()=>{
  const original=planningScript();
  const shotReviews=[
    {shotId:'s1',evidence:'转杯停止，右手持杯。',problem:''},
    {shotId:'s2',evidence:'从右手持杯接起，杯底触桌后松手。',problem:''},
  ];
  const verdict=(rows:typeof shotReviews)=>({content:JSON.stringify({verdict:'close',issues:[],shotReviews:rows})});
  const options={initialCandidate:JSON.stringify(original),editorialOnly:true,reviewOnly:true};
  it('总体通过也不能掩盖相邻镜的具体冲突',async()=>{
    const candidate=planningScript();
    candidate.shots[1].initialState='杯子已经放在桌上';
    const complete=vi.fn().mockResolvedValue(verdict([shotReviews[0],{...shotReviews[1],problem:'前镜结束仍在手中，本镜起幅已在桌上，又重新放下一次。'}]));
    await expect(planProductionVideo({name:'mock',complete},brief,reference,undefined,4,
      {...options,initialCandidate:JSON.stringify(candidate)})).rejects.toThrow('s2：前镜结束仍在手中');
  });
  it('漏审末镜须补审，逐镜齐全才允许交接',async()=>{
    const complete=vi.fn().mockResolvedValueOnce(verdict(shotReviews.slice(0,1))).mockResolvedValueOnce(verdict(shotReviews));
    const result=await planProductionVideo({name:'mock',complete},brief,reference,undefined,4,options);
    expect(result.shots).toHaveLength(2);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(JSON.parse(complete.mock.calls[1][0].messages[1].content).output).toContain('shotReviews');
  });
});

it('defaults briefs without a model to H3 Lite',()=>expect(brief.modelId).toBe('MiniMax-H3-Lite'));
