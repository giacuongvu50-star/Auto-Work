import { describe,it,expect,vi } from 'vitest';
import { assertVideoFrameCoverage,parseCreativeAnalysis,parseCreativePlan,planReferenceCreative,creativeVisionPrompt } from './referenceCreative';
const analysis={hook:'前后对照',composition:'主体占画面中心',rhythm:'两级标题',selling:'展示真实结果',evidence:['首帧左侧是原稿，右侧是成品'],limits:'未分析声音',palette:'light'};
const shot={assetId:'own',durationSec:4,heading:'计划书写完了',caption:'看看下一步',narration:'把已有文档继续做下去。',reason:'使用原稿与结果对照'};
const plan={title:'一份文档继续做',body:'展示具体过程',palette:'light',layout:'hero',shots:[shot]};
it('逐帧证据必须覆盖精确时间，不能以重复帧或泛化摘要冒充',()=>{
 const a=parseCreativeAnalysis(JSON.stringify({...analysis,frameEvidence:[{time:0,facts:'前景遮挡',uncertainty:'无'},{time:.25,facts:'切换到近景',uncertainty:'焦段未知'}]}));
 expect(()=>assertVideoFrameCoverage(a,[0,.25])).not.toThrow();
 expect(()=>assertVideoFrameCoverage(a,[0,.5])).toThrow('遗漏');
 expect(()=>assertVideoFrameCoverage({...a,frameEvidence:[a.frameEvidence![0],a.frameEvidence![0]]},[0,.25])).toThrow('遗漏');
 expect(()=>assertVideoFrameCoverage(parseCreativeAnalysis(JSON.stringify(analysis)),[0])).toThrow('遗漏');
});
describe('参考创作契约',()=>{
 it('缺少视觉证据不能作为已拆解参考',()=>expect(()=>parseCreativeAnalysis(JSON.stringify({...analysis,evidence:[]}))).toThrow());
 it('接受结构完整的可见证据',()=>expect(parseCreativeAnalysis(JSON.stringify(analysis)).hook).toBe('前后对照'));
 it('不能把参考作品或模型捏造的素材混入成品',()=>expect(()=>parseCreativePlan(JSON.stringify({...plan,shots:[{...shot,assetId:'reference'}]}),'image',['own'])).toThrow('未选中'));
 it('视频不能退化成一张卡片',()=>expect(()=>parseCreativePlan(JSON.stringify(plan),'video',['own'])).toThrow());
 it('过长字幕拒绝渲染',()=>expect(()=>parseCreativePlan(JSON.stringify({...plan,shots:[{...shot,caption:'字'.repeat(53)}]}),'image',['own'])).toThrow());
 it('生成请求真正包含参考拆解和自有素材证据',async()=>{const complete=vi.fn().mockResolvedValue({content:JSON.stringify(plan)});await planReferenceCreative({complete} as any,{kind:'image',topic:'测试',reference:analysis as any,materials:[{id:'own',title:'原稿',analysis:analysis as any}]});expect(complete.mock.calls[0][0].messages[1].content).toContain('首帧左侧');});
 it('视频采样不冒充听过原音频',()=>expect(creativeVisionPrompt('video',false)).toContain('不编造声音'));
});
it('重点取景可保存，未声明取景保留原版兼容性',()=>{
 expect(parseCreativePlan(JSON.stringify({...plan,shots:[{...shot,framing:'top'}]}),'image',['own']).shots[0].framing).toBe('top');
 expect(parseCreativePlan(JSON.stringify(plan),'image',['own']).shots[0].framing).toBeUndefined();
 expect(()=>parseCreativePlan(JSON.stringify({...plan,shots:[{...shot,framing:'invented'}]}),'image',['own'])).toThrow('取景');
});
it('画幅只能选择竖屏或方形，旧制作单保持兼容',()=>{
 expect(parseCreativePlan(JSON.stringify({...plan,aspect:'square'}),'image',['own']).aspect).toBe('square');
 expect(parseCreativePlan(JSON.stringify(plan),'image',['own']).aspect).toBeUndefined();
 expect(()=>parseCreativePlan(JSON.stringify({...plan,aspect:'arbitrary'}),'image',['own'])).toThrow('画幅');
});
it('所选文档文字进入制作单输入，但不能冒充画面素材编号',async()=>{
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify(plan)});
 await planReferenceCreative({complete} as any,{kind:'image',topic:'介绍功能',reference:analysis as any,materials:[{id:'own',title:'原稿',analysis:analysis as any}],contentReferences:[{id:'doc',title:'产品.pptx',text:'第 1 页：整理执行步骤',limits:['未识别图片']}]});
 const request=complete.mock.calls[0][0];expect(request.messages[1].content).toContain('整理执行步骤');expect(request.messages[0].content).toContain('不得作为shot.assetId');
 expect(()=>parseCreativePlan(JSON.stringify({...plan,shots:[{...shot,assetId:'doc'}]}),'image',['own'])).toThrow();
});
it('无参考时仍生成有素材依据的方案，不补造参考拆解',async()=>{
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify(plan)});
 const result=await planReferenceCreative({complete} as any,{kind:'image',topic:'介绍功能',materials:[{id:'own',title:'原稿',analysis:analysis as any}]});
 expect(result.shots[0].assetId).toBe('own');
 const request=complete.mock.calls[0][0];expect(JSON.parse(request.messages[1].content).reference).toBeUndefined();
 expect(request.messages[0].content).toContain('不要求补参考');
});

it.each([
 ['caption', undefined, '辅助文案缺失'],
 ['caption', ' ', '辅助文案为空'],
 ['caption', 123, '辅助文案应为文字'],
 ['caption', '字'.repeat(53), '辅助文案超过52字（当前53字）'],
 ['heading', '字'.repeat(25), '标题超过24字'],
])('字段 %s 的错误指出具体画面和原因', (field,value,reason)=>{
 expect(()=>parseCreativePlan(JSON.stringify({...plan,shots:[{...shot,[field]:value}]}),'image',['own'])).toThrow(`第1个画面的${reason}`);
});
it.each(['null','[]','{"shots":'])('无效根结构不会泄露程序异常：%s',raw=>{
 expect(()=>parseCreativePlan(raw,'image',['own'])).toThrow('方案整理未完成');
 expect(()=>parseCreativeAnalysis(raw)).toThrow('素材分析未完成');
});
it('图片无需无用途的配音字段，视频仍需台词',()=>{
 const still={...shot,narration:undefined};
 expect(parseCreativePlan(JSON.stringify({...plan,shots:[still]}),'image',['own']).shots[0].narration).toBe('');
 expect(()=>parseCreativePlan(JSON.stringify({...plan,shots:[still,shot,shot]}),'video',['own'])).toThrow('配音台词缺失');
});
it('视觉错误指出具体证据位置',()=>{
 expect(()=>parseCreativeAnalysis(JSON.stringify({...analysis,evidence:['字'.repeat(401)]}))).toThrow('第1条可见证据超过400字');
 expect(()=>parseCreativeAnalysis(JSON.stringify({...analysis,frameEvidence:[null]}))).toThrow('第1帧应为完整对象');
});
const input={kind:'image' as const,topic:'测试',materials:[{id:'own',title:'原稿',analysis:analysis as any}]};
it('超长文案只修正一次并保留原任务与素材证据',async()=>{
 const invalid={...plan,shots:[{...shot,caption:'字'.repeat(53)}]};
 const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify(invalid)}).mockResolvedValueOnce({content:JSON.stringify(plan)}),onRepair=vi.fn();
 expect((await planReferenceCreative({complete} as any,input,{onRepair})).shots[0].caption).toBe(shot.caption);
 expect(complete).toHaveBeenCalledTimes(2);expect(onRepair).toHaveBeenCalledOnce();
 const messages=complete.mock.calls[1][0].messages;
 expect(JSON.parse(messages[1].content)).toEqual(input);
 expect(messages.at(-1).content).toContain('shots[0].caption');expect(messages.at(-1).content).toContain('当前53字');
});
it('连续不合格时停止自动修正，并保留最终错误位置',async()=>{
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify({...plan,shots:[{...shot,assetId:'invented'}]})});
 await expect(planReferenceCreative({complete} as any,input)).rejects.toThrow('未选中的素材。已尝试自动修正一次');
 expect(complete).toHaveBeenCalledTimes(2);
});
it('网络失败不当作格式错误再次计费',async()=>{
 const complete=vi.fn().mockRejectedValue(Error('网络不可用'));
 await expect(planReferenceCreative({complete} as any,input)).rejects.toThrow('方案整理未完成：网络不可用');expect(complete).toHaveBeenCalledOnce();
});
it('首次返回截断会完整重取一次，不能使用部分 JSON',async()=>{
 const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify(plan),finishReason:'length'}).mockResolvedValueOnce({content:JSON.stringify(plan),finishReason:'stop'});
 await expect(planReferenceCreative({complete} as any,input)).resolves.toMatchObject({title:plan.title});expect(complete).toHaveBeenCalledTimes(2);
});
it('请求结束时会话已改变则终止，不再修正或接纳结果',async()=>{
 const complete=vi.fn().mockResolvedValue({content:'{}'}),check=vi.fn().mockImplementationOnce(()=>{}).mockImplementation(()=>{throw Error('会话已结束');});
 await expect(planReferenceCreative({complete} as any,input,{check})).rejects.toThrow('会话已结束');expect(complete).toHaveBeenCalledOnce();
});
it('修改请求包含上一版方案和本次意见，要求对照局部修改',async()=>{
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify(plan)});
 await planReferenceCreative({complete} as any,{...input,previousPlan:plan as any,revisionNotes:'截图完整展示'});
 const messages=complete.mock.calls[0][0].messages;
 expect(JSON.parse(messages[1].content).previousPlan).toEqual(plan);expect(messages[0].content).toContain('对照它修改');expect(messages[0].content).toContain('framing=full');
});
