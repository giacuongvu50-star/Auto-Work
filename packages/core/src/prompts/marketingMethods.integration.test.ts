import {it,expect} from 'vitest';
import {generateVariants} from '../engine/generate';
import {reviseVariant} from '../engine/revise';
import {parseMarketingProfile} from '../workspace/profile/marketing-profile';
import {passthroughEditorialReview} from '../engine/editorialReview.testSupport';
import type {Profile,PlanTask,Strategy} from '../types';
import type {LLMProvider,LLMRequest} from '../providers/types';
const marketing=parseMarketingProfile({voice:'自然直接',preferredTerms:['资料库'],avoidedTerms:['万能'],examples:[],claims:[{id:'pdf',wording:'导出PDF',scope:'桌面版',source:'产品说明',status:'confirmed',channels:['zhihu']},{id:'old',wording:'节省90%时间',scope:'所有人',source:'旧例文',status:'withdrawn',channels:[]}]},1);
const profile={id:'p',kind:'product',name:'整理工具',problem:'资料难找',targetUsers:'作者',marketing} as Profile;
it('生成与改稿真实请求共享已筛选证据；新档案不携带旧档案营销资料',async()=>{
 const requests:LLMRequest[]=[];let revision=false;
 const provider:LLMProvider={name:'test',complete:async r=>{const review=passthroughEditorialReview(r);if(review)return review;requests.push(r);const v={title:'整理资料',body:'使用资料库整理文件。',hashtags:[]};return {content:JSON.stringify(revision?v:{variants:[v]}),finishReason:'stop',toolCalls:[]};}};
 const result=await generateVariants(provider,profile,{} as Strategy,{channel:'zhihu',format:'article',topic:'资料整理'} as PlanTask,[]);
 revision=true;await reviseVariant(provider,{profile,channel:'zhihu',variant:result.variants[0],instruction:'写得自然一点'});
 for(const r of requests){expect(r.messages[0].content).toContain('例文只用于风格');const input=r.messages[1].content!;expect(input).toContain('usableClaims');expect(input).toContain('unavailableClaims');expect(input).toContain('产品说明');}
 requests.length=0;await reviseVariant(provider,{profile:{...profile,marketing:undefined},channel:'zhihu',variant:result.variants[0],instruction:'修改'});
 expect(requests[0].messages[1].content).not.toContain('节省90%时间');
});

it('小红书最终审校仍收到品牌证据边界，不能从旧稿恢复撤回卖点',async()=>{
 const calls:LLMRequest[]=[];
 const provider:LLMProvider={name:'test',complete:async r=>{calls.push(r);const review=passthroughEditorialReview(r);if(review)return review;return {content:JSON.stringify({title:'整理资料',body:'使用资料库整理文件。',hashtags:[]}),finishReason:'stop',toolCalls:[]};}};
 await reviseVariant(provider,{profile,channel:'xiaohongshu',variant:{id:'v',title:'资料',body:'整理文件',hashtags:[]},instruction:'写得自然一点'});
 const review=calls.find(r=>r.messages[1]?.content?.includes('"drafts"'));expect(review).toBeTruthy();
 expect(review!.messages[0].content).toContain('unavailableClaims');expect(review!.messages[1].content).toContain('节省90%时间');
});
