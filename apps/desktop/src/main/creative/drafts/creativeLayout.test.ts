import {it,expect} from 'vitest';
import {fitCreativePlan} from './creativeLayout';
const shot={assetId:'chat',durationSec:4,heading:'需求',caption:'自己的素材',narration:'说清楚需求',reason:'证据'};
const plan={title:'标题',body:'文案',palette:'light' as const,layout:'hero' as const,shots:[shot,{...shot,heading:'方案结构'}, {...shot,assetId:'ppt'}]};
it('重复长截图分别放大顶部与中部，自动选方形而不是留大片空白',()=>{const r=fitCreativePlan(plan,new Map([['chat',{width:1000,height:2100,textHeavy:true}],['ppt',{width:1600,height:900,textHeavy:true}]]),'video');expect(r.plan.shots.map(s=>s.framing)).toEqual(['top','middle',undefined]);expect(r.plan.aspect).toBe('square');expect(r.plan.shots[1].caption).toContain('局部截图');expect(plan.shots[0]).not.toHaveProperty('framing');});
it('人物照片不被当作文字截图裁切，明确画幅不被覆盖',()=>{const r=fitCreativePlan({...plan,aspect:'portrait'},new Map([['chat',{width:1000,height:2100,textHeavy:false}]]),'video');expect(r.plan.shots[0].framing).toBeUndefined();expect(r.plan.aspect).toBe('portrait');});
it('局部取景说明保持字幕长度约束并尊重已有取景',()=>{const r=fitCreativePlan({...plan,shots:[{...shot,caption:'长'.repeat(52)},{...shot,framing:'middle'}]},new Map([['chat',{width:1000,height:2200,textHeavy:true}]]),'image');expect(r.plan.shots[0].caption.length).toBeLessThanOrEqual(52);expect(r.plan.shots[1].framing).toBe('middle');});
it('用户明确要求完整原图时，不自动裁切长截图',()=>{
 const original={...plan,shots:[{...shot,framing:'full' as const}]};
 const result=fitCreativePlan(original,new Map([['chat',{width:1000,height:5000,textHeavy:true}]]),'image');
 expect(result.plan.shots[0].framing).toBe('full');expect(result.plan.shots[0].caption).toBe(shot.caption);
});
