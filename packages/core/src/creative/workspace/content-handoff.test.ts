import { expect,it } from 'vitest';
import { parseContentHandoffDraft,parseContentHandoff } from './content-handoff';
const draft={date:'2026-10-16',channel:'xiaohongshu',format:'note',topic:'主题',goal:'收藏',title:'标题',body:'正文',mediaKind:'images'};
it('规范化可编辑内容和缺省素材字段',()=>{expect(parseContentHandoffDraft(draft)).toMatchObject({hashtags:[],mediaPlan:[],coverIdea:''});});
it('拒绝无效日期、缺失正文、渠道类型不匹配和超长构思',()=>{
 for(const invalid of [{date:'2026-02-30'},{body:''},{channel:'unknown'},{format:'article'},{mediaPlan:['x'.repeat(2001)]}])expect(()=>parseContentHandoffDraft({...draft,...invalid})).toThrow();
});
it('普通聊天和格式损坏的历史记录不能被解释成行动卡',()=>{
 expect(parseContentHandoff('打开任务')).toBeNull();expect(parseContentHandoff(JSON.stringify({draft}))).toBeNull();
 expect(parseContentHandoff(JSON.stringify({schema:'gravity.content-handoff.v1',profileId:'p',draft}))?.draft.title).toBe('标题');
});

it.each([
 ['xiaohongshu','note','images'], ['xiaohongshu','video_script','video'], ['zhihu','article','images'], ['zhihu','answer','images'],
 ['bilibili','note','images'], ['bilibili','video_script','video'],
 ['douyin','note','images'], ['douyin','video_script','video'],
])('合法组合 %s / %s / %s 保留正文和媒体意图', (channel,format,mediaKind)=>{
 expect(parseContentHandoffDraft({...draft,channel,format,mediaKind})).toMatchObject({channel,format,mediaKind,body:draft.body});
});

it.each([
 ['xiaohongshu','note','video'], ['zhihu','article','video'], ['zhihu','answer','video'],
 ['bilibili','note','video'], ['bilibili','video_script','images'],
 ['douyin','note','video'], ['douyin','video_script','images'],
])('拒绝只改格式绕过限制：%s / %s / %s', (channel,format,mediaKind)=>{
 const invalid={...draft,channel,format,mediaKind};
 expect(()=>parseContentHandoffDraft(invalid)).toThrow('内容形式与媒体类型不匹配');
 if (channel !== 'xiaohongshu') expect(parseContentHandoff(JSON.stringify({schema:'gravity.content-handoff.v1',profileId:'p',draft:invalid}))).toBeNull();
 expect(invalid.mediaKind).toBe(mediaKind);
});

it('不支持的渠道格式给出真实可用组合，而不静默转换视频',()=>{
 expect(()=>parseContentHandoffDraft({...draft,format:'article',mediaKind:'video'})).toThrow('小红书作品支持 format=note, mediaKind=images');
});

it('恢复历史小红书视频的真实形式，保留原文且不改写存储输入',()=>{
 const legacy={...draft,mediaKind:'video',mediaPlan:['原分镜']};
 const restored=parseContentHandoff(JSON.stringify({schema:'gravity.content-handoff.v1',profileId:'p',draft:legacy}));
 expect(restored?.draft).toMatchObject({...legacy,format:'video_script'});
 expect(legacy.format).toBe('note');
});
