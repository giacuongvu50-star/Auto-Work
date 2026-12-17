import { afterEach, expect, it, vi } from 'vitest';
import { createMiniMaxImageReviewer, parseVisualReview } from './minimaxReview';
afterEach(()=>vi.unstubAllGlobals());
it('sends actual pixels and approved brief through the vision endpoint',async()=>{
 const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>({content:JSON.stringify({verdict:'pass',defects:[]}),base_resp:{status_code:0}})});
 vi.stubGlobal('fetch',fetch);
 expect(await createMiniMaxImageReviewer('test-key')(new Uint8Array([1,2]),'image/png','三张空白卡片')).toEqual({verdict:'pass',defects:[]});
 const [url,request]=fetch.mock.calls[0];
 expect(url).toContain('/v1/coding_plan/vlm');
 const body=JSON.parse(request.body);
 expect(body.image_url).toBe('data:image/png;base64,AQI=');
 expect(body.prompt).toContain('三张空白卡片');
 expect(body.prompt).toContain('遮挡的手指不能判为缺失');
});
it('does not turn unsupported vision access into a quality pass',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false,status:403}));
 await expect(createMiniMaxImageReviewer('test-key')(new Uint8Array(),'image/png','scene')).rejects.toThrow('未获授权');
});
it('rejects invalid or contradictory review payloads',()=>{
 for(const content of ['good image','{"verdict":"pass","defects":[{}]}','{"verdict":"reject","defects":[]}','{"verdict":"pass"}'])expect(()=>parseVisualReview(content)).toThrow();
 expect(parseVisualReview('```json\n{"verdict":"uncertain","defects":[]}\n```').verdict).toBe('uncertain');
});

it('真实感问题解析为独立建议，不伪称已比对参考人物身份',async()=>{
 const result={verdict:'reject',defects:[{category:'realism',evidence:'皮肤塑料化',repair:'保留自然肤理'}]};
 expect(parseVisualReview(JSON.stringify(result))).toEqual(result);
 const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>({content:JSON.stringify(result),base_resp:{status_code:0}})});
 vi.stubGlobal('fetch',fetch);
 await createMiniMaxImageReviewer('test-key')(new Uint8Array([1]),'image/png','手机自拍');
 const prompt=JSON.parse(fetch.mock.calls[0][1].body).prompt;
 expect(prompt).toContain('realism');
 expect(prompt).toContain('参考');
});
