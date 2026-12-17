import {expect,it} from 'vitest';
import {parseVideoEffectSelection,parseVideoEffectMatch,parseVideoEffectComparison} from './videoEffect';
import {guidedShotPrompt} from './guidedVideo';
it('选段必须在有效范围且不少于两秒，效果目标不能用缺项蒙混过关',()=>{
 expect(parseVideoEffectSelection({start:4,end:10,focus:'camera'}).start).toBe(4);
 for(const range of [{start:-1,end:3,focus:'look'},{start:0,end:7,focus:'look'},{start:2,end:3,focus:'look'},{start:0,end:4,focus:'audio'}])expect(()=>parseVideoEffectSelection(range)).toThrow();
 expect(()=>parseVideoEffectMatch({look:'漂亮'})).toThrow();
 expect(()=>parseVideoEffectComparison(JSON.stringify([{aspect:'look',verdict:'close',evidence:'0秒',suggestion:''}]))).toThrow();
});
it('试片动作目标传到生成提示词，后续镜头不照搬第一镜动作',()=>{
 const outline={understanding:'',changes:'',continuity:'保持服装',match:{look:'侧逆光',camera:'缓慢推进',action:'首镜人物抬手',limits:'无声'},shots:[{title:'',picture:'',prompt:'人物抬手'},{title:'',picture:'',prompt:'桌面近景'}]};
 expect(guidedShotPrompt(outline,0)).toContain('首镜人物抬手');expect(guidedShotPrompt(outline,1)).not.toContain('首镜人物抬手');expect(guidedShotPrompt(outline,1)).toContain('侧逆光');
});
