import { expect, it } from 'vitest';
import { withRecoveryStatus } from './toolFeedback';
import type { ChatItem } from './ChatPanel';
const failed: ChatItem = {kind:'tool', id:'f', name:'prepare_content_handoff', ok:false, label:'工具参数不是合法 JSON'};
const draft={date:'2026-10-28',channel:'xiaohongshu',format:'note',mediaKind:'images',topic:'主题',goal:'分享',title:'标题',body:'正文'};
const success: ChatItem = {kind:'tool', id:'s', name:'prepare_content_handoff', ok:true, label:'作品已整理', result:JSON.stringify({schema:'gravity.content-handoff.v1',profileId:'p',draft})};
it('only a later same-turn completed draft can recover a format failure', () => {
 expect(withRecoveryStatus([failed,success],0).recovered).toBe(true);
 expect(withRecoveryStatus([failed],0).recovered).toBeUndefined();
 expect(withRecoveryStatus([failed,{kind:'user',id:'u',content:'另做一个'},success],0).recovered).toBeUndefined();
 expect(withRecoveryStatus([failed,{...success,running:true}],0).recovered).toBeUndefined();
 expect(withRecoveryStatus([{...failed,label:'保存失败'},success],0).recovered).toBeUndefined();
 expect(withRecoveryStatus([failed,{...success,name:'read_help'}],0).recovered).toBeUndefined();
 expect(withRecoveryStatus([failed,success],0).ok).toBe(false);
});
it.each(['工具执行失败：渠道与内容形式不匹配','工具执行失败：内容形式与媒体类型不匹配'])('同轮真实成功后恢复格式校验错误：%s',label=>{
 expect(withRecoveryStatus([{...failed,label},success],0).recovered).toBe(true);
 expect(withRecoveryStatus([{...failed,label},{...success,result:JSON.stringify({schema:'gravity.content-handoff.v1',profileId:'p',draft:{...draft,format:'video_script',mediaKind:'images'}})}],0).recovered).toBeUndefined();
 expect(withRecoveryStatus([{...failed,label},{...success,result:'{}'}],0).recovered).toBeUndefined();
 expect(withRecoveryStatus([{...failed,label},{kind:'assistant',id:'a',content:'已经修好了'}],0).recovered).toBeUndefined();
});
