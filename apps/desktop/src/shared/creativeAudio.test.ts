import {expect,it} from 'vitest';
import {creativeAudioEnabled,validateCreativeAudio,withCreativeAudio} from './creativeAudio';
it('静音关闭音轨，环境声模式保持音轨但限制内容',()=>{
 const silent={music:false,narration:false,ambient:false};const rain={...silent,ambient:true};
 expect(creativeAudioEnabled(silent)).toBe(false);expect(withCreativeAudio('窗',silent)).toContain('完全静音');
 expect(creativeAudioEnabled(rain)).toBe(true);expect(withCreativeAudio('窗',rain)).toContain('No music');expect(withCreativeAudio('窗',rain)).toContain('No narration');
});
it.each([undefined,{}, {music:false,narration:false}, {music:'false',narration:false,ambient:true}])('拒绝不完整的声音意图 %j',value=>{expect(()=>validateCreativeAudio(value)).toThrow('声音要求');});
