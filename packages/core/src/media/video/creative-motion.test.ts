import { describe, expect, it } from 'vitest';
import { creativeMotionAt, creativeMotionGeometry, creativeVideoLayout } from './creative-motion';
import { parseCreativePlan } from '../../prompts/referenceCreative';
const base={width:1000,height:2100,viewportWidth:640,viewportHeight:406};
describe('截图镜头',()=>{
 it('长截图保留原图并移动有限距离，而不是截掉结果或快速扫过整张',()=>{const g=creativeMotionGeometry(base);expect(g.mode).toBe('pan');expect(g.height).toBe(1344);expect(g.startY).toBe(0);expect(g.endY).toBeCloseTo(-154.28);expect(creativeMotionAt(g,0).y).toBe(0);expect(creativeMotionAt(g,1).y).toBe(g.endY);});
 it('静止完整显示，显式重点停在中部，宽图不强行平移',()=>{const still=creativeMotionGeometry({...base,motion:'still'});expect(still.height).toBeCloseTo(406);expect(still.endY).toBe(still.startY);const middle=creativeMotionGeometry({...base,motion:'still',framing:'middle'});expect(middle.startY).toBe(-469);expect(middle.endY).toBe(-469);const wide=creativeMotionGeometry({...base,width:1920,height:1080,motion:'pan'});expect(wide.mode).toBe('still');expect(wide.width).toBe(640);});
 it('拉近不裁掉原图边缘，忽略旧局部裁切',()=>{const g=creativeMotionGeometry({...base,motion:'zoom',framing:'top'});expect(g.height).toBe(406);expect(creativeMotionAt(g,0).scale).toBe(.965);expect(creativeMotionAt(g,1).scale).toBe(1);});
 it('无效尺寸拒绝，无效进度不产生越界移动',()=>{expect(()=>creativeMotionGeometry({...base,width:0})).toThrow('尺寸');const g=creativeMotionGeometry(base);expect(creativeMotionAt(g,-10).y).toBe(g.startY);expect(creativeMotionAt(g,5).y).toBe(g.endY);});
 it('竖屏和方形的说明区均位于截图下方',()=>{for(const aspect of ['square','portrait'] as const){const l=creativeVideoLayout(aspect);expect(l.captionY).toBeGreaterThan(l.media.y+l.media.height);expect(l.captionY+75).toBeLessThan(l.height);}});
});
it('制作单保存展示选择，拒绝非法模式并兼容旧版',()=>{
 const shot={assetId:'a',durationSec:5,heading:'案例',caption:'实际截图',narration:'这是案例',reason:'有原图'};
 const plan={title:'案例',body:'过程',palette:'dark',layout:'hero',shots:[shot,shot,shot]};
 expect(parseCreativePlan(JSON.stringify(plan),'video',['a']).shots[0].motion).toBeUndefined();
 for(const motion of ['auto','still','pan','zoom'])expect(parseCreativePlan(JSON.stringify({...plan,shots:plan.shots.map(s=>({...s,motion}))}),'video',['a']).shots[0].motion).toBe(motion);
 expect(()=>parseCreativePlan(JSON.stringify({...plan,shots:[{...shot,motion:'javascript'},shot,shot]}),'video',['a'])).toThrow('展示方式');
});
