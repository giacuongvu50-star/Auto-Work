import { beforeEach, expect, it, vi } from 'vitest';
const h=vi.hoisted(()=>({available:vi.fn(),analyze:vi.fn(),sample:vi.fn(),vision:vi.fn(),encode:vi.fn(),probe:vi.fn(),complete:vi.fn(),path:vi.fn(),crop:vi.fn()}));
vi.mock('node:fs',()=>({existsSync:()=>true}));
vi.mock('../../media/video/videoEffectMedia',()=>({prepareReferenceRegion:h.crop,videoEffectHash:()=> 'cropped-hash'}));
vi.mock('../../assets/library/assetOpen',()=>({checkedAssetPath:h.path}));
vi.mock('../../media/video/reaVideo',()=>({sampleReaVideo:h.sample}));
vi.mock('../../media/reference/referenceCreative',()=>({vision:h.vision}));
vi.mock('../../media/reference/replicaAnalysis',()=>({videoAnalysisAvailability:h.available,analyzeReplicaVideo:h.analyze}));
vi.mock('../../media/reference/replicaMedia',()=>({analysisReplicaMedia:h.encode,probeReplicaVideo:h.probe}));
vi.mock('../../llmProvider',()=>({currentProvider:()=>({complete:h.complete})}));
import { inspectGuidedReference } from './guidedReference';
import { REFERENCE_ANALYSIS_VERSION } from '../../media/video/videoShotSampling';
const input=()=>({referenceId:'ref',path:'/source.mp4',hash:'hash',selection:{start:10,end:16,focus:'look' as const},root:'/workspace',dir:'/workspace/observed',assets:[] as any[],key:'test',check:vi.fn(),report:vi.fn()});
const observed={picture:'推开门看到巷子',action:'门从关到开',camera:'从门内看出去',speech:'出门啦',sound:'开门声',uncertainty:'不知道时间与出行目的'};
beforeEach(()=>{
 vi.clearAllMocks();h.crop.mockResolvedValue('/cropped.mp4');h.path.mockImplementation(async(_r,p)=>p);h.available.mockResolvedValue({available:true});
 h.sample.mockResolvedValue({data:'frames',frames:[{time:10,path:'/workspace/observed/f.png'}],evidence:{analysisVersion:REFERENCE_ANALYSIS_VERSION,sourceSha256:'hash',recordPath:'/workspace/observed/evidence.json'}});
 h.vision.mockResolvedValue({hook:'门',composition:'门内',rhythm:'未知',selling:'无',evidence:['10秒 门'],limits:'离散帧',palette:'light',frameEvidence:[{time:10,facts:'门关闭',uncertainty:'无法判断用途'}]});
 h.encode.mockResolvedValue('/analysis.mp4');h.probe.mockResolvedValue({duration:6,hasAudio:true});
 h.analyze.mockResolvedValue({model:'qwen-test',outline:{shots:[{start:0,end:6,observed,target:{dialogue:'今天下班了，回家啦'}}]}});
 h.complete.mockImplementation(async req=>{const data=JSON.parse(req.messages[1].content);return {finishReason:'stop',content:JSON.stringify({points:[{kind:'opening',title:'开门带出场景',evidenceIds:[data.evidence[0].id],why:'可能帮助理解空间变化',borrow:'借鉴用动作引出场景'}]})};});
});
it('保留音轨分析，并将片段时间换回原视频时间；不采用模型生成的改编台词',async()=>{
 const result=await inspectGuidedReference(input());
 expect(h.encode).toHaveBeenCalledWith('/source.mp4','/workspace/observed',10,16);
 expect(result.brief).toMatchObject({mode:'audio-video',hasAudio:true,evidence:[{start:10,end:16,speech:'出门啦',uncertainty:observed.uncertainty}]});
 expect(JSON.stringify(result.brief)).not.toContain('今天下班');
 expect(result.brief.evidence[0]).not.toHaveProperty('target');
});
it('服务不可用或请求失败时明确降为画面证据，不编造转写和动作',async()=>{
 h.available.mockResolvedValueOnce({available:false});
 const unavailable=await inspectGuidedReference(input());
 expect(unavailable.brief.mode).toBe('frames');expect(h.encode).not.toHaveBeenCalled();
 h.analyze.mockRejectedValueOnce(Error('provider unavailable'));
 const failed=await inspectGuidedReference(input());
 expect(failed.brief.notice).toContain('声画分析未完成');
 expect(failed.brief.evidence[0]).toMatchObject({speech:'',action:'',sound:'',start:10,end:10});
});
it('相同素材与选段复用观察；改变借鉴重点不重新调用模型，手动刷新才重查声画',async()=>{
 const original=await inspectGuidedReference(input());
 const cached={...input(),selection:{...input().selection,focus:'camera' as const},assets:[{id:'analysis',kind:'generated' as const,type:'text' as const,title:'参考',createdAt:1,tags:['guided-reference-analysis'],body:JSON.stringify(original)}]};
 const reused=await inspectGuidedReference(cached);
 expect(reused.selection.focus).toBe('camera');expect(h.analyze).toHaveBeenCalledTimes(1);expect(h.complete).toHaveBeenCalledTimes(1);
 await inspectGuidedReference({...cached,refresh:true});expect(h.analyze).toHaveBeenCalledTimes(2);expect(h.sample).toHaveBeenCalledTimes(1);
});
it('视频分析期间切换工作空间不会吞掉错误并继续保存',async()=>{
 const args=input();let switched=false;
 args.check.mockImplementation(()=>{if(switched)throw Error('工作空间已切换');});
 h.analyze.mockImplementation(async()=>{switched=true;throw Error('network');});
 await expect(inspectGuidedReference(args)).rejects.toThrow('工作空间已切换');expect(h.complete).not.toHaveBeenCalled();
});
it('无音轨不保留模型假想的环境声；时长不匹配不能当连续声画证据',async()=>{
 h.probe.mockResolvedValueOnce({duration:6,hasAudio:false});
 const silent=await inspectGuidedReference(input());expect(silent.brief.evidence[0]).toMatchObject({speech:'',sound:'无音轨'});
 h.probe.mockResolvedValueOnce({duration:4,hasAudio:true});
 const mismatch=await inspectGuidedReference(input());expect(mismatch.brief.mode).toBe('frames');expect(h.analyze).toHaveBeenCalledTimes(1);
});

it('changing spatial region invalidates whole-frame evidence and uses cropped media for both observers',async()=>{
 const original=await inspectGuidedReference(input());
 const region={x:.3,y:.5,width:.4,height:.3};
 const result=await inspectGuidedReference({...input(),selection:{...input().selection,region},assets:[{id:'old',kind:'generated',type:'text',title:'old',tags:['guided-reference-analysis'],createdAt:1,body:JSON.stringify(original)}]});
 expect(h.crop).toHaveBeenCalledWith('/source.mp4','/workspace/observed',region);
 expect(h.sample).toHaveBeenLastCalledWith('/cropped.mp4','/workspace/observed','cropped-hash',expect.any(Function),expect.objectContaining({region}));
 expect(h.encode).toHaveBeenLastCalledWith('/cropped.mp4','/workspace/observed',10,16);
 expect(h.sample).toHaveBeenCalledTimes(2);expect(result.brief.notice).toContain('音轨仍来自原视频');
});
