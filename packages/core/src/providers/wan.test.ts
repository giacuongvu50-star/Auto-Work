import {it,expect} from 'vitest';
import {wanInput,WAN_MODEL} from './wan';
const frame=(type:string)=>({type,url:'data:image/png;base64,AA=='});
const input=(media:unknown[])=>({model:WAN_MODEL,input:{prompt:'从已打开的门继续向前走。',media},parameters:{duration:6,resolution:'720P',ratio:'9:16',audio:true}});
it('保留 Wan 严格首帧或首尾帧角色及原始字节',()=>{
 for(const media of [[frame('first_frame')],[frame('first_frame'),frame('last_frame')]])expect(wanInput(input(media)).input.media).toEqual(media);
});
it('拒绝首尾帧与参考混用、重复边界及没有首帧的尾帧',()=>{
 for(const media of [[frame('first_frame'),frame('reference_image')],[frame('first_frame'),{type:'reference_video',url:'data:video/mp4;base64,AA=='}],[frame('first_frame'),frame('first_frame')],[frame('first_frame'),frame('last_frame'),frame('last_frame')],[frame('last_frame')]])expect(()=>wanInput(input(media))).toThrow();
});
