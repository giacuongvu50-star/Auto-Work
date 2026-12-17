import {it,expect} from 'vitest';
import {attachContinuityInputs} from './shotPromptInputs';
import {WAN_CREATE_PATH} from '../../../../../packages/core/src/providers/wan';
const image='data:image/png;base64,AA==',video='data:video/mp4;base64,AA==';
const wan=()=>({path:WAN_CREATE_PATH,body:{model:'wan3.0-video',input:{prompt:'保留原镜头动作',media:[{type:'reference_video',url:video}]},parameters:{duration:8,resolution:'720P',ratio:'16:9',audio:true}}});
const h3=()=>({path:'/v2/video_generation',body:{model:'MiniMax-H3',content:[{type:'text',text:'Keep the approved action.'},{type:'video_url',role:'reference_video',video_url:{url:video}}],duration:8,resolution:'768P',ratio:'16:9'}});
it.each([false,true])('实际帧编号与素材提交顺序一致；Wan=%s',isWan=>{
 const original=isWan?wan():h3(),before=JSON.stringify(original);
 const next=attachContinuityInputs(original,[{data:image,purpose:'identity'},{data:image,purpose:'previous-end'}]);
 const body=next.body as any,prompt=isWan?body.input.prompt:body.content[0].text;
 const media=isWan?body.input.media:body.content.filter((c:any)=>c.type!=='text');
 expect(media).toHaveLength(3);expect(JSON.stringify(original)).toBe(before);
 expect(prompt).toContain(isWan?'图1':'<Picture 1>');expect(prompt).toContain(isWan?'图2':'<Picture 2>');
 expect(prompt).toContain(isWan?'前一镜实际结束状态':'actual previous shot ending');
 expect(prompt).not.toContain(isWan?'<Picture':'图2');
});
it('Wan 修复可携带前后两帧，不接受第三张或虚构参考角色',()=>{
 const frames=[{data:image,purpose:'previous-end' as const},{data:image,purpose:'next-start' as const}];
 const repaired=attachContinuityInputs(wan(),frames,undefined,'只纠正跨门方向');
 expect((repaired.body.input as any).prompt).toContain('只纠正跨门方向');
 expect((repaired.body.input as any).media.map((m:any)=>m.type)).toEqual(['reference_video','reference_image','reference_image']);
 expect(()=>attachContinuityInputs(wan(),[...frames,{data:image,purpose:'identity'}])).toThrow('CONTINUITY_REFERENCE_LIMIT');
});
it('无图片参考保留原动作并追加无水印要求，不虚构素材标签；H3 可保留三个实际帧',()=>{
 const original=wan(),unchanged=attachContinuityInputs(original,[]),input=unchanged.body.input as any;
 expect(input.prompt.startsWith('保留原镜头动作\n')).toBe(true);expect(input.prompt).toContain('不得出现水印');
 expect(input.prompt).not.toMatch(/图\d|<Picture/);expect(input.media).toEqual(original.body.input.media);
 expect(original.body.input.prompt).toBe('保留原镜头动作');
 const result=attachContinuityInputs(h3(),[{data:image,purpose:'identity'},{data:image,purpose:'previous-end'},{data:image,purpose:'next-start'}]);
 expect((result.body.content as any[]).filter(c=>c.type==='image_url')).toHaveLength(3);
});
it('模型切换时拒绝把 H3 适配稿提交给 Wan',()=>{
 const context:any={brief:{modelId:'MiniMax-H3'},script:{shots:[{render:{}}]},index:0};
 expect(()=>attachContinuityInputs(wan(),[],context)).toThrow('CONTINUITY_MODEL_MISMATCH');
});
it('Wan 连续镜头以实际前镜尾帧固定首帧，不把人物开头参考变成第二个起点',()=>{
 const original=wan();original.body.input.media=[];
 const tail='data:image/png;base64,AQ==';
 const result=attachContinuityInputs(original,[{data:image,purpose:'identity'},{data:tail,purpose:'previous-end'}]);
 const input=result.body.input as any;
 expect(input.media).toEqual([{type:'first_frame',url:tail}]);
 expect(input.prompt).toContain('首帧为前一镜实际结束状态');expect(input.prompt).not.toMatch(/图\d/);
 expect(original.body.input.media).toEqual([]);
 const restored=attachContinuityInputs(result,[]).body.input as any;
 expect(restored.media).toEqual(input.media);expect(restored.prompt).toContain('已绑定严格首帧');
});
it('Wan 中间镜可同时固定前尾和后首，重复边界会被拒绝',()=>{
 const original=wan();original.body.input.media=[];
 const frames=[{data:image,purpose:'previous-end' as const},{data:image,purpose:'next-start' as const}];
 expect((attachContinuityInputs(original,frames).body.input as any).media.map((m:any)=>m.type)).toEqual(['first_frame','last_frame']);
 expect(()=>attachContinuityInputs(original,[...frames,frames[0]])).toThrow('CONTINUITY_BOUNDARY_CONFLICT');
});

it.each([false,true])('首镜美术图重新绑定时保留布景和道具用途；Wan=%s',isWan=>{
 const spec=isWan?wan():h3(),modelId=isWan?'wan3.0-video':'MiniMax-H3';
 if(isWan)(spec.body as ReturnType<typeof wan>['body']).input.media.push({type:'reference_image',url:image});
 else (spec.body as ReturnType<typeof h3>['body']).content.push({type:'image_url',role:'reference_image',image_url:{url:image}} as any);
 const context:any={index:0,openingArtReference:true,brief:{modelId,confirmedSpeech:[],audio:'silent'},
  script:{shots:[{framing:'近景',initialState:'手停在桌上',endState:'手机在手中',action:'拿手机',render:{
   version:'video-direction-1',modelId,visual:'手机原先平放在桌上',ambience:'',music:'',constraints:[]}}]}};
 const result=attachContinuityInputs(spec,[],context);
 const prompt=isWan?(result.body.input as any).prompt:(result.body.content as any[])[0].text;
 expect(prompt).toContain(isWan?'开场美术参考':'opening scene art reference');
});

it.each([false,true])('换机位接动作时引用上镜人物站位，不固定旧机位；Wan=%s',isWan=>{
 const spec=isWan?wan():h3();
 if('input' in spec.body && spec.body.input)spec.body.input.media=[];
 const result=attachContinuityInputs(spec,[{data:image,purpose:'action-match'}]);
 const body=result.body as any;
 if(isWan){
   expect(body.input.media).toEqual([{type:'reference_image',url:image}]);
   expect(body.input.prompt).toContain('采用本镜已定的新机位');
 }else{
   expect(body.content[0].text).toContain('new approved camera angle');
   expect(body.content.at(-1).image_url.url).toBe(image);
 }
});
